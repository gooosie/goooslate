import { buildCacheKey, hashString } from '@shared/hash';
import type {
  ExtensionSettings,
  SubtitleContext,
  TranslateItemInput,
  TranslateItemResult,
} from '@shared/types';
import { translationCache } from './cache';
import {
  resetProviderCooldownsForTests,
  translateBatchTexts,
  translateSingleText,
} from './providers';

interface PendingItem extends TranslateItemInput {
  cacheKey: string;
  resolve: (translation: string) => void;
  reject: (error: string) => void;
}

/**
 * Shared background-wide concurrency limiter so concurrent messages and tabs
 * strictly obey the user's configured max concurrency.
 */
class GlobalConcurrencyLimiter {
  private activeCount = 0;
  private limit = 3;
  private queue: Array<() => void> = [];

  setLimit(nextLimit: number): void {
    this.limit = Math.max(1, Math.min(8, Math.floor(nextLimit) || 3));
    this.drain();
  }

  private drain(): void {
    while (this.activeCount < this.limit && this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) {
        this.activeCount++;
        next();
      }
    }
  }

  async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.activeCount < this.limit) {
      this.activeCount++;
    } else {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal.removeEventListener('abort', cancel);
          resolve();
        };
        const cancel = () => {
          const index = this.queue.indexOf(start);
          if (index >= 0) this.queue.splice(index, 1);
          reject(signal.reason);
        };
        this.queue.push(start);
        signal.addEventListener('abort', cancel, { once: true });
      });
    }

    try {
      signal.throwIfAborted();
      return await task();
    } finally {
      this.activeCount--;
      this.drain();
    }
  }

  reset(): void {
    this.activeCount = 0;
    this.queue = [];
  }
}

// Several tabs can share a network batch via any of its cache keys. Only
// release its provider slot when the last interested caller cancels.
class TranslationJob {
  private controller = new AbortController();
  private consumers = new Set<AbortSignal | undefined>();
  readonly signal = this.controller.signal;

  retain(consumer?: AbortSignal) {
    if (consumer?.aborted || this.consumers.has(consumer)) return;
    this.consumers.add(consumer);
    consumer?.addEventListener('abort', this.release, { once: true });
  }

  private release = (event: Event) => {
    this.consumers.delete(event.target as AbortSignal);
    if (!this.consumers.size) this.controller.abort();
  };

  dispose() {
    for (const consumer of this.consumers) consumer?.removeEventListener('abort', this.release);
    this.consumers.clear();
  }
}

const globalLimiter = new GlobalConcurrencyLimiter();
const inFlightByCacheKey = new Map<string, { promise: Promise<string>; job: TranslationJob }>();

export function resetTranslatorStateForTests(): void {
  inFlightByCacheKey.clear();
  globalLimiter.reset();
  resetProviderCooldownsForTests();
}

/**
 * Split an oversized single paragraph on paragraph / line / sentence boundaries
 * so no single request bypasses batchMaxChars and triggers output truncation.
 */
export function splitOversizedText(text: string, maxChars: number): string[] {
  const safeMax = Math.max(200, maxChars);
  if (text.length <= safeMax) return [text];

  const segments: string[] = [];
  const paragraphs = text.split(/(\n+)/);
  let current = '';

  const pushPiece = (piece: string) => {
    if (current.length + piece.length <= safeMax) {
      current += piece;
      return;
    }
    if (current.trim()) {
      segments.push(current.trim());
      current = '';
    }
    if (piece.length <= safeMax) {
      current = piece;
      return;
    }
    const sentences = piece.split(/(?<=[.!?。！？])\s+/);
    for (const sentence of sentences) {
      if (sentence.length > safeMax) {
        if (current.trim()) {
          segments.push(current.trim());
          current = '';
        }
        for (let i = 0; i < sentence.length; i += safeMax) {
          segments.push(sentence.slice(i, i + safeMax).trim());
        }
      } else if (current.length + sentence.length + 1 <= safeMax) {
        current = current ? `${current} ${sentence}` : sentence;
      } else {
        if (current.trim()) segments.push(current.trim());
        current = sentence;
      }
    }
  };

  for (const part of paragraphs) {
    pushPiece(part);
  }
  if (current.trim()) {
    segments.push(current.trim());
  }

  return segments.filter(Boolean);
}

export function chunkItems(
  items: PendingItem[],
  maxItems: number,
  maxChars: number
): PendingItem[][] {
  const safeMaxItems = Math.max(1, maxItems);
  const safeMaxChars = Math.max(200, maxChars);
  const chunks: PendingItem[][] = [];
  let current: PendingItem[] = [];
  let currentChars = 0;

  for (const item of items) {
    const size = item.text.length + (item.context?.before?.length ?? 0) + (item.context?.after?.length ?? 0);
    if (
      current.length > 0 &&
      (current.length >= safeMaxItems || currentChars + size > safeMaxChars)
    ) {
      chunks.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(item);
    currentChars += size;
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

async function translateSingleComplete(
  text: string,
  settings: ExtensionSettings,
  signal: AbortSignal,
  context?: SubtitleContext
): Promise<string> {
  const parts = splitOversizedText(text, settings.batchMaxChars);
  const translatedParts: string[] = [];

  for (const part of parts) {
    const resp = await globalLimiter.run(signal, () =>
      translateSingleText(part, settings, context, signal)
    );
    if (resp.truncated) {
      throw new Error('译文输出被模型截断，已保留原文（请重试或减小单批段落数）');
    }
    translatedParts.push(resp.content);
  }

  return translatedParts.join('\n');
}

export async function translateItems(
  items: TranslateItemInput[],
  settings: ExtensionSettings,
  consumer?: AbortSignal
): Promise<TranslateItemResult[]> {
  globalLimiter.setLimit(settings.concurrency);

  const job = new TranslationJob();
  job.retain(consumer);
  const results: TranslateItemResult[] = items.map((item) => ({ id: item.id }));
  const newPending: PendingItem[] = [];
  const waiters: Array<Promise<void>> = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let cacheKey = buildCacheKey(
      item.text,
      settings.targetLang,
      settings.apiFormat,
      settings.model,
      settings.customPrompt,
      settings.baseUrl
    );
    // A short phrase can change meaning with its neighbors. Use exactly the
    // same identity for persistent caching and in-flight deduplication.
    let context = item.context;
    if (context) {
      const room = Math.max(200, settings.batchMaxChars) - item.text.length;
      const before = context.before && context.before.length <= room ? context.before : undefined;
      const after = context.after && context.after.length <= room - (before?.length ?? 0) ? context.after : undefined;
      context = before || after ? { before, after } : undefined;
      if (context) cacheKey += ':asr2:' + hashString(JSON.stringify([before, after]));
    }

    const cached = await translationCache.get(cacheKey);
    if (consumer?.aborted) break;
    if (cached !== undefined) {
      results[i] = { id: item.id, translation: cached, fromCache: true };
      continue;
    }

    // Deduplicate against already in-flight requests across all messages & tabs
    const existingInFlight = inFlightByCacheKey.get(cacheKey);
    if (existingInFlight && !existingInFlight.job.signal.aborted) {
      existingInFlight.job.retain(consumer);
      const idx = i;
      waiters.push(
        existingInFlight.promise.then(
          (translation) => {
            results[idx] = { id: item.id, translation };
          },
          (err) => {
            results[idx] = {
              id: item.id,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        )
      );
      continue;
    }

    let resolveItem!: (translation: string) => void;
    let rejectItem!: (error: string) => void;
    const itemPromise = new Promise<string>((resolve, reject) => {
      resolveItem = resolve;
      rejectItem = (errorMsg) => reject(new Error(errorMsg));
    });

    const entry = { promise: itemPromise, job };
    inFlightByCacheKey.set(cacheKey, entry);
    const forget = () => {
      // A rewind can start the same key again before the aborted fetch settles.
      if (inFlightByCacheKey.get(cacheKey) === entry) inFlightByCacheKey.delete(cacheKey);
    };
    const idx = i;
    waiters.push(
      itemPromise.then(
        (translation) => {
          results[idx] = { id: item.id, translation };
        },
        (err) => {
          results[idx] = {
            id: item.id,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      )
    );

    newPending.push({
      id: item.id,
      text: item.text,
      context,
      cacheKey,
      resolve: (translation) => {
        forget();
        resolveItem(translation);
      },
      reject: (error) => {
        forget();
        rejectItem(error);
      },
    });
  }

  const settleSuccess = async (item: PendingItem, translation: string) => {
    job.signal.throwIfAborted();
    if (translation) {
      await translationCache.set(item.cacheKey, translation);
    }
    item.resolve(translation);
  };

  const runSingle = async (item: PendingItem) => {
    try {
      const translation = await translateSingleComplete(item.text, settings, job.signal, item.context);
      await settleSuccess(item, translation);
    } catch (err) {
      item.reject(err instanceof Error ? err.message : String(err));
    }
  };

  const normalItems: PendingItem[] = [];
  const oversizedItems: PendingItem[] = [];
  for (const item of newPending) {
    if (item.text.length > settings.batchMaxChars) {
      oversizedItems.push(item);
    } else {
      normalItems.push(item);
    }
  }

  const chunks = chunkItems(normalItems, settings.batchMaxItems, settings.batchMaxChars);

  const executionPromises: Array<Promise<void>> = [
    ...oversizedItems.map((item) => runSingle(item)),
    ...chunks.map(async (chunk) => {
      if (chunk.length === 1) {
        await runSingle(chunk[0]);
        return;
      }

      try {
        const { translations, missingIndices, truncated } = await globalLimiter.run(job.signal, () =>
          translateBatchTexts(
            chunk.map((c) => c.text),
            settings,
            chunk.map(c => c.context),
            job.signal
          )
        );

        const fallbackIndices = new Set<number>(missingIndices);
        if (truncated) {
          let lastPresent = -1;
          for (let i = chunk.length - 1; i >= 0; i--) {
            if (translations[i]) {
              lastPresent = i;
              break;
            }
          }
          if (lastPresent >= 0) {
            fallbackIndices.add(lastPresent);
          }
        }

        for (let i = 0; i < chunk.length; i++) {
          if (!fallbackIndices.has(i) && translations[i]) {
            await settleSuccess(chunk[i], translations[i]!);
          }
        }

        // Only fall back per-item for missing/truncated keys from a 200 OK response
        await Promise.all(
          Array.from(fallbackIndices).map((idx) => runSingle(chunk[idx]))
        );
      } catch (batchErr) {
        // NEVER amplify 429 / 5xx / timeout / network errors into N individual retries!
        const message =
          batchErr instanceof Error ? batchErr.message : String(batchErr);
        for (const item of chunk) {
          item.reject(message);
        }
      }
    }),
  ];

  await Promise.all(executionPromises);
  job.dispose();
  await Promise.all(waiters);
  return results;
}
