import { htmlLangMatchesTarget, shouldTranslateText } from '@shared/language';
import type { PublicSettings, RuntimeMessage, TranslateItemInput, TranslateItemsResponse } from '@shared/types';
import { cueIndex } from './cues';
import { detectSubtitleTopic } from './terminology';
import type { CaptionTrack } from './tracks';

const LOOKAHEAD = 45_000;
const REFILL_AFTER = 12_000;
const AUTO_RETRY_DELAY_MS = 1800;
const MAX_AUTO_RETRIES_PER_CUE = 3;
const MAX_AUTO_RETRY_DELAY_MS = 16_000;
const OPENING_BACKFILL_MS = 25_000;
const CONTEXT_GAP_MS = 1000;

function summarizeError(raw?: string): string | undefined {
  const firstLine = raw?.trim().split(/\r?\n/)[0]?.trim();
  if (!firstLine) return undefined;
  return firstLine.length > 48 ? `${firstLine.slice(0, 48)}…` : firstLine;
}

function isNonRetryableError(message?: string): boolean {
  if (!message) return false;
  return /\((?:401|403|404)\)|未配置/.test(message);
}

function serverDelayMs(response?: TranslateItemsResponse): number {
  if (response?.retryAfterMs && response.retryAfterMs > 0) return response.retryAfterMs;
  // Older extension workers only return the human-readable cooldown.
  let seconds = 0;
  for (const message of [response?.error, ...(response?.results ?? []).map(r => r.error)]) {
    const match = message?.match(/约\s*(\d+)\s*秒/);
    if (match) seconds = Math.max(seconds, Number(match[1]));
  }
  return seconds * 1000;
}

function computeRetryDelayMs(attempt: number): number {
  return Math.min(
    MAX_AUTO_RETRY_DELAY_MS,
    AUTO_RETRY_DELAY_MS * Math.pow(2, Math.max(0, attempt - 1))
  );
}

/** One timeline per video, source track and translation configuration. */
export class SubtitleTimeline {
  private translated = new Map<number, string>();
  private skipped = new Set<number>();
  private pending = new Set<number>();
  private failed = new Set<number>();
  private autoRetryCounts = new Map<number, number>();
  private autoRetryPending = new Set<number>();
  private activeCues = new Set<number>();
  private cooldownUntil = 0;
  private firstWindow = true;
  private queue: number[] = [];
  private anchor = -Infinity;
  private batches = new Map<string, number[]>();
  private readonly topic;
  private prioritizeNext = false;
  private stopped = false;
  private retryTimer?: number;
  private retryFireAt = 0;
  private lastError?: string;

  constructor(
    readonly track: CaptionTrack,
    private settings: PublicSettings,
    private refresh: () => void
  ) {
    this.topic = detectSubtitleTopic(track);
  }

  stop() {
    this.stopped = true;
    this.suspend();
    for (const id of this.batches.keys()) this.cancelBatch(id);
  }

  private cancelBatch(id: string) {
    for (const i of this.batches.get(id) ?? []) this.pending.delete(i);
    this.batches.delete(id);
    // Invalidate locally before messaging. A late reply must never overwrite
    // a fresh request for the same cue after a second seek.
    try {
      void chrome.runtime.sendMessage({
        type: 'CANCEL_SUBTITLE_TRANSLATION', requestId: id,
      } satisfies RuntimeMessage).catch(() => {});
    } catch { /* The extension may have been reloaded. */ }
  }

  suspend() {
    this.queue = [];
    this.activeCues.clear();
    this.resetFailures();
  }

  retryFailed() {
    if (this.stopped) return;
    this.resetFailures();
  }

  private resetFailures() {
    this.clearRetryTimer();
    this.failed.clear();
    this.autoRetryCounts.clear();
    this.lastError = undefined;
    this.anchor = -Infinity;
  }

  private clearRetryTimer() {
    if (this.retryTimer !== undefined) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    this.retryFireAt = 0;
    this.autoRetryPending.clear();
  }

  get error() {
    return this.lastError;
  }

  get sameLanguage(): boolean {
    if (this.track.language) {
      return htmlLangMatchesTarget(this.track.language, this.settings.targetLang);
    }
    return this.skipped.size > 0 &&
      this.translated.size === this.skipped.size &&
      !this.batches.size &&
      !this.queue.length &&
      !this.failed.size;
  }

  get status() {
    if (this.failed.size) return 'error';
    return this.batches.size || this.queue.length ? 'translating' : 'ready';
  }

  private enqueueCue(i: number) {
    this.activeCues.add(i);
    if (this.translated.has(i) || this.pending.has(i) || this.failed.has(i)) return;
    const { cues, language } = this.track;
    const text = cues[i].text;
    if (htmlLangMatchesTarget(language, this.settings.targetLang) ||
        !shouldTranslateText(text, this.settings.targetLang, 1, language)) {
      this.translated.set(i, text);
      this.skipped.add(i);
    } else {
      this.queue.push(i);
    }
  }

  at(time: number, prefetch: boolean) {
    const { cues } = this.track;
    const index = cueIndex(cues, time);
    if (!prefetch) this.suspend();
    else if (!this.stopped && (time < this.anchor || time >= this.anchor + REFILL_AFTER)) {
      this.anchor = time;
      this.queue = [];
      this.activeCues.clear();
      // Wait for the final position before canceling. Small seeks can reuse
      // overlapping work, and scrubbing never starts intermediate requests.
      for (const [id, batch] of this.batches) {
        if (!batch.some(i => i >= index && cues[i].start < time + LOOKAHEAD)) this.cancelBatch(id);
      }
      if (this.batches.size >= 2 && !this.pending.has(index) && !this.translated.has(index) &&
          !this.failed.has(index) && cues[index]?.start < time + LOOKAHEAD) {
        // On a short rewind both slots can still be busy with later lines.
        // Requeue the furthest one behind the new landing point.
        const [furthest] = [...this.batches].sort((a, b) => b[1][0] - a[1][0]);
        this.cancelBatch(furthest[0]);
      }
      for (let i = index; i < cues.length && cues[i].start < time + LOOKAHEAD; i++) {
        this.enqueueCue(i);
      }
      // If the track finished loading a few seconds into the video, also backfill
      // cues 0..index-1 right behind the active window so rewinding to 0:00 is instant.
      if (this.firstWindow && time < OPENING_BACKFILL_MS && index > 0) {
        for (let i = 0; i < index; i++) {
          this.enqueueCue(i);
        }
      }
      this.firstWindow = false;
      this.prioritizeNext = this.queue[0] === index;
      // A seek can skip the seeking event. Discard old failures as well as
      // queued work, so rewinding later starts a fresh attempt.
      for (const i of this.failed) {
        if (this.activeCues.has(i)) continue;
        this.failed.delete(i);
        this.autoRetryPending.delete(i);
        this.autoRetryCounts.delete(i);
      }
      if (!this.failed.size) this.lastError = undefined;
      if (!this.autoRetryPending.size) this.clearRetryTimer();
      this.pump();
    }
    const cue = cues[index];
    if (!cue || cue.start > time) return null;
    return {
      original: cue.text,
      translation: this.translated.get(index),
      skipped: this.skipped.has(index),
      failed: this.failed.has(index),
    };
  }

  private pump() {
    if (this.stopped || !this.queue.length) return;
    if (Date.now() < this.cooldownUntil) {
      this.armRetryTimer(this.cooldownUntil);
      return;
    }
    while (!this.stopped && this.queue.length && this.batches.size < 2) {
      // Keep the first request compact on cold start and after a seek,
      // even when the timeline already holds earlier translations.
      const targetSize = this.prioritizeNext ? 2 :
        (this.batches.size === 0 || !this.translated.size ? 4 : 5);
      this.prioritizeNext = false;
      const limit = Math.min(this.settings.batchMaxItems, targetSize);
      const batch = this.queue.splice(0, Math.max(1, limit));
      for (const i of batch) this.pending.add(i);
      const requestId = crypto.randomUUID();
      this.batches.set(requestId, batch);
      void this.translate(requestId, batch);
    }
  }

  private scheduleAutoRetry(indices: number[], delayMs: number) {
    if (this.stopped || !indices.length) return;
    for (const i of indices) {
      this.autoRetryCounts.set(i, (this.autoRetryCounts.get(i) ?? 0) + 1);
      this.autoRetryPending.add(i);
    }
    this.armRetryTimer(Math.max(this.cooldownUntil, Date.now() + delayMs));
  }

  private armRetryTimer(fireAt: number) {
    if (this.retryTimer !== undefined) {
      if (fireAt <= this.retryFireAt) return;
      window.clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
    this.retryFireAt = fireAt;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = undefined;
      this.retryFireAt = 0;
      if (this.stopped) return;
      const toRetry: number[] = [];
      for (const i of Array.from(this.autoRetryPending)) {
        this.autoRetryPending.delete(i);
        if (!this.failed.has(i) || this.translated.has(i) || this.pending.has(i)) continue;
        this.failed.delete(i);
        toRetry.push(i);
      }
      toRetry.sort((a, b) => a - b);
      const existing = new Set(this.queue);
      const prepend = toRetry.filter(i => !existing.has(i));
      this.queue = [...prepend, ...this.queue];
      this.pump();
      this.refresh();
    }, Math.max(0, fireAt - Date.now()));
  }

  private inputFor(index: number): TranslateItemInput {
    const { cues, automatic } = this.track;
    const cue = cues[index];
    const item: TranslateItemInput = { id: String(index), text: cue.text };
    if (!automatic) return item;

    // Use timeline neighbors, never queue order (retries and backfill can jump).
    // Keep reference text inside the active window, just like translation targets.
    const neighbor = (i: number) => {
      if (!this.activeCues.has(i) || this.skipped.has(i)) return;
      const other = cues[i];
      const gap = i < index ? cue.start - other.end : other.start - cue.end;
      if (gap <= CONTEXT_GAP_MS) return other.text;
    };
    const before = neighbor(index - 1);
    const after = neighbor(index + 1);
    if (before || after) item.context = { before, after };
    return item;
  }

  private async translate(requestId: string, batch: number[]) {
    let response: TranslateItemsResponse | undefined;
    try {
      response = await chrome.runtime.sendMessage({
        type: 'TRANSLATE_ITEMS',
        subtitles: true,
        requestId,
        subtitleTopic: this.topic,
        items: batch.map(i => this.inputFor(i)),
      } satisfies RuntimeMessage);
    } catch { /* Keep the original caption visible if messaging fails. */ }
    if (!this.batches.delete(requestId) || this.stopped) return;
    const delay = serverDelayMs(response);
    if (delay > 0) {
      this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + delay + 600);
      if (this.autoRetryPending.size) this.armRetryTimer(this.cooldownUntil);
    }
    let batchFailed = false;
    let itemError: string | undefined;
    const retryableIndices: number[] = [];
    let maxAttempt = 1;
    for (const i of batch) {
      this.pending.delete(i);
      const result = response?.ok && response.results?.find(r => r.id === String(i));
      if (result && result.translation?.trim()) {
        this.translated.set(i, result.translation.trim());
        this.autoRetryCounts.delete(i);
        this.failed.delete(i);
      } else if (this.activeCues.has(i)) {
        this.failed.add(i);
        batchFailed = true;
        if (result && result.error && !itemError) itemError = result.error;
        const attempts = this.autoRetryCounts.get(i) ?? 0;
        const error = (result && result.error) || response?.error;
        if (!isNonRetryableError(error) && attempts < MAX_AUTO_RETRIES_PER_CUE) {
          retryableIndices.push(i);
          if (attempts + 1 > maxAttempt) maxAttempt = attempts + 1;
        }
      }
    }
    const rawError = itemError ?? response?.error;
    if (batchFailed) {
      this.lastError = summarizeError(rawError) ?? this.lastError;
      this.scheduleAutoRetry(retryableIndices, computeRetryDelayMs(maxAttempt));
    } else if (!this.failed.size) {
      this.lastError = undefined;
    }
    this.refresh();
    this.pump();
  }
}
