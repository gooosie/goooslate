import { detectPageLanguageState, htmlLangMatchesTarget } from '@shared/language';
import { shouldAutoTranslateDomain } from '@shared/siteRules';
import type { PublicSettings } from '@shared/types';
import type { PageTranslator } from './scheduler';

export interface AutoStartOptions {
  debounceMs?: number;
  hydrationTimeoutMs?: number;
  routeSettleTimeoutMs?: number;
}

/**
 * Coordinates automatic page translation start, sparse SPA hydration watching,
 * and post-skip SPA route navigation settlement (handling routes that render
 * loading indicators before async foreign-language prose arrives).
 */
export class AutoStartController {
  private translator: PageTranslator;
  private currentSettings: PublicSettings;
  private userManuallyStopped = false;
  private autoStarted = false;
  private hydrationObserver: MutationObserver | null = null;
  private hydrationDebounce: number | null = null;
  private hydrationTimeout: number | null = null;
  private routeObserver: MutationObserver | null = null;
  private lastEvaluatedUrl = location.href;
  private readonly debounceMs: number;
  private readonly hydrationTimeoutMs: number;
  private readonly routeSettleTimeoutMs: number;
  private readonly boundUrlHandler: () => void;

  constructor(
    translator: PageTranslator,
    initialSettings: PublicSettings,
    options: AutoStartOptions = {}
  ) {
    this.translator = translator;
    this.currentSettings = initialSettings;
    this.debounceMs = options.debounceMs ?? 120;
    this.hydrationTimeoutMs = options.hydrationTimeoutMs ?? 8000;
    this.routeSettleTimeoutMs = options.routeSettleTimeoutMs ?? 6000;

    this.boundUrlHandler = () => this.onUrlNavigation();
    window.addEventListener('popstate', this.boundUrlHandler);
    window.addEventListener('hashchange', this.boundUrlHandler);
  }

  setSettings(next: PublicSettings): void {
    this.currentSettings = next;
    if (this.autoStarted && (!next.apiConfigured || !shouldAutoTranslateDomain(location.hostname, next))) {
      this.autoStarted = false;
      this.translator.stop();
    }
  }

  setUserManuallyStopped(stopped: boolean): void {
    this.userManuallyStopped = stopped;
    if (stopped) {
      this.autoStarted = false;
      this.stopAllWatches();
    }
  }

  private startTranslation(): void {
    this.autoStarted = true;
    this.translator.start();
  }

  stopAllWatches(): void {
    this.stopHydrationWatch();
    this.stopRouteWatch();
  }

  dispose(): void {
    this.stopAllWatches();
    window.removeEventListener('popstate', this.boundUrlHandler);
    window.removeEventListener('hashchange', this.boundUrlHandler);
  }

  private stopHydrationWatch(): void {
    this.hydrationObserver?.disconnect();
    this.hydrationObserver = null;
    if (this.hydrationDebounce !== null) {
      window.clearTimeout(this.hydrationDebounce);
      this.hydrationDebounce = null;
    }
    if (this.hydrationTimeout !== null) {
      window.clearTimeout(this.hydrationTimeout);
      this.hydrationTimeout = null;
    }
  }

  private stopRouteWatch(): void {
    this.routeObserver?.disconnect();
    this.routeObserver = null;
  }

  /**
   * Low-cost URL change watch used after a page is skipped as target-language,
   * so SPA pushState / popstate navigation to a foreign-language route enters
   * a bounded route-settlement watch instead of locking out on a loading spinner.
   */
  private startRouteWatch(): void {
    if (this.routeObserver || !document.body) return;
    this.lastEvaluatedUrl = location.href;
    this.routeObserver = new MutationObserver(() => {
      if (location.href === this.lastEvaluatedUrl) return;
      this.handleRouteTransition();
    });
    this.routeObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  private onUrlNavigation(): void {
    if (location.href === this.lastEvaluatedUrl) return;
    if (this.translator.getState().active || this.userManuallyStopped) {
      this.lastEvaluatedUrl = location.href;
      return;
    }
    this.handleRouteTransition();
  }

  private handleRouteTransition(): void {
    this.lastEvaluatedUrl = location.href;
    this.stopRouteWatch();
    this.stopHydrationWatch();
    this.translator.clearSkippedReason();
    this.tryAutoStart(this.currentSettings, true);
  }

  private startSettlementWatch(waitForRouteContent: boolean): void {
    this.stopHydrationWatch();
    if (!document.body) return;

    const evaluate = () => {
      if (this.userManuallyStopped || this.translator.getState().active) {
        this.stopHydrationWatch();
        return;
      }

      // If another SPA navigation happened during settlement, restart the settlement window
      if (location.href !== this.lastEvaluatedUrl) {
        this.handleRouteTransition();
        return;
      }

      const nextState = detectPageLanguageState(
        document,
        this.currentSettings.targetLang,
        this.translator.isMultilingualSite()
      );
      if (nextState === 'foreign') {
        this.stopHydrationWatch();
        this.stopRouteWatch();
        this.startTranslation();
      } else if (nextState === 'target' && !waitForRouteContent) {
        this.stopHydrationWatch();
        this.translator.markSkippedByLanguage();
        this.startRouteWatch();
      }
      // When waitForRouteContent is true and nextState is still 'target' or 'insufficient',
      // keep watching within the bounded window until async route prose replaces old content.
    };

    this.hydrationObserver = new MutationObserver(() => {
      if (this.hydrationDebounce !== null) window.clearTimeout(this.hydrationDebounce);
      this.hydrationDebounce = window.setTimeout(() => {
        this.hydrationDebounce = null;
        evaluate();
      }, this.debounceMs);
    });
    this.hydrationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    const timeoutMs = waitForRouteContent ? this.routeSettleTimeoutMs : this.hydrationTimeoutMs;
    this.hydrationTimeout = window.setTimeout(() => {
      this.stopHydrationWatch();
      if (this.translator.getState().active || this.userManuallyStopped) return;

      const finalState = detectPageLanguageState(
        document,
        this.currentSettings.targetLang,
        this.translator.isMultilingualSite()
      );
      if (finalState === 'foreign') {
        this.stopRouteWatch();
        this.startTranslation();
        return;
      }

      const htmlLang = document.documentElement?.getAttribute('lang') ?? '';
      if (
        finalState === 'target' ||
        htmlLangMatchesTarget(htmlLang, this.currentSettings.targetLang)
      ) {
        this.translator.markSkippedByLanguage();
      }
      this.startRouteWatch();
    }, timeoutMs);
  }

  tryAutoStart(settings: PublicSettings, waitForRouteContent = false): void {
    this.currentSettings = settings;
    if (this.userManuallyStopped || this.translator.getState().active) return;
    if (!settings.apiConfigured || !shouldAutoTranslateDomain(location.hostname, settings)) {
      this.stopAllWatches();
      return;
    }

    this.lastEvaluatedUrl = location.href;
    const langState = detectPageLanguageState(
      document,
      settings.targetLang,
      this.translator.isMultilingualSite()
    );

    if (langState === 'foreign') {
      this.stopAllWatches();
      this.startTranslation();
      return;
    }

    if (langState === 'target' && !waitForRouteContent) {
      this.stopHydrationWatch();
      this.translator.markSkippedByLanguage();
      this.startRouteWatch();
      return;
    }

    // Sparse / hydrating SPA shell OR just navigated to a new SPA route where old prose
    // or a loading spinner may still be rendered before async content arrives.
    this.startSettlementWatch(waitForRouteContent);
  }
}
