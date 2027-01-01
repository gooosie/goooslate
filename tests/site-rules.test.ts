import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_SITE_RULES, matchSiteRule } from '@shared/siteRules';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { toPublicSettings } from '@shared/storage';
import { collectCandidatesWithScopes } from '../src/content/domWalker';
import { PageTranslator } from '../src/content/scheduler';

function scan(url: string, html: string, custom = '', settled = true) {
  const { hostname, pathname } = new URL('https://' + url);
  const rule = matchSiteRule(hostname, custom, pathname);
  document.body.innerHTML = html;
  const result = collectCandidatesWithScopes(document, 'zh-CN', rule, settled);
  const texts = result.candidates.map(c => c.text);
  expect(texts.join(' ')).not.toContain('PRIVATE');
  return { ...result, rule, texts };
}

beforeEach(() => {
  document.documentElement.lang = 'en';
  document.documentElement.removeAttribute('data-goooslate-mode');
  document.body.innerHTML = '';
});

const examples: [string, string, string, string[]][] = [
  ['X / Twitter', 'x.com/home', `
    <article><span data-testid="User-Name">PRIVATE</span><div data-testid="tweetText">Public tweet</div></article>
    <div contenteditable="true"><div data-testid="tweetText">PRIVATE</div></div>`, ['Public tweet']],
  ['GitHub', 'github.com/org/project/issues/2', `
    <h1><bdi data-testid="issue-title">Broken example</bdi></h1>
    <div data-testid="issue-body"><div>PRIVATE</div><div class="markdown-body"><p>Steps to reproduce</p>
      <pre>PRIVATE</pre></div></div>`, ['Steps to reproduce', 'Broken example']],
  ['Reddit', 'www.reddit.com/r/example', `
    <shreddit-post><a slot="title">Post title</a><div slot="text-body"><p>Post body</p></div></shreddit-post>
    <shreddit-comment><div slot="comment"><div class="md"><p>Comment text</p></div></div></shreddit-comment>
    <nav><a class="title">PRIVATE</a></nav>`, ['Post title', 'Post body', 'Comment text']],
  ['Hacker News', 'news.ycombinator.com/item?id=1', `
    <span class="titleline"><a>Story headline</a></span>
    <div class="commtext">First sentence<p>Second sentence</p><pre>PRIVATE</pre><span class="reply">PRIVATE</span></div>
    <div class="toptext">Question here<p>More context</p></div>`,
    ['Story headline', 'First sentence\nSecond sentence', 'Question here\nMore context']],
  ['YouTube', 'www.youtube.com/watch?v=demo', `
    <ytd-watch-metadata><h1><yt-formatted-string>Video title</yt-formatted-string></h1></ytd-watch-metadata>
    <div id="content-text">Public comment</div>
    <div id="movie_player"><div id="content-text">PRIVATE</div></div>
    <ytd-transcript-renderer><yt-lockup-view-model><h3>PRIVATE</h3></yt-lockup-view-model></ytd-transcript-renderer>
    <div id="description-inline-expander"><yt-formatted-string hidden>PRIVATE</yt-formatted-string>
      <yt-attributed-string>Video description</yt-attributed-string></div>
    <yt-lockup-view-model><h3>More videos</h3></yt-lockup-view-model>`,
    ['Video title', 'Public comment', 'Video description', 'More videos']],
  ['Stack Overflow', 'stackoverflow.com/questions/123', `
    <div id="question-header"><h1><a>Question title</a></h1></div>
    <div class="s-prose"><p>Answer text</p><pre>PRIVATE</pre></div>
    <span class="comment-copy">More information</span>`, ['Question title', 'Answer text', 'More information']],
  ['Wikipedia', 'en.wikipedia.org/wiki/Book', `
    <h1 id="firstHeading">Article title</h1><div id="mw-content-text"><div class="mw-parser-output">
    <p>First definition<sup class="reference">PRIVATE</sup></p><div class="infobox"><p>PRIVATE</p></div></div></div>`,
    ['Article title', 'First definition']],
  ['arXiv', 'arxiv.org/search/?query=physics', `
    <li class="arxiv-result"><p class="list-title">PRIVATE</p><p class="title is-5">Paper title</p>
    <p class="abstract"><span class="abstract-short">Brief summary</span><span hidden class="abstract-full">PRIVATE</span></p>
    <p class="authors">PRIVATE</p></li>`, ['Paper title', 'Brief summary']],
  ['Gmail', 'mail.google.com/mail/u/0/', `
    <h2 class="hP">Email subject</h2><div class="a3s aiL"><p>Message text<span class="gmail_signature">PRIVATE</span></p></div>
    <div class="a3s" contenteditable="true">PRIVATE</div>`, ['Email subject', 'Message text']],
  ['Google Search', 'www.google.com/search?q=books', `
    <div id="search"><h3>Result title</h3><div class="VwiC3b">Result summary<cite>PRIVATE</cite></div></div>
    <h3>PRIVATE</h3>`, ['Result title', 'Result summary']],
  ['Discord', 'discord.com/channels/@me', `
    <div id="message-content-123">Chat message</div>
    <div contenteditable="true"><div id="message-content-345">PRIVATE</div></div>`, ['Chat message']],
  ['Telegram Web', 'web.telegram.org/k/', `
    <div class="message"><div class="text-content"><span class="translatable-message">Web K message<span class="time">PRIVATE</span></span></div></div>
    <div class="reply"><span class="translatable-message">PRIVATE</span></div>`, ['Web K message']],
  ['Bluesky', 'bsky.app/profile/example', `
    <div data-testid="postText">Post text</div><div data-testid="profileHeaderDescription">Profile summary</div>
    <div role="button"><span data-testid="postText">PRIVATE</span></div>`, ['Post text', 'Profile summary']],
];

describe('built-in site layouts', () => {
  it('keeps a content extraction fixture for every built-in', () => {
    expect(examples.map(([name]) => name).sort()).toEqual(BUILTIN_SITE_RULES.map(rule => rule.name).sort());
  });

  it.each(examples)('%s extracts actual prose exactly once', (name, url, html, expected) => {
    const { rule, texts } = scan(url, html);
    expect(rule?.name).toBe(name);
    expect(texts).toEqual(expected);
  });

  it('extracts new X posts, quotes and profile bios without test IDs or surrounding controls', () => {
    const { candidates, texts } = scan('x.com/example', `
      <main>
        <div class="flex [--profile-avatar-size:clamp(48px,25cqw,136px)]">
          <div dir="auto" class="text-body whitespace-pre-wrap">A short bio</div>
        </div>
        <div dir="auto" class="whitespace-pre-wrap" lang="en">PRIVATE</div>
        <div role="article"><article role="none">
          <div dir="auto" lang="en">PRIVATE author</div>
          <div dir="auto" class="text-body whitespace-pre-wrap letterforms-chirp" lang="en">
            <span id="_r_1_-text"><span>Read </span><a href="/post">this story</a></span>
            <button lang="en">Show more</button>
          </div>
          <div data-slot="embedded-tweet-frame" role="link"><article>
            <div dir="auto" class="line-clamp-5 whitespace-pre-wrap letterforms-chirp" lang="en"><span>Quoted post</span></div>
          </article></div>
        </article></div>
      </main>`);
    expect(texts.sort()).toEqual(['A short bio', 'Quoted post', 'Read this story']);
    expect(candidates.every(c => c.insertMode === 'after')).toBe(true);
  });

  it('keeps X detail posts distinct from drafts, hidden text and already Chinese replies', () => {
    const block = (text: string) => `<div class="text-lead whitespace-pre-wrap" dir="auto" lang="en"><span>${text}</span></div>`;
    const { texts } = scan('x.com/example/status/123', `
      <article>${block('Full post')}</article>
      <article><div data-testid="tweetText">${block('One copy only')}</div></article>
      <article>
        <div>Translated from Japanese <button>Show original</button></div>
        <div class="whitespace-pre-wrap letterforms-chirp" dir="auto"><span>Reply without lang</span></div>
        <div class="whitespace-pre-wrap" dir="auto">PRIVATE</div>
      </article>
      <article>${block('这条回复本来就是中文。')}</article>
      <article hidden>${block('PRIVATE')}</article>
      <article contenteditable="true">${block('PRIVATE')}</article>
      <article role="textbox">${block('PRIVATE')}</article>`);
    expect(texts.sort()).toEqual(['Full post', 'One copy only', 'Reply without lang']);
  });

  it('supports Telegram A and ignores quoted previews, times and reactions', () => {
    const { candidates, texts } = scan('web.telegram.org/a/', `
      <div class="Message message-list-item"><div class="Reply"><div class="text-content">PRIVATE</div></div>
        <div class="text-content">Web A message<span class="MessageMeta">PRIVATE</span><div class="Reactions">PRIVATE</div></div>
      </div><div role="textbox"><div class="Message"><div class="text-content">PRIVATE</div></div></div>`);
    expect(texts).toEqual(['Web A message']);
    expect(candidates[0].insertMode).toBe('after');
  });

  it('fills missing issue titles on a partially recognized list without duplicate nodes', () => {
    const { texts, candidates } = scan('github.com/org/repo/issues', `
      <main><h3><a data-testid="issue-listitem-title-link" href="/org/repo/issues/1">Modern title</a></h3>
      <h3><a href="/org/repo/issues/2">Alternate title</a></h3>
      <h3><a href="/org/repo/pulls">PRIVATE</a></h3></main>`);
    expect(texts).toEqual(['Modern title', 'Alternate title']);
    expect(candidates.map(c => c.recovery)).toEqual([undefined, 'backup']);
  });

  it('keeps the GitHub docs title and introduction outside the Markdown body', () => {
    const { texts } = scan('docs.github.com/en/help', `
      <main><h1>Docs heading</h1><div id="article-intro"><p>Intro paragraph</p></div>
      <div id="article-contents"><div class="markdown-body"><p>Body paragraph</p></div></div></main>`);
    expect(texts).toEqual(['Docs heading', 'Intro paragraph', 'Body paragraph']);
  });

  it('recognizes alternate Stack Exchange list cards', () => {
    expect(scan('askubuntu.com/questions', `
      <div class="s-post-summary--content-title"><a>My question</a></div>
      <p class="s-post-summary--content-excerpt">What I tried</p>`).texts).toEqual(['My question', 'What I tried']);
  });
});

describe('recovery boundaries', () => {
  const article = `<main><article><h1>Title only</h1><p>Recovered body</p>
    <form><p>PRIVATE</p></form><nav><p>PRIVATE</p></nav><aside><p>PRIVATE</p></aside>
    <div translate="no"><p>PRIVATE</p></div><p contenteditable="true">PRIVATE</p>
    <p hidden>PRIVATE</p><div aria-busy="true"><p>PRIVATE</p></div>
    <p>已经是中文的段落。</p></article><p>PRIVATE</p></main>`;

  it('waits for layout then recovers uncovered public prose even when a title matched', () => {
    const url = 'developers.google.com/search/docs/guide';
    expect(scan(url, article, '', false).texts).toEqual(['Title only']);
    const { candidates, texts } = scan(url, article);
    expect(texts).toEqual(['Title only', 'Recovered body']);
    expect(candidates[1].recovery).toBe('fallback');
  });

  it('recovers a changed public paper layout without falling back to the document body', () => {
    const result = scan('arxiv.org/html/example', article);
    expect(result.texts).toEqual(['Title only', 'Recovered body']);
    expect(result.candidates.every(c => c.recovery === 'fallback')).toBe(true);
    expect(scan('arxiv.org/user/', article).texts).toEqual([]);
  });

  it('uses the help site article boundary only on actual answers', () => {
    expect(scan('support.google.com/chrome/answer/123', article).texts).toEqual(['Title only', 'Recovered body']);
    expect(scan('support.google.com/chrome/thread/123', article).texts).toEqual([]);
  });

  it('keeps a developer document title with nested controls separate from the body', () => {
    const result = scan('developers.google.com/search/docs/guide', `
      <main><article><div class="devsite-article-body">
        <h1>Getting started<div><button>PRIVATE</button></div></h1>
        <p>Read this article</p>
      </div></article></main>`);
    expect(result.texts).toEqual(['Getting started', 'Read this article']);
  });

  it.each(['accounts.google.com', 'docs.google.com', 'drive.google.com', 'chat.google.com',
    'www.google.com/maps', 'www.google.com/account', 'calendar.google.com', 'www.google.co.uk/other'])(
    'does not treat %s as search or generic reading', url => {
      const { rule, texts } = scan(url, article + '<div id="search"><h3>PRIVATE</h3></div>');
      expect(rule?.restricted).toBe(true);
      expect(texts).toEqual([]);
    });

  it.each(['mail.google.com', 'discord.com', 'web.telegram.org/k/', 'web.telegram.org/a/', 'x.com/messages',
    'bsky.app/messages', 'github.com/user/private/issues', 'www.youtube.com/watch'])(
    'never widens a missing rule on %s', url => {
      expect(scan(url, article).texts).toEqual([]);
    });

  it('does not grant custom JSON built-in recovery behavior even under a built-in name', () => {
    const custom = JSON.stringify([{ name: 'arXiv', matches: ['arxiv.org'], selectors: ['.only-this'],
      fallbackSelectors: ['article p'], backupSelectors: ['h1'] }]);
    const { texts, rule } = scan('arxiv.org/html/example', article, custom);
    expect(texts).toEqual([]);
    expect(rule?.fallbackSelectors).toBeUndefined();
  });
});

describe('rule diagnostics and dispatch boundaries', () => {
  let translator: PageTranslator;
  const send = vi.fn();
  let intersect: (el: Element) => void;
  beforeEach(() => {
    vi.useFakeTimers();
    send.mockReset().mockResolvedValue({ ok: false, error: 'Provider unavailable' });
    vi.stubGlobal('chrome', { runtime: { sendMessage: send } });
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = el => callback([{ target: el, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    translator = new PageTranslator(toPublicSettings({
      ...DEFAULT_SETTINGS,
      customSiteRulesJson: JSON.stringify([{ name: 'Selected', matches: ['*'], selectors: ['.selected'] }]),
    }));
  });

  afterEach(() => {
    translator.stop(true);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('distinguishes missing, filtered and offscreen content from a provider error', async () => {
    document.body.innerHTML = '<article><p>PRIVATE elsewhere</p></article>';
    translator.start();
    expect(translator.getState().coverage?.status).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2000);
    expect(translator.getState().coverage?.status).toBe('unmatched');
    document.body.insertAdjacentHTML('beforeend', '<p class="selected">这是中文内容。</p>');
    expect(translator.rescan().coverage?.status).toBe('filtered');
    const p = document.querySelector('.selected')!;
    p.textContent = 'Foreign paragraph outside the viewport.';
    expect(translator.rescan().coverage).toMatchObject({ status: 'normal', observed: 1, recovered: 0 });
    expect(send).not.toHaveBeenCalled();
    intersect(p);
    await vi.advanceTimersByTimeAsync(150);
    expect(translator.getState().coverage).toMatchObject({ status: 'normal', failed: 1, recovered: 0 });
    translator.rescan();
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls)).not.toContain('PRIVATE');
  });

  it('rechecks source membership and privacy before queued text can leave the tab', async () => {
    document.body.innerHTML = '<p class="selected">PRIVATE moved</p><p class="selected">PRIVATE draft</p>';
    translator.start();
    const [moved, draft] = Array.from(document.querySelectorAll('p'));
    intersect(moved);
    intersect(draft);
    moved.className = 'unselected';
    draft.setAttribute('contenteditable', 'true');
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).not.toHaveBeenCalled();
    expect(document.querySelector('goooslate-translation')).toBeNull();
  });
});
