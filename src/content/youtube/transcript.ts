import { parseCaptions, type Cue } from './cues';

const SEGMENT = 'transcript-segment-view-model, ytd-transcript-segment-renderer, yt-transcript-segment-view-model';
const TRANSCRIPT_CONTAINER = 'ytd-transcript-renderer, ytd-transcript-search-panel-renderer';
const PANEL = 'ytd-engagement-panel-section-list-renderer';
const EXPANDED = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
const CLOSE = '#visibility-button button, button[aria-label="Close"], button[aria-label="关闭"]';

export function findExpandedTranscriptPanel(root: Element): Element | null {
  // The new watch layout can mount the side panel alongside the player root.
  const scope = root.closest('ytd-app') ?? root;
  for (const panel of scope.querySelectorAll(PANEL)) {
    const owner = panel.closest('ytd-watch-flexy');
    if (owner && owner !== root && !root.contains(owner)) continue;
    const visibility = panel.getAttribute('visibility');
    if (visibility && visibility !== EXPANDED) continue;
    if (panel.closest('[hidden], [aria-hidden="true"]')) continue;
    const target = panel.getAttribute('target-id') ?? '';
    if (target && !target.includes('transcript')) continue;
    if (!visibility && !panel.getClientRects().length) continue;
    if (target.includes('transcript') || panel.querySelector(SEGMENT + ', ' + TRANSCRIPT_CONTAINER)) return panel;
  }
  // Some layouts render a standalone transcript with a search field and
  // timestamped buttons. Never scan the rest of the page for time labels.
  for (const field of scope.querySelectorAll(
    '[aria-label="搜索转写内容"], [aria-label="转写设置"], [aria-label="Search transcript"], [aria-label="Transcript settings"]'
  )) {
    if (field.closest(PANEL + ', [hidden], [aria-hidden="true"]') || !field.getClientRects().length) continue;
    const owner = field.closest('ytd-watch-flexy');
    if (owner && owner !== root) continue;
    let panel = field.parentElement;
    while (panel && panel !== scope && panel !== root) {
      if (panel.querySelector('#visibility-button') && panel.querySelector('[role="button"][aria-label], button[aria-label]') &&
          panel.querySelector(SEGMENT + ', [aria-label*="秒"], [aria-label*="second"]')) return panel;
      panel = panel.parentElement;
    }
  }
  return null;
}

function timedLabel(label: string) {
  const clock = label.match(/^(\d+(?::\d{2}){1,2})\s+(.+)$/);
  if (clock) {
    const seconds = clock[1].split(':').reduce((total, part) => total * 60 + Number(part), 0);
    return { seconds, text: clock[2] };
  }
  // Accessible names use the YouTube interface language, not the video language.
  const spoken = label.match(/^(?:(\d+)\s*(?:小时|hours?)\s*)?(?:(\d+)\s*(?:分钟|minutes?)\s*)?(?:(\d+)\s*(?:秒钟?|seconds?))?\s+(.+)$/i);
  if (!spoken || !spoken.slice(1, 4).some(Boolean)) return;
  const seconds = Number(spoken[1] || 0) * 3600 + Number(spoken[2] || 0) * 60 + Number(spoken[3] || 0);
  return { seconds, text: spoken[4] };
}

export function readTranscript(panel: Element): Cue[] {
  const events = [];
  for (const row of panel.querySelectorAll(SEGMENT)) {
    const stamp = row.querySelector('.ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp')
      ?.textContent?.trim();
    const text = row.querySelector('.ytAttributedStringHost, .segment-text')?.textContent?.trim();
    if (!stamp || !text || !/^\d+(?::\d{2}){1,2}$/.test(stamp)) continue;
    const seconds = stamp.split(':').reduce((total, part) => total * 60 + Number(part), 0);
    // The transcript exposes whole-second start times only. The next line
    // ends this one, with a cap so text does not linger through long pauses.
    events.push({ tStartMs: seconds * 1000, dDurationMs: 12000, segs: [{ utf8: text }] });
  }
  if (!events.length) {
    for (const row of panel.querySelectorAll('button[aria-label], [role="button"][aria-label]')) {
      const line = timedLabel(row.getAttribute('aria-label')!.trim().replace(/\s+/g, ' '));
      if (line) events.push({ tStartMs: line.seconds * 1000, dDurationMs: 12000, segs: [{ utf8: line.text }] });
    }
  }
  return parseCaptions({ events }, false);
}

/** Use the site's own transcript UI only when timed captions are unavailable. */
export function loadTranscript(root: Element, signal: AbortSignal): Promise<Cue[]> {
  if (signal.aborted) return Promise.resolve([]);
  const expanded = findExpandedTranscriptPanel(root);
  if (expanded) {
    const cues = readTranscript(expanded);
    if (cues.length) return Promise.resolve(cues);
  }
  const button = root.querySelector<HTMLButtonElement>('ytd-video-description-transcript-section-renderer button');
  if (!expanded && (!button || button.disabled)) return Promise.resolve([]);
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  return new Promise(resolve => {
    let previousCount = 0;
    let attempts = 0;
    const timer = window.setInterval(() => {
      const panel = findExpandedTranscriptPanel(root);
      const count = panel?.querySelectorAll(SEGMENT + ', button[aria-label], [role="button"][aria-label]').length ?? 0;
      if (++attempts >= 36 || (panel && count && count === previousCount && readTranscript(panel).length)) finish();
      previousCount = count;
    }, 250);
    function finish() {
      window.clearInterval(timer);
      signal.removeEventListener('abort', finish);
      const panel = findExpandedTranscriptPanel(root);
      const cues = panel && !signal.aborted ? readTranscript(panel) : [];
      if (panel && !expanded) {
        panel.querySelector<HTMLButtonElement>(CLOSE)?.click();
        if (previousFocus?.isConnected && !panel.contains(previousFocus)) {
          previousFocus.focus({ preventScroll: true });
        } else if (!document.activeElement || document.activeElement === document.body || panel.contains(document.activeElement)) {
          root.querySelector<HTMLElement>('#movie_player')?.focus({ preventScroll: true });
        }
      }
      resolve(cues);
    }
    signal.addEventListener('abort', finish, { once: true });
    if (!expanded) button?.click();
  });
}
