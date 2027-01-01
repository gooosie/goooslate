import { parseCaptions, type Cue } from './cues';
import { loadTranscript } from './transcript';

export interface CaptionTrack {
  cues: Cue[];
  language: string;
  automatic?: boolean;
}

export function sameTrack(a: CaptionTrack, b: CaptionTrack): boolean {
  return a.language === b.language && a.automatic === b.automatic &&
    a.cues.length === b.cues.length && a.cues.every((cue, i) => {
      const other = b.cues[i];
      return cue.start === other.start && cue.end === other.end && cue.text === other.text;
    });
}

export function watchId(url: URL): string | null {
  if (!/^https:\/\/(www\.)?youtube\.com$/.test(url.origin) || url.pathname !== '/watch') return null;
  const id = url.searchParams.get('v');
  return id && /^[\w-]+$/.test(id) ? id : null;
}

// Only request caption data from the current YouTube origin for this video.
// Never pass a signed URL, player metadata or credentials to the translator.
export function captionUrl(raw: string, page: URL): URL | null {
  if (!raw.includes('/api/timedtext?')) return null;
  try {
    const url = new URL(raw, page);
    const id = watchId(page);
    if (!id || url.origin !== page.origin || url.pathname !== '/api/timedtext' ||
        url.username || url.password || url.searchParams.get('v') !== id ||
        !url.searchParams.get('lang')) return null;
    if (url.searchParams.has('tlang')) url.searchParams.delete('tlang');
    if (url.searchParams.get('fmt') !== 'json3') url.searchParams.set('fmt', 'json3');
    return url;
  } catch {
    return null;
  }
}

function initialTrack(page: URL, target: string): URL | null {
  // The initial response may be stale after an in-tab navigation. Validate
  // each URL independently and parse only JSON strings, never page code.
  const urls: URL[] = [];
  for (const script of document.scripts) {
    if (script.src) continue;
    const source = script.textContent || '';
    if (!source.includes('"captionTracks"')) continue;
    for (const match of source.matchAll(/"baseUrl"\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
      if (!match[1].includes('/api/timedtext?')) continue;
      try {
        const url = captionUrl(JSON.parse(match[1]), page);
        if (url) urls.push(url);
      } catch { /* Incomplete player data */ }
    }
  }
  const source = urls.find(url => url.searchParams.get('kind') === 'asr')?.searchParams.get('lang');
  return urls.find(url => url.searchParams.get('lang') === source) ??
    urls.find(url => url.searchParams.get('lang')!.split('-')[0] !== target.split('-')[0]) ??
    urls[0] ?? null;
}

/**
 * Prefer the player's own selected subtitle resource, including on SPA navigations.
 * Resource timing works in the isolated content script without patching page APIs.
 */
export function watchTrack(
  player: HTMLElement,
  target: string,
  signal: AbortSignal,
  onTrack: (track: CaptionTrack | null) => void
): void {
  const page = new URL(location.href);
  let activeUrl = '';
  let request: AbortController | undefined;
  let fallbackController: AbortController | undefined;
  let activated: HTMLButtonElement | undefined;
  let restoreToOn: HTMLButtonElement | undefined;
  let timer: number | undefined;
  let cycleTimer: number | undefined;
  let triedButton = false;
  let buttonPending = false;
  let readinessChecks = 0;
  const ownRequests = new Set<string>();

  async function fallback() {
    const root = player.closest('ytd-watch-flexy');
    const previous = request;
    fallbackController?.abort();
    const controller = fallbackController = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    let cues: Cue[] = [];
    try {
      cues = root ? await loadTranscript(root, controller.signal) : [];
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (fallbackController === controller) fallbackController = undefined;
    }
    if (signal.aborted || controller.signal.aborted || request !== previous || watchId(new URL(location.href)) !== watchId(page)) return;
    onTrack(cues.length ? { cues, language: '' } : null);
  }

  function restoreButton() {
    window.clearTimeout(timer);
    window.clearTimeout(cycleTimer);
    timer = undefined;
    cycleTimer = undefined;
    buttonPending = false;
    if (activated?.isConnected && activated.getAttribute('aria-pressed') === 'true') {
      activated.click();
    }
    activated = undefined;
    if (restoreToOn?.isConnected && restoreToOn.getAttribute('aria-pressed') === 'false') {
      restoreToOn.click();
    }
    restoreToOn = undefined;
  }

  function tryButton() {
    if (signal.aborted || watchId(new URL(location.href)) !== watchId(page)) return;
    const button = player.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
    const canToggle = button && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
    // During in-tab navigation the <video> may precede the CC controls and
    // description. Give the new page a bounded chance to finish rendering.
    if (!triedButton && !canToggle && readinessChecks++ < 8 &&
        !document.querySelector('ytd-video-description-transcript-section-renderer button')) {
      timer = window.setTimeout(tryButton, 250);
    } else if (!triedButton && canToggle && button.getAttribute('aria-pressed') === 'false') {
      triedButton = true;
      buttonPending = true;
      activated = button;
      button.click();
      timer = window.setTimeout(() => {
        restoreButton();
        void fallback();
      }, 4500);
    } else if (!triedButton && canToggle && button.getAttribute('aria-pressed') === 'true') {
      // CC is already enabled: wait briefly for an in-flight player request
      // before cycling CC off->on so YouTube emits a fresh signed timedtext fetch
      // (important on long playlists where Resource Timing exceeds 250 entries).
      triedButton = true;
      buttonPending = true;
      cycleTimer = window.setTimeout(() => {
        cycleTimer = undefined;
        if (signal.aborted || !buttonPending || !button.isConnected) return;
        if (button.getAttribute('aria-pressed') === 'true') {
          restoreToOn = button;
          button.click();
          cycleTimer = window.setTimeout(() => {
            cycleTimer = undefined;
            if (signal.aborted || !restoreToOn?.isConnected) return;
            if (restoreToOn.getAttribute('aria-pressed') === 'false') {
              restoreToOn.click();
            }
            restoreToOn = undefined;
          }, 80);
        }
      }, 500);
      timer = window.setTimeout(() => {
        restoreButton();
        void fallback();
      }, 3200);
    } else {
      void fallback();
    }
  }

  async function load(url: URL) {
    if (signal.aborted || url.href === activeUrl) return;
    activeUrl = url.href;
    fallbackController?.abort();
    request?.abort();
    const current = request = new AbortController();
    const timeout = window.setTimeout(() => current.abort(), 8000);
    let cues: Cue[] = [];
    const automatic = url.searchParams.get('kind') === 'asr';
    try {
      ownRequests.add(url.href);
      const response = await fetch(url, {
        credentials: 'same-origin', redirect: 'error', signal: current.signal,
      });
      if (response.ok) cues = parseCaptions(await response.json(), automatic);
    } catch {
      // An unavailable or expired track may return an empty 200 response.
    } finally {
      window.clearTimeout(timeout);
    }
    if (signal.aborted || current !== request || watchId(new URL(location.href)) !== watchId(page)) return;
    if (cues.length) {
      // The CC timer may have started a transcript while this request was in flight.
      fallbackController?.abort();
      restoreButton();
      onTrack({ cues, automatic, language: url.searchParams.get('lang')! });
    } else {
      activeUrl = '';
      if (!buttonPending) tryButton();
    }
  }

  const observer = new PerformanceObserver(list => {
    if (signal.aborted) return;
    for (const entry of list.getEntries()) {
      if (ownRequests.delete(entry.name)) continue;
      const url = captionUrl(entry.name, page);
      if (url) {
        restoreButton();
        void load(url);
      }
    }
  });
  observer.observe({ type: 'resource' });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    fallbackController?.abort();
    request?.abort();
    restoreButton();
  }, { once: true });

  const startUnsignedParallelTrigger = (url: URL) => {
    // Modern YouTube timedtext URLs from initial HTML often omit the player's
    // proof-of-origin token (pot) and return an empty 200. When the CC control
    // is available, kick off the player's own signed fetch immediately in
    // parallel instead of waiting 1-2s for the unsigned fetch to fail first.
    const button = player.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
    const canToggle = Boolean(button && !button.disabled && button.getAttribute('aria-disabled') !== 'true');
    const pressed = button?.getAttribute('aria-pressed');
    if (!url.searchParams.has('pot') && canToggle && (pressed === 'false' || pressed === 'true')) {
      tryButton();
    }
  };

  let resourceFallback: URL | null = null;
  for (const entry of performance.getEntriesByType('resource').reverse()) {
    const url = captionUrl(entry.name, page);
    if (!url) continue;
    if (url.searchParams.has('pot')) {
      void load(url);
      return;
    }
    if (!resourceFallback) resourceFallback = url;
  }
  if (resourceFallback) {
    void load(resourceFallback);
    startUnsignedParallelTrigger(resourceFallback);
    return;
  }
  const url = initialTrack(page, target);
  if (url) {
    void load(url);
    startUnsignedParallelTrigger(url);
  } else {
    tryButton();
  }
}
