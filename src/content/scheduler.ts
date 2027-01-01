import { shouldTranslateText } from '@shared/language';
import { matchSiteRule } from '@shared/siteRules';
import { ShadowStyleRegistry } from './shadowStyles';
import type {
  DisplayMode,
  PageState,
  PublicSettings,
  RuntimeMessage,
  SiteRule,
  TranslateItemsResponse,
} from '@shared/types';
import {
  ATTR_ID,
  buildExcludeSelectorsForRule,
  collectCandidatesWithScopes,
  extractCleanText,
  getEffectiveSourceLang,
  isSourceElementEligible,
  matchesAnySelector,
  resolveLocalScanAnchor,
  ruleSelectors,
  TRANSLATION_TAG,
  type TranslationCandidate,
} from './domWalker';
import {
  applyDocumentDisplayMode,
  applyDocumentTheme,
  cleanSourceElementAttributes,
  injectTranslationPlaceholder,
  removeAllInjectedTranslations,
  setTranslationDone,
  setTranslationError,
  setTranslationUpdating,
} from './injector';

interface TrackedParagraph {
  id: string;
  element: HTMLElement;
  text: string;
  lastTranslation?: string;
  version: number;
  insertMode: 'append' | 'after';
  inline: boolean;
  recovery?: TranslationCandidate['recovery'];
  targetEl?: HTMLElement;
  status: 'observed' | 'queued' | 'translating' | 'done' | 'error';
}

const DEBOUNCE_MS = 220;
const MAX_WAIT_MS = 600;
const SETTLE_MS = 1600;

export class PageTranslator {
  private settings: PublicSettings;
  private active = false;
  private displayMode: DisplayMode = 'off';
  private activeRule: SiteRule | null = null;
  private excludeSelectors: string[] = [];
  private scopeSelectors: string[] = [];
  private skippedReason?: 'target-language';
  private configInvalidated = false;
  private sessionGen = 0;
  private seq = 0;

  private paragraphsById = new Map<string, TrackedParagraph>();
  private paragraphsByElement = new WeakMap<HTMLElement, TrackedParagraph>();
  private dirtySourceElements = new Set<HTMLElement>();
  private pendingScanRoots = new Set<HTMLElement | ShadowRoot>();
  private observedShadowRoots = new Set<ShadowRoot>();
  private shadowStyles = new ShadowStyleRegistry();
  private needsPrune = false;
  private needsRouteScan = false;
  private flushQueue: TrackedParagraph[] = [];
  private flushTimer: number | null = null;
  private mutationTimer: number | null = null;
  private mutationWaitStart: number | null = null;
  private lastUrl = location.href;
  private settleTimer: number | null = null;
  private matchedElements = new Set<HTMLElement>();

  private intersectionObserver: IntersectionObserver | null = null;
  private mutationObserver: MutationObserver | null = null;

  constructor(settings: PublicSettings) {
    this.settings = settings;
    this.syncRule(settings);
  }

  private syncRule(settings: PublicSettings): void {
    this.activeRule = matchSiteRule(location.hostname, settings.customSiteRulesJson, location.pathname);
    this.excludeSelectors = buildExcludeSelectorsForRule(this.activeRule);
    this.scopeSelectors = this.activeRule ? ruleSelectors(this.activeRule) : [];
  }

  private readonly checkRoute = () => {
    if (location.href === this.lastUrl) return;
    const oldUrl = new URL(this.lastUrl);
    this.lastUrl = location.href;
    if (oldUrl.pathname === location.pathname && oldUrl.search === location.search) return;
    const previousRule = this.activeRule;
    if (oldUrl.pathname !== location.pathname) this.syncRule(this.settings);
    // Feed pagination and client-side filters can update the URL repeatedly.
    // Keep translations and pending requests while the extraction scope is unchanged.
    if (previousRule === this.activeRule) {
      if (this.active && !this.activeRule?.restricted) {
        this.needsRouteScan = true;
        this.scheduleMutationWork();
      }
      return;
    }
    if (this.active) this.restart(this.displayMode);
    else this.configInvalidated = true;
  };

  updateSettings(next: PublicSettings): void {
    const configChanged = next.configVersion !== this.settings.configVersion;
    this.settings = next;
    this.syncRule(next);

    if (this.active) {
      applyDocumentTheme(next.theme);
      if (configChanged) {
        const preservedMode = this.displayMode === 'off' ? 'bilingual' : this.displayMode;
        this.restart(preservedMode);
      }
    } else if (configChanged && this.paragraphsById.size > 0) {
      this.configInvalidated = true;
    }
  }

  isMultilingualSite(): boolean {
    this.checkRoute();
    return Boolean(this.activeRule?.multilingual);
  }

  markSkippedByLanguage(): void {
    if (!this.active) {
      this.skippedReason = 'target-language';
    }
  }

  clearSkippedReason(): void {
    this.skippedReason = undefined;
  }

  getState(): PageState {
    this.checkRoute();
    let translatedCount = 0;
    let pendingCount = 0;
    let observed = 0;
    let failed = 0;
    let recovered = 0;
    let fallback = false;
    for (const p of this.paragraphsById.values()) {
      if (!p.element.isConnected) continue;
      if (p.recovery) recovered++;
      if (p.recovery === 'fallback') fallback = true;
      if (p.status === 'done' && p.targetEl?.isConnected) translatedCount++;
      else if (p.status === 'queued' || p.status === 'translating') pendingCount++;
      else if (p.status === 'observed') observed++;
      else if (p.status === 'error') failed++;
    }
    const hasContent = translatedCount + pendingCount + observed + failed > 0;
    let status: NonNullable<PageState['coverage']>['status'] = 'normal';
    if (this.activeRule?.restricted) status = 'restricted';
    else if (!hasContent && this.settleTimer !== null) status = 'waiting';
    else if (!hasContent) status = this.matchedElements.size ? 'filtered' : 'unmatched';
    else if (fallback) status = 'fallback';
    else if (recovered) status = 'supplemented';
    return {
      active: this.active,
      displayMode: this.displayMode,
      theme: this.settings.theme,
      domain: location.hostname,
      translatedCount,
      pendingCount,
      matchedRule: this.activeRule?.name ?? '通用规则',
      coverage: this.active && this.activeRule
        ? { status, matched: this.matchedElements.size, observed, recovered, failed }
        : undefined,
      skippedReason: this.active ? undefined : this.skippedReason,
    };
  }

  start(initialMode: DisplayMode = 'bilingual'): void {
    this.checkRoute();
    this.skippedReason = undefined;

    if (this.configInvalidated) {
      this.configInvalidated = false;
      this.clearAllTrackedDom();
    }

    if (this.active) {
      if (this.displayMode === 'off') {
        this.setDisplayMode(initialMode === 'off' ? 'bilingual' : initialMode);
      }
      return;
    }

    this.sessionGen++;
    this.active = true;
    this.displayMode = initialMode === 'off' ? 'bilingual' : initialMode;
    applyDocumentDisplayMode(this.displayMode);
    applyDocumentTheme(this.settings.theme);

    window.addEventListener('popstate', this.checkRoute);
    window.addEventListener('hashchange', this.checkRoute);
    if (this.activeRule?.restricted) {
      this.setupObservers();
      return;
    }
    if (this.activeRule) {
      this.settleTimer = window.setTimeout(() => {
        this.settleTimer = null;
        if (this.active && (this.activeRule?.fallbackSelectors || !this.paragraphsById.size)) {
          this.scanRoot(document);
        }
      }, SETTLE_MS);
    }
    this.setupObservers();
    this.resumeExistingParagraphs();
    this.scanRoot(document);
  }

  stop(clearDom = false): void {
    this.sessionGen++;
    this.active = false;
    this.displayMode = 'off';
    window.removeEventListener('popstate', this.checkRoute);
    window.removeEventListener('hashchange', this.checkRoute);
    if (this.settleTimer !== null) window.clearTimeout(this.settleTimer);
    this.settleTimer = null;

    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.mutationTimer !== null) {
      window.clearTimeout(this.mutationTimer);
      this.mutationTimer = null;
    }
    this.mutationWaitStart = null;
    this.needsPrune = false;
    this.needsRouteScan = false;
    this.pendingScanRoots.clear();
    this.matchedElements.clear();

    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.observedShadowRoots.clear();
    this.flushQueue = [];
    this.dirtySourceElements.clear();

    if (clearDom) {
      this.configInvalidated = false;
      this.clearAllTrackedDom();
    } else {
      for (const p of this.paragraphsById.values()) {
        if (p.status === 'queued' || p.status === 'translating') {
          p.status = 'observed';
        }
      }
      applyDocumentDisplayMode('off');
    }
  }

  private clearAllTrackedDom(): void {
    removeAllInjectedTranslations(this.paragraphsById.values());
    this.shadowStyles.clear();
    this.paragraphsById.clear();
    this.paragraphsByElement = new WeakMap();
  }

  restart(mode: DisplayMode = 'bilingual'): void {
    this.stop(true);
    this.start(mode);
  }

  rescan(): PageState {
    this.checkRoute();
    if (this.active && !this.activeRule?.restricted) {
      if (this.settleTimer !== null) window.clearTimeout(this.settleTimer);
      this.settleTimer = null;
      this.pruneDetachedParagraphs();
      for (const p of this.paragraphsById.values()) this.dirtySourceElements.add(p.element);
      this.recheckDirtyParagraphs();
      this.scanRoot(document);
    }
    return this.getState();
  }

  toggle(): PageState {
    if (!this.active) {
      this.start('bilingual');
    } else if (this.displayMode === 'off') {
      this.setDisplayMode('bilingual');
    } else {
      this.stop(false);
    }
    return this.getState();
  }

  setDisplayMode(mode: DisplayMode): PageState {
    if (mode === 'off') {
      this.stop(false);
      return this.getState();
    }
    if (!this.active) {
      this.start(mode);
    } else {
      this.displayMode = mode;
      applyDocumentDisplayMode(mode);
    }
    return this.getState();
  }

  private revokeTrackedParagraph(p: TrackedParagraph): void {
    this.intersectionObserver?.unobserve(p.element);
    p.targetEl?.remove();
    p.targetEl = undefined;
    cleanSourceElementAttributes(p.element);
    this.paragraphsById.delete(p.id);
    this.paragraphsByElement.delete(p.element);
  }

  /**
   * On resume: prune detached nodes, re-validate privacy/eligibility and current text
   * for ALL kept paragraphs (catching edits made while paused!), and restore observers.
   */
  private resumeExistingParagraphs(): void {
    this.pruneDetachedParagraphs();
    const minLength = this.activeRule?.minLength ?? 3;

    for (const p of Array.from(this.paragraphsById.values())) {
      if (!p.element.isConnected) continue;

      if (!this.isInScope(p.element)) {
        this.revokeTrackedParagraph(p);
        continue;
      }

      const currentText = extractCleanText(p.element, this.excludeSelectors);
      if (currentText !== p.text) {
        p.text = currentText;
        p.lastTranslation = undefined;
        p.version++;

        const sourceLang = getEffectiveSourceLang(p.element);
        if (!shouldTranslateText(currentText, this.settings.targetLang, minLength, sourceLang)) {
          this.revokeTrackedParagraph(p);
          continue;
        }

        if (p.targetEl?.isConnected) {
          setTranslationUpdating(p.targetEl);
        }
        p.status = 'observed';
      }

      if (p.status === 'observed') {
        if (this.intersectionObserver) {
          this.intersectionObserver.observe(p.element);
        } else {
          this.enqueueParagraph(p);
        }
      } else if (p.status === 'done' && (!p.targetEl || !p.targetEl.isConnected)) {
        this.repairParagraphTarget(p);
      }
    }
  }

  getObservedShadowRootCount(): number {
    return this.observedShadowRoots.size;
  }

  private observeShadowRoots(roots: ShadowRoot[]): void {
    if (!this.mutationObserver || !this.active) return;
    for (const sr of roots) {
      if (!sr.isConnected || !sr.host?.isConnected) continue;
      this.shadowStyles.ensure(sr);
      if (this.observedShadowRoots.has(sr)) continue;
      this.observedShadowRoots.add(sr);
      try {
        this.mutationObserver.observe(sr, this.observerOptions());
      } catch {
        this.observedShadowRoots.delete(sr);
      }
    }
  }

  private observerOptions(): MutationObserverInit {
    const attributeFilter = ['hidden', 'aria-hidden', 'aria-busy', 'translate', 'contenteditable'];
    if (this.activeRule?.watchExpansion) attributeFilter.push('class', 'style', 'expanded', 'is-expanded');
    return { childList: true, subtree: true, characterData: true, attributeFilter };
  }

  private attachMutationTargets(): void {
    if (!this.mutationObserver) return;
    if (document.body) {
      this.mutationObserver.observe(document.body, this.observerOptions());
    }
    for (const sr of Array.from(this.observedShadowRoots)) {
      if (!sr.isConnected || !sr.host?.isConnected) {
        this.observedShadowRoots.delete(sr);
        continue;
      }
      try {
        this.mutationObserver.observe(sr, this.observerOptions());
      } catch {
        this.observedShadowRoots.delete(sr);
      }
    }
  }

  private rebuildMutationObserver(): void {
    if (!this.mutationObserver || !this.active) return;
    this.mutationObserver.disconnect();
    this.attachMutationTargets();
  }

  private setupObservers(): void {
    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        if (!this.active) return;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          const tracked = this.paragraphsByElement.get(el);
          if (!tracked || tracked.status !== 'observed') continue;
          this.intersectionObserver?.unobserve(el);
          this.enqueueParagraph(tracked);
        }
      },
      {
        rootMargin: '350px 0px 550px 0px',
        threshold: 0,
      }
    );

    this.mutationObserver = new MutationObserver((mutations) => {
      if (!this.active) return;
      const generation = this.sessionGen;
      this.checkRoute();
      if (generation !== this.sessionGen || this.activeRule?.restricted) return;
      let schedule = false;

      for (const m of mutations) {
        const targetEl =
          m.target.nodeType === Node.ELEMENT_NODE
            ? (m.target as Element)
            : m.target.parentElement;

        if (targetEl?.closest(TRANSLATION_TAG)) continue;

        if (m.type === 'attributes' && targetEl) {
          const expansion = this.activeRule?.watchExpansion;
          const layout = m.attributeName === 'class' || m.attributeName === 'style' ||
            m.attributeName === 'expanded' || m.attributeName === 'is-expanded';
          if (layout && (!expansion || !targetEl.closest(expansion))) continue;
          // Collapsing a container can hide an entire set of previously observed paragraphs.
          for (const p of this.paragraphsById.values()) {
            if (targetEl.contains(p.element) || p.element.contains(targetEl)) {
              this.dirtySourceElements.add(p.element);
            }
          }
          const anchor = resolveLocalScanAnchor(targetEl, this.activeRule);
          if (anchor) this.pendingScanRoots.add(anchor);
          schedule = true;
          continue;
        }

        const trackedAncestor = targetEl?.closest<HTMLElement>(`[${ATTR_ID}]`);
        if (trackedAncestor) {
          this.dirtySourceElements.add(trackedAncestor);
          schedule = true;
        }

        if (m.type === 'childList') {
          if (m.removedNodes.length > 0) {
            this.needsPrune = true;
            schedule = true;
          }
          for (const node of Array.from(m.addedNodes)) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              const el = node as Element;
              if (el.tagName === TRANSLATION_TAG.toUpperCase()) continue;
              if (el.closest(TRANSLATION_TAG)) continue;
              if (!trackedAncestor) {
                const anchor = resolveLocalScanAnchor(el, this.activeRule);
                if (anchor) this.pendingScanRoots.add(anchor);
              }
              schedule = true;
            } else if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) {
              if (!trackedAncestor) {
                const anchor = resolveLocalScanAnchor(m.target, this.activeRule);
                if (anchor) this.pendingScanRoots.add(anchor);
              }
              schedule = true;
            }
          }
        } else if (m.type === 'characterData' && !trackedAncestor) {
          // Untracked text mutation (e.g. virtual-list Chinese node reused as English)
          const anchor = resolveLocalScanAnchor(m.target, this.activeRule);
          if (anchor) {
            this.pendingScanRoots.add(anchor);
            schedule = true;
          }
        }
      }

      if (schedule) {
        this.scheduleMutationWork();
      }
    });

    this.attachMutationTargets();
  }

  /**
   * Debounced with a maxWait ceiling so continuous SPA animations/timers
   * can never starve DOM rescanning.
   */
  private scheduleMutationWork(): void {
    const now = Date.now();
    if (this.mutationWaitStart === null) {
      this.mutationWaitStart = now;
    }

    const elapsed = now - this.mutationWaitStart;
    const remainingMax = Math.max(0, MAX_WAIT_MS - elapsed);
    const delay = Math.min(DEBOUNCE_MS, remainingMax);

    if (this.mutationTimer !== null) {
      window.clearTimeout(this.mutationTimer);
    }
    this.mutationTimer = window.setTimeout(() => {
      this.mutationTimer = null;
      this.mutationWaitStart = null;
      if (!this.active) return;

      const doPrune = this.needsPrune;
      const scanRoute = this.needsRouteScan;
      const localRoots = Array.from(this.pendingScanRoots);
      this.needsPrune = false;
      this.needsRouteScan = false;
      this.pendingScanRoots.clear();

      if (doPrune || scanRoute) {
        this.pruneDetachedParagraphs();
        this.repairAllMissingTargets();
      }
      if (scanRoute) {
        for (const p of this.paragraphsById.values()) this.dirtySourceElements.add(p.element);
      }
      this.recheckDirtyParagraphs();

      if (scanRoute) {
        this.scanRoot(document);
      } else if (localRoots.length > 0) {
        // Prune redundant nested roots before scanning locally
        const connected = localRoots.filter((r) =>
          r instanceof ShadowRoot ? Boolean(r.isConnected && r.host?.isConnected) : r.isConnected
        );
        const topRoots = connected.filter(
          (r) =>
            !connected.some(
              (other) =>
                other !== r &&
                other instanceof HTMLElement &&
                r instanceof HTMLElement &&
                other.contains(r)
            )
        );
        for (const root of topRoots) {
          this.scanRoot(root);
        }
      }
    }, delay);
  }

  private pruneDetachedParagraphs(): void {
    for (const el of this.matchedElements) {
      if (!el.isConnected) this.matchedElements.delete(el);
    }
    for (const p of Array.from(this.paragraphsById.values())) {
      if (!p.element.isConnected) {
        this.revokeTrackedParagraph(p);
      }
    }
    this.pruneDetachedShadowRoots();
  }

  private pruneDetachedShadowRoots(): void {
    this.shadowStyles.pruneDetached();
    if (this.observedShadowRoots.size === 0) return;
    let removedAny = false;
    for (const sr of Array.from(this.observedShadowRoots)) {
      if (!sr.isConnected || !sr.host?.isConnected) {
        this.observedShadowRoots.delete(sr);
        removedAny = true;
      }
    }
    if (removedAny) {
      this.rebuildMutationObserver();
    }
  }

  private createTargetPlaceholder(p: TrackedParagraph): HTMLElement {
    const injected = injectTranslationPlaceholder(
      p.id,
      p.element,
      p.insertMode,
      this.settings.targetLang,
      () => {
        if (
          !this.active ||
          this.paragraphsById.get(p.id) !== p ||
          p.status === 'translating' ||
          this.flushQueue.includes(p)
        ) {
          return;
        }
        p.status = 'queued';
        this.flushQueue.push(p);
        this.scheduleFlush();
      },
      p.inline
    );
    p.targetEl = injected.targetEl;
    return injected.targetEl;
  }

  private repairParagraphTarget(p: TrackedParagraph): void {
    if (!p.element.isConnected) return;
    if (p.targetEl?.isConnected) return;

    const targetEl = this.createTargetPlaceholder(p);
    if (p.lastTranslation) {
      setTranslationDone(targetEl, p.lastTranslation, p.element);
      p.status = 'done';
    } else if (!this.flushQueue.includes(p)) {
      p.status = 'queued';
      this.flushQueue.push(p);
      this.scheduleFlush();
    }
  }

  private repairAllMissingTargets(): void {
    for (const p of this.paragraphsById.values()) {
      if (p.element.isConnected && p.status === 'done' && !p.targetEl?.isConnected) {
        this.repairParagraphTarget(p);
      }
    }
  }

  /**
   * Re-validate privacy/eligibility AND re-extract text for already-tracked elements
   * whose internal DOM changed (e.g. X "Show more" or switching a comment into contenteditable).
   */
  private recheckDirtyParagraphs(): void {
    if (this.dirtySourceElements.size === 0) return;
    const dirtyList = Array.from(this.dirtySourceElements);
    this.dirtySourceElements.clear();

    const minLength = this.activeRule?.minLength ?? 3;

    for (const el of dirtyList) {
      if (!el.isConnected) continue;
      const tracked = this.paragraphsByElement.get(el);
      if (!tracked) continue;

      // R1: Re-check root & ancestor privacy (contenteditable / translate=no / site-hidden)
      if (!this.isInScope(el)) {
        this.revokeTrackedParagraph(tracked);
        continue;
      }

      const nextText = extractCleanText(el, this.excludeSelectors);
      if (nextText === tracked.text) {
        if (tracked.status === 'done' && !tracked.targetEl?.isConnected) {
          this.repairParagraphTarget(tracked);
        }
        continue;
      }

      tracked.text = nextText;
      tracked.lastTranslation = undefined;
      tracked.version++;

      const sourceLang = getEffectiveSourceLang(el);
      if (!shouldTranslateText(nextText, this.settings.targetLang, minLength, sourceLang)) {
        this.revokeTrackedParagraph(tracked);
        continue;
      }

      if (tracked.targetEl?.isConnected) {
        setTranslationUpdating(tracked.targetEl);
      }

      if (tracked.status === 'observed') {
        continue;
      }

      if (!this.flushQueue.includes(tracked)) {
        this.enqueueParagraph(tracked);
      }
    }
  }

  private isInScope(el: HTMLElement): boolean {
    return isSourceElementEligible(el, this.excludeSelectors) &&
      (!this.activeRule || matchesAnySelector(el, this.scopeSelectors));
  }

  private scanRoot(root: Document | HTMLElement | ShadowRoot): void {
    const { candidates, shadowRoots, matchedElements } = collectCandidatesWithScopes(
      root,
      this.settings.targetLang,
      this.activeRule,
      this.settleTimer === null
    );
    if (root === document) this.matchedElements.clear();
    for (const el of matchedElements) this.matchedElements.add(el);
    if (shadowRoots.length > 0) {
      this.observeShadowRoots(shadowRoots);
    }
    for (const candidate of candidates) {
      this.registerCandidate(candidate);
    }
  }

  private registerCandidate(candidate: TranslationCandidate): void {
    const { element, text, insertMode, inline } = candidate;
    if (this.paragraphsByElement.has(element) || element.closest(`[${ATTR_ID}]`) ||
        element.querySelector(`[${ATTR_ID}]`)) {
      return;
    }

    const id = `gs-${++this.seq}`;
    const tracked: TrackedParagraph = {
      id,
      element,
      text,
      version: 1,
      insertMode,
      inline,
      recovery: candidate.recovery,
      status: 'observed',
    };

    this.paragraphsById.set(id, tracked);
    this.paragraphsByElement.set(element, tracked);

    if (this.intersectionObserver) {
      this.intersectionObserver.observe(element);
    } else {
      this.enqueueParagraph(tracked);
    }
  }

  private enqueueParagraph(paragraph: TrackedParagraph): void {
    if (!paragraph.element.isConnected) return;

    if (!paragraph.targetEl || !paragraph.targetEl.isConnected) {
      this.createTargetPlaceholder(paragraph);
    }

    paragraph.status = 'queued';
    this.flushQueue.push(paragraph);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      void this.flushBatch();
    }, 85);
  }

  private async flushBatch(): Promise<void> {
    if (!this.active || this.flushQueue.length === 0) return;
    const generation = this.sessionGen;
    this.checkRoute();
    if (generation !== this.sessionGen) return;

    const maxDispatch = Math.max(this.settings.batchMaxItems * 2, 16);
    const batch = this.flushQueue
      .splice(0, maxDispatch)
      .filter((p) => {
        if (!p.element.isConnected || this.paragraphsById.get(p.id) !== p) return false;
        if (!this.isInScope(p.element)) {
          this.revokeTrackedParagraph(p);
          return false;
        }
        // Privacy or text can change between IntersectionObserver and the batch timer.
        const text = extractCleanText(p.element, this.excludeSelectors);
        if (text !== p.text) {
          if (!shouldTranslateText(text, this.settings.targetLang, this.activeRule?.minLength ?? 3, getEffectiveSourceLang(p.element))) {
            this.revokeTrackedParagraph(p);
            return false;
          }
          p.text = text;
          p.lastTranslation = undefined;
          p.version++;
        }
        return true;
      });

    if (this.flushQueue.length > 0) {
      this.scheduleFlush();
    }
    if (batch.length === 0) return;

    const sentGen = this.sessionGen;
    const sentConfigVersion = this.settings.configVersion;
    const sentVersions = new Map<string, number>();
    for (const p of batch) {
      p.status = 'translating';
      sentVersions.set(p.id, p.version);
    }

    try {
      const response = (await chrome.runtime.sendMessage({
        type: 'TRANSLATE_ITEMS',
        items: batch.map((p) => ({ id: p.id, text: p.text })),
      } satisfies RuntimeMessage)) as TranslateItemsResponse | undefined;

      // Drop stale responses if session restarted, stopped, or config changed while in flight
      if (
        !this.active ||
        this.sessionGen !== sentGen ||
        this.settings.configVersion !== sentConfigVersion
      ) {
        return;
      }

      if (!response || !response.ok || !response.results) {
        const errText = response?.error ?? '后台翻译服务无响应';
        for (const p of batch) {
          if (this.paragraphsById.get(p.id) !== p || p.version !== sentVersions.get(p.id)) {
            continue;
          }
          if (!p.element.isConnected) continue;
          const targetEl = p.targetEl?.isConnected
            ? p.targetEl
            : this.createTargetPlaceholder(p);
          p.status = 'error';
          setTranslationError(targetEl, errText, p.element);
        }
        return;
      }

      const resultMap = new Map(response.results.map((r) => [r.id, r]));
      for (const p of batch) {
        if (this.paragraphsById.get(p.id) !== p || p.version !== sentVersions.get(p.id)) {
          continue;
        }
        if (!p.element.isConnected) continue;

        // Re-verify privacy before applying result in case element became editable while in flight
        if (!this.isInScope(p.element)) {
          this.revokeTrackedParagraph(p);
          continue;
        }

        // R13: If framework removed the loading placeholder while in flight, recreate it cleanly
        const targetEl = p.targetEl?.isConnected
          ? p.targetEl
          : this.createTargetPlaceholder(p);

        const res = resultMap.get(p.id);
        if (res?.translation) {
          p.status = 'done';
          p.lastTranslation = res.translation;
          setTranslationDone(targetEl, res.translation, p.element);
        } else {
          p.status = 'error';
          setTranslationError(targetEl, res?.error ?? '未返回译文', p.element);
        }
      }
    } catch (err) {
      if (
        !this.active ||
        this.sessionGen !== sentGen ||
        this.settings.configVersion !== sentConfigVersion
      ) {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      for (const p of batch) {
        if (this.paragraphsById.get(p.id) !== p || p.version !== sentVersions.get(p.id)) {
          continue;
        }
        if (!p.element.isConnected) continue;
        const targetEl = p.targetEl?.isConnected
          ? p.targetEl
          : this.createTargetPlaceholder(p);
        p.status = 'error';
        setTranslationError(targetEl, msg, p.element);
      }
    }
  }
}
