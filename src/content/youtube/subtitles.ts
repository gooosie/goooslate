import { inspectDomainAutoTranslate } from '@shared/siteRules';
import type { DisplayMode, PageState, PublicSettings } from '@shared/types';
import { SubtitleTimeline } from './timeline';
import { sameTrack, watchId, watchTrack } from './tracks';

type SubtitleState = NonNullable<PageState['subtitles']>;

export class YouTubeSubtitles {
  private mode: DisplayMode = 'off';
  private timer?: number;
  private session?: AbortController;
  private id?: string;
  private player?: HTMLElement;
  private video?: HTMLVideoElement;
  private timeline?: SubtitleTimeline;
  private unavailable = false;
  private unavailableReason?: 'live';
  private adPaused = false;
  private autoWatchActive = false;
  private autoStarted = false;
  private excluded = false;
  private manualVideoId?: string;
  private manuallyStoppedVideoId?: string;
  private overlay = document.createElement('div');
  private sourceLine = document.createElement('div');
  private source = document.createElement('span');
  private targetLine = document.createElement('div');
  private target = document.createElement('span');

  constructor(private settings: PublicSettings) {
    this.overlay.className = 'goooslate-captions';
    this.overlay.translate = false;
    this.sourceLine.className = 'goooslate-caption-line goooslate-caption-source';
    this.targetLine.className = 'goooslate-caption-line goooslate-caption-target';
    this.sourceLine.dir = this.targetLine.dir = 'auto';
    this.sourceLine.hidden = this.targetLine.hidden = true;
    this.sourceLine.append(this.source);
    this.targetLine.append(this.target);
    this.overlay.append(this.sourceLine, this.targetLine);
    this.syncAutoWatch();
  }

  state(): SubtitleState | undefined {
    if (!watchId(new URL(location.href))) return undefined;
    const track = this.timeline?.track;
    const status = this.mode === 'off' ? 'off' : this.unavailable ? 'unavailable'
      : this.timeline?.status ?? 'loading';
    return {
      mode: this.mode,
      status,
      language: track?.language,
      automatic: track?.automatic,
      reason: status === 'unavailable' ? this.unavailableReason
        : this.adPaused ? 'ad' : undefined,
      error: status === 'error' ? this.timeline?.error : undefined,
      sameLanguage: this.timeline?.sameLanguage || undefined,
    };
  }

  updateSettings(next: PublicSettings) {
    const changed = next.configVersion !== this.settings.configVersion;
    const autoEnabledNow =
      !this.settings.autoStartYouTubeSubtitles && next.autoStartYouTubeSubtitles;
    this.settings = next;
    if (autoEnabledNow) {
      this.manuallyStoppedVideoId = undefined;
    }
    this.syncAutoWatch();
    if (this.mode === 'off') return;
    if (!next.apiConfigured || (this.autoStarted && !this.autoWatchActive) ||
        (this.excluded && this.manualVideoId !== watchId(new URL(location.href)))) {
      this.setMode('off');
      return;
    }
    if (this.autoStarted) this.mode = next.youtubeSubtitleMode;
    if (changed && this.timeline) {
      const track = this.timeline.track;
      this.timeline.stop();
      this.timeline = new SubtitleTimeline(track, next, this.render);
    }
    this.render();
  }

  dispose() {
    this.setMode('off', false);
    this.setAutoWatch(false);
  }

  private setAutoWatch(enabled: boolean) {
    if (enabled === this.autoWatchActive) return;
    this.autoWatchActive = enabled;
    if (enabled) {
      document.addEventListener('yt-navigate-finish', this.onAutoNavigate);
      document.addEventListener('yt-page-data-updated', this.onAutoNavigate);
      window.addEventListener('popstate', this.onAutoNavigate);
    } else {
      document.removeEventListener('yt-navigate-finish', this.onAutoNavigate);
      document.removeEventListener('yt-page-data-updated', this.onAutoNavigate);
      window.removeEventListener('popstate', this.onAutoNavigate);
    }
  }

  private syncAutoWatch() {
    // The subtitle opt-in is independent of page auto-translation, but both
    // honor the same exact, parent-domain and wildcard exclusions.
    this.excluded = inspectDomainAutoTranslate(location.hostname, this.settings).source === 'excluded';
    const shouldAuto = Boolean(
      this.settings.autoStartYouTubeSubtitles && this.settings.apiConfigured && !this.excluded
    );
    this.setAutoWatch(shouldAuto);
    if (shouldAuto) {
      this.tryAutoStart();
    }
  }

  private onAutoNavigate = () => {
    this.tryAutoStart();
  };

  private tryAutoStart() {
    if (!this.autoWatchActive) return;
    const id = watchId(new URL(location.href));
    if (!id) {
      this.manuallyStoppedVideoId = undefined;
      return;
    }
    if (this.mode !== 'off') return;
    if (this.manuallyStoppedVideoId === id) return;
    this.manuallyStoppedVideoId = undefined;
    this.setMode(this.settings.youtubeSubtitleMode, false);
  }

  retry() {
    if (this.mode === 'off' || !this.settings.apiConfigured || !watchId(new URL(location.href))) return;
    if (this.unavailableReason === 'live') return;
    if (this.timeline && this.timeline.status === 'error') {
      this.timeline.retryFailed();
      this.render();
      return;
    }
    if (this.unavailable) {
      this.reset();
      this.sync();
    }
  }

  setMode(mode: DisplayMode, userInitiated = false) {
    if (mode === 'off') {
      this.mode = 'off';
      this.autoStarted = false;
      this.manualVideoId = undefined;
      if (userInitiated) {
        this.manuallyStoppedVideoId = watchId(new URL(location.href)) ?? undefined;
      }
      window.clearInterval(this.timer);
      this.timer = undefined;
      document.removeEventListener('yt-navigate-finish', this.sync);
      this.reset();
      return;
    }
    const videoId = watchId(new URL(location.href));
    if (!this.settings.apiConfigured || !videoId || (this.excluded && !userInitiated)) return;
    if (userInitiated) this.manualVideoId = videoId;
    this.manuallyStoppedVideoId = undefined;
    // Changing how an active automatic session is displayed does not turn
    // it into a manual session that survives disabling automatic start.
    if (this.mode === 'off') this.autoStarted = !userInitiated;
    const sameMode = this.mode === mode;
    this.mode = mode;
    if (this.timer === undefined) {
      // YouTube replaces the video node and swaps ads without a page load.
      this.timer = window.setInterval(this.sync, 250);
      document.addEventListener('yt-navigate-finish', this.sync);
    }
    if (sameMode && (this.unavailable || this.timeline?.status === 'error')) {
      this.retry();
      return;
    }
    this.sync();
  }

  private reset() {
    this.session?.abort();
    this.session = undefined;
    this.timeline?.stop();
    this.timeline = undefined;
    this.unavailable = false;
    this.unavailableReason = undefined;
    this.adPaused = false;
    this.hide();
    this.id = undefined;
    this.video = undefined;
    this.player = undefined;
  }

  private sync = () => {
    const id = watchId(new URL(location.href));
    // A manual start on an excluded site applies only to the selected video.
    if (!id || (this.excluded && id !== this.manualVideoId)) {
      this.setMode('off', false);
      return;
    }
    const player = document.getElementById('movie_player');
    const video = player?.querySelector<HTMLVideoElement>('video.html5-main-video') ??
      player?.querySelector('video');
    const playerId = player?.closest('ytd-watch-flexy')?.getAttribute('video-id');
    if (!player || !video || (playerId && playerId !== id)) {
      this.reset();
      return;
    }
    const isLive = video.duration === Infinity || player.matches('.ytp-live');
    if (isLive || player.matches('.ytp-error')) {
      if (this.session) this.reset();
      this.unavailable = true;
      this.unavailableReason = isLive ? 'live' : undefined;
      return;
    }
    this.unavailableReason = undefined;
    if (this.id !== id || this.player !== player || this.video !== video) {
      this.reset();
      if (player.matches('.ad-showing, .ad-interrupting')) {
        this.adPaused = true;
        return;
      }
      this.id = id;
      this.player = player;
      this.video = video;
      this.session = new AbortController();
      const { signal } = this.session;
      for (const event of ['timeupdate', 'seeking', 'seeked', 'ended', 'loadedmetadata', 'playing']) {
        video.addEventListener(event, this.render, { signal });
      }
      watchTrack(player, this.settings.targetLang, signal, track => {
        if (signal.aborted) return;
        const current = this.timeline?.track;
        if (track && current && sameTrack(current, track)) {
          this.render();
          return;
        }
        this.timeline?.stop();
        this.unavailable = !track;
        this.unavailableReason = undefined;
        this.timeline = track ? new SubtitleTimeline(track, this.settings, this.render) : undefined;
        this.render();
      });
    }
    this.render();
  };

  private clearCue() {
    if (this.source.textContent) this.source.textContent = '';
    if (this.target.textContent) this.target.textContent = '';
    this.sourceLine.hidden = true;
    this.targetLine.hidden = true;
    this.sourceLine.removeAttribute('data-state');
    this.targetLine.removeAttribute('data-state');
    this.overlay.hidden = true;
  }

  private hide() {
    this.clearCue();
    if (this.overlay.parentElement) this.overlay.remove();
    this.player?.removeAttribute('data-goooslate-captions');
  }

  private mountOverlay(player: HTMLElement) {
    if (this.overlay.parentElement !== player) {
      player.append(this.overlay);
    }
    if (!player.hasAttribute('data-goooslate-captions')) {
      player.setAttribute('data-goooslate-captions', '');
    }
  }

  private setLine(line: HTMLDivElement, span: HTMLSpanElement, text: string, state: '' | 'pending' | 'error') {
    if (span.textContent !== text) span.textContent = text;
    line.hidden = !text;
    if (state) line.setAttribute('data-state', state);
    else line.removeAttribute('data-state');
  }

  private render = () => {
    const { video, player, timeline } = this;
    const isAd = Boolean(player?.matches('.ad-showing, .ad-interrupting'));
    this.adPaused = isAd;
    if (!timeline || !player || !video || video.ended || !video.isConnected ||
        isAd || watchId(new URL(location.href)) !== this.id) {
      timeline?.suspend();
      this.hide();
      return;
    }
    const cue = timeline.at(video.currentTime * 1000, !video.seeking);
    // Keep native captions suppressed across silent gaps while the timeline is active.
    this.mountOverlay(player);
    if (!cue) {
      this.clearCue();
      return;
    }
    const hasTranslation = cue.translation !== undefined && !cue.skipped && cue.translation !== cue.original;
    const isSettled = cue.skipped || cue.translation !== undefined;
    let source = '';
    let target = '';
    let sourceState: '' | 'pending' | 'error' = '';
    let targetState: '' | 'pending' | 'error' = '';

    if (this.mode === 'bilingual') {
      if (hasTranslation) {
        source = cue.original;
        target = cue.translation!;
      } else if (cue.skipped && timeline.sameLanguage) {
        target = cue.original;
      } else {
        source = cue.original;
        sourceState = cue.failed ? 'error' : isSettled ? '' : 'pending';
      }
    } else if (hasTranslation) {
      target = cue.translation!;
    } else if (isSettled) {
      target = cue.original;
    } else {
      target = cue.original;
      targetState = cue.failed ? 'error' : 'pending';
    }

    this.setLine(this.sourceLine, this.source, source, sourceState);
    this.setLine(this.targetLine, this.target, target, targetState);
    const sourceLang = timeline.track.language || '';
    if (this.sourceLine.lang !== sourceLang) this.sourceLine.lang = sourceLang;
    const targetLang = hasTranslation ? this.settings.targetLang : sourceLang;
    if (this.targetLine.lang !== targetLang) this.targetLine.lang = targetLang;
    this.overlay.hidden = !source && !target;
  };
}
