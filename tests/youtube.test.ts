import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBatchJsonResponse, stripReasoningTags } from '../src/background/providers';
import { cueIndex, parseCaptions } from '../src/content/youtube/cues';
import { YouTubeSubtitles } from '../src/content/youtube/subtitles';
import { SubtitleTimeline } from '../src/content/youtube/timeline';
import { detectSubtitleTopic } from '../src/content/youtube/terminology';
import { captionUrl, watchId, watchTrack } from '../src/content/youtube/tracks';
import { findExpandedTranscriptPanel, loadTranscript, readTranscript } from '../src/content/youtube/transcript';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { toPublicSettings } from '../src/shared/storage';
import type { TranslateItemInput, TranslateItemsResponse } from '../src/shared/types';

describe('YouTube captions', () => {
  const page = new URL('https://www.youtube.com/watch?v=video-1&t=33');
  it('accepts only same-origin watch resources for this video', () => {
    const url = captionUrl('/api/timedtext?v=video-1&lang=en&kind=asr&tlang=fr&fmt=srv3', page);
    expect(url?.search).toEqual('?v=video-1&lang=en&kind=asr&fmt=json3');
    for (const raw of [
      'https://other.example/api/timedtext?v=video-1&lang=en',
      '/redirect?next=/api/timedtext?v=video-1&lang=en',
      '/api/timedtext?v=other&lang=en',
      '/api/timedtext?v=video-1',
    ]) expect(captionUrl(raw, page)).toBeNull();
    expect(watchId(new URL('https://www.youtube.com.example/watch?v=video-1'))).toBeNull();
    expect(watchId(new URL('https://www.youtube.com/shorts/video-1'))).toBeNull();
  });

  it('preserves manual cue boundaries and joins word fragments within a cue', () => {
    const cues = parseCaptions({ events: [
      { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'I' }, { utf8: "'m here." }] },
      { tStartMs: 2000, dDurationMs: 2400, segs: [{ utf8: 'Second\nline' }] },
      { tStartMs: 7000, segs: [{ utf8: 'After a gap.' }] },
    ] }, false);
    expect(cues.map(c => c.text)).toEqual(["I'm here.", 'Second line', 'After a gap.']);
    expect(cueIndex(cues, 1999)).toBe(0);
    expect(cueIndex(cues, 2000)).toBe(1);
    expect(cueIndex(cues, 5000)).toBe(2);
    expect(cueIndex(cues, 10000)).toBe(3);
  });

  it('handles rolling ASR overlap, scroll events, punctuation and silence', () => {
    const cues = parseCaptions({ events: [
      { tStartMs: 0, dDurationMs: 100000 },
      { tStartMs: 300, dDurationMs: 4200, segs: [{ utf8: 'Can' }, { utf8: ' you' }] },
      { tStartMs: 1800, segs: [{ utf8: '\n' }] },
      { tStartMs: 1900, dDurationMs: 4000, segs: [{ utf8: 'hear me?' }] },
      { tStartMs: 3200, dDurationMs: 1800, segs: [{ utf8: 'Yes.' }] },
      { tStartMs: 8200, dDurationMs: 1400, segs: [{ utf8: '你好' }] },
      { tStartMs: 9600, dDurationMs: 1300, segs: [{ utf8: '世界' }] },
    ] }, true);
    expect(cues).toEqual([
      { start: 300, end: 3200, text: 'Can you hear me?' },
      { start: 3200, end: 5000, text: 'Yes.' },
      { start: 8200, end: 10900, text: '你好世界' },
    ]);
    expect(parseCaptions({}, false)).toEqual([]);
  });

  it('splits mid-event ASR sentence boundaries using offsets without dropping rolling events', () => {
    const cues = parseCaptions({ events: [
      {
        tStartMs: 10000,
        dDurationMs: 4500,
        segs: [
          { utf8: "That's" },
          { utf8: ' why', tOffsetMs: 300 },
          { utf8: ' it works.', tOffsetMs: 700 },
          { utf8: ' Now', tOffsetMs: 1300 },
          { utf8: " let's", tOffsetMs: 1600 },
        ],
      },
      {
        tStartMs: 12000,
        dDurationMs: 2800,
        segs: [{ utf8: 'look at Dr. Smith and 3.14.' }],
      },
    ] }, true);
    expect(cues).toEqual([
      { start: 10000, end: 11300, text: "That's why it works." },
      { start: 11300, end: 14800, text: "Now let's look at Dr. Smith and 3.14." },
    ]);
  });

  it('breaks long ASR runs at clause punctuation and respects CJK visual width', () => {
    const cues = parseCaptions({ events: [
      { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: 'When we looked at the system metrics,' }] },
      { tStartMs: 2000, dDurationMs: 2000, segs: [{ utf8: 'everything became clear.' }] },
      { tStartMs: 10000, dDurationMs: 2000, segs: [{ utf8: '这是一段比较长的中文自动字幕测试内容用来检查宽度限制' }] },
      { tStartMs: 12000, dDurationMs: 2000, segs: [{ utf8: '后面还有一段继续说明细节避免挤成四行' }] },
    ] }, true);
    expect(cues.map(c => c.text)).toEqual([
      'When we looked at the system metrics,',
      'everything became clear.',
      '这是一段比较长的中文自动字幕测试内容用来检查宽度限制',
      '后面还有一段继续说明细节避免挤成四行',
    ]);
  });

  it('moves the beginning of a new clause off the rolling line at the actual word timestamp', () => {
    const events = [
      { tStartMs: 0, dDurationMs: 6000, segs: [
        { utf8: 'I add some detail to make the painting more believable' },
        { utf8: ' and', tOffsetMs: 2850 }, { utf8: ' here', tOffsetMs: 3010 },
        { utf8: ' I', tOffsetMs: 3300 },
      ] },
      { tStartMs: 3500, dDurationMs: 1650, segs: [{ utf8: 'clone the lighting on the other side' }] },
    ];
    expect(parseCaptions({ events }, true)).toEqual([
      { start: 0, end: 2850, text: 'I add some detail to make the painting more believable' },
      { start: 2850, end: 5150, text: 'and here I clone the lighting on the other side' },
    ]);
    expect(parseCaptions({ events }, false)[0].text).toMatch(/and here I$/);
  });

  it('rebalances unpunctuated lines without leaving a determiner or conjunction behind', () => {
    const cues = parseCaptions({ events: [
      { tStartMs: 0, dDurationMs: 3600, segs: [{ utf8: 'we keep the highlights near the edge of the' }] },
      { tStartMs: 2300, dDurationMs: 2100, segs: [{ utf8: 'ship but we soften the shadows in the background' }] },
    ] }, true);
    expect(cues.map(c => c.text)).toEqual([
      'we keep the highlights near the edge of the ship',
      'but we soften the shadows in the background',
    ]);
    expect(cues[0].end).toBe(cues[1].start);
    expect(cues[1].start).toBeGreaterThan(2300);
  });

  it('keeps a long word pause even if both phrases fit on one line', () => {
    expect(parseCaptions({ events: [
      { tStartMs: 300, dDurationMs: 4500, segs: [
        { utf8: 'We can leave this' }, { utf8: ' here', tOffsetMs: 700 },
        { utf8: ' now', tOffsetMs: 2400 }, { utf8: ' try that', tOffsetMs: 2800 },
      ] },
    ] }, true)).toEqual([
      { start: 300, end: 2700, text: 'We can leave this here' },
      { start: 2700, end: 4800, text: 'now try that' },
    ]);
  });

  it('keeps a connector with its clause when its word offset includes hesitation', () => {
    const cues = parseCaptions({ events: [
      { tStartMs: 0, dDurationMs: 7200, segs: [
        { utf8: 'and this is just a repeat anyway' },
        { utf8: ' so', tOffsetMs: 2300 },
        { utf8: " it's", tOffsetMs: 2480 },
        { utf8: ' unless', tOffsetMs: 2740 },
        { utf8: ' we have enough time to refine it', tOffsetMs: 4100 },
      ] },
    ] }, true);
    expect(cues[1].text).toContain('unless we have enough time');
    expect(cues[1].start).toBe(2300);
    expect(cues[0].text).toBe('and this is just a repeat anyway');
  });

  it('breaks a long rolling monologue before a new thought and keeps paired words together', () => {
    const events = [
      'okay we need the shapes we need the colors we need the things that make up',
      'this scene to make it feel believable and here I move the details over',
      'there okay and here I add some more texture layers to the image',
      'this part is just a repeat anyway so unless',
      'we have time we can leave it but in a rush this is good enough',
    ].map((line, i) => ({ tStartMs: i * 3600, dDurationMs: 3600, segs: [{ utf8: line }] }));
    const cues = parseCaptions({ events }, true);
    expect(cues.some(cue => cue.text.startsWith('and here I move'))).toBe(true);
    expect(cues.some(cue => cue.text.includes('over there'))).toBe(true);
    expect(cues.some(cue => /\b(?:unless|over|some|and|the|make up)$/.test(cue.text))).toBe(false);
    expect(cues.map(c => c.text).join(' ')).toBe(events.map(e => e.segs[0].utf8).join(' '));
  });

  it('bounds long single events, interpolates missing offsets and preserves words and punctuation', () => {
    const text = 'we now have to add some texture to the mountain and the foreground but we can leave the sky alone because there is enough contrast already';
    for (const value of [text, '我们把前景和背景分开处理，然后再添加一点细节，让远处的天空看起来更自然也更有层次感。']) {
      const cues = parseCaptions({ events: [
        { tStartMs: 50, dDurationMs: 9900, segs: [{ utf8: value }] },
      ] }, true);
      expect(cues.length).toBeGreaterThan(1);
      expect(cues.map(c => c.text).join(value === text ? ' ' : '')).toBe(value);
      expect(cues[0].start).toBe(50);
      expect(cues.at(-1)?.end).toBe(9950);
      cues.forEach((cue, i) => {
        expect(cue.end - cue.start).toBeGreaterThan(0);
        expect(cue.end - cue.start).toBeLessThanOrEqual(5200);
        expect(cue.text.length).toBeLessThanOrEqual(value === text ? 72 : 36);
        if (i) expect(cue.start).toBe(cues[i - 1].end);
      });
    }
  });
});

describe('subtitle terminology', () => {
  const detect = (text: string, language = 'en-US') =>
    detectSubtitleTopic({ language, cues: [{ start: 0, end: 4000, text }] });

  it('uses several distinct cues to distinguish different meanings of render and value', () => {
    expect(detect('Sketch the composition. Paint the shadows, adjust the values and render it tight.')).toBe('painting');
    expect(detect('In JavaScript the React component will render the return value of this function.')).toBe('programming');
    expect(detect('Render the mesh in Blender. Select the vertices, apply materials and textures.')).toBe('3d');
  });

  it('omits hints for weak, mixed and non-English evidence', () => {
    expect(detect('The value of painting. '.repeat(10))).toBeUndefined();
    expect(detect('The value of color, lighting and composition')).toBeUndefined();
    expect(detect('Painting color values with shadows. Python code uses variables and functions.')).toBeUndefined();
    expect(detect('Painting color values with shadows.', 'fr')).toBeUndefined();
  });
});

describe('subtitle pretranslation', () => {
  const settings = toPublicSettings(DEFAULT_SETTINGS);
  const track = {
    automatic: true,
    language: 'en',
    cues: Array.from({ length: 100 }, (_, n) => ({
      start: n * 3000, end: n * 3000 + 2500, text: 'Caption ' + n,
    })),
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('carries only adjacent active ASR text across batches, without crossing silence or a seek', async () => {
    const sent: TranslateItemInput[] = [];
    const sendMessage = async ({ items }: { items: TranslateItemInput[] }) => {
      sent.push(...items);
      return { ok: true, results: items.map(i => ({ id: i.id, translation: '译文' })) };
    };
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const cues = [0, 2, 4, 12, 44, 46, 48].map((s, i) => ({
      start: s * 1000, end: s * 1000 + 2000, text: 'Caption ' + i,
    }));
    const timeline = new SubtitleTimeline({ ...track, cues }, settings, vi.fn());
    timeline.at(0, true);
    await vi.waitFor(() => expect(timeline.status).toBe('ready'));
    expect(sent[1]).toMatchObject({ context: { before: 'Caption 0', after: 'Caption 2' } });
    expect(sent[2]).toMatchObject({ context: { before: 'Caption 1' } });
    expect(JSON.stringify(sent[2])).not.toContain('Caption 3');
    expect(JSON.stringify(sent)).not.toContain('Caption 5');
    timeline.at(46000, true);
    await vi.waitFor(() => expect(timeline.status).toBe('ready'));
    expect(sent[5]).toMatchObject({ context: { after: 'Caption 6' } });
    expect(JSON.stringify(sent[5])).not.toContain('Caption 4');
    timeline.stop();
    sent.length = 0;
    const manual = new SubtitleTimeline({ ...track, automatic: false, cues }, settings, vi.fn());
    manual.at(0, true);
    await vi.waitFor(() => expect(manual.status).toBe('ready'));
    expect(sent[1]).toEqual({ id: '1', text: 'Caption 1' });
    manual.stop();
  });

  it.each(['seek', 'suspend', 'late failure'])('does not retry stale cues after %s', async action => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const sendMessage = async ({ items }: { items?: TranslateItemInput[] }) => {
      if (!items) return { ok: true };
      sent.push(...items.map(item => item.id));
      if (sent.length === 1) {
        if (action === 'late failure') await new Promise(resolve => setTimeout(resolve, 200));
        return { ok: false, error: 'Temporary timeout' };
      }
      return { ok: true, results: items.map(item => ({ id: item.id, translation: '译' })) };
    };
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const timeline = new SubtitleTimeline({ ...track, cues: [track.cues[0], track.cues[70]] }, settings, vi.fn());
    timeline.at(0, true);
    await vi.advanceTimersByTimeAsync(50);
    if (action === 'suspend') timeline.suspend();
    else timeline.at(210000, true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent).toEqual(action === 'suspend' ? ['0'] : ['0', '1']);
    expect(timeline.status).toBe('ready');
    timeline.at(0, true);
    await vi.advanceTimersByTimeAsync(1);
    expect(timeline.at(0, true)?.translation).toBe('译');
    timeline.stop();
  });

  it('waits for the full server cooldown before retrying a failed cue', async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ ok: true, results: [{ id: '0', error: '请求触发限流，请约 120 秒后重试 (429)' }] })
      .mockResolvedValue({ ok: true, results: [{ id: '0', translation: '成功' }] });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const timeline = new SubtitleTimeline({ ...track, cues: track.cues.slice(0, 1) }, settings, vi.fn());
    timeline.at(0, true);
    await vi.advanceTimersByTimeAsync(119999);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(timeline.at(0, true)?.translation).toBe('成功');
    expect(sendMessage).toHaveBeenCalledTimes(2);
    timeline.stop();
  });

  it('preserves the service cooldown across a seek without resending the old cue', async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: 'Busy (429)', retryAfterMs: 120000 })
      .mockResolvedValue({ ok: true, results: [{ id: '1', translation: '新位置' }] });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const timeline = new SubtitleTimeline({ ...track, cues: [track.cues[0], track.cues[70]] }, settings, vi.fn());
    timeline.at(0, true);
    await vi.advanceTimersByTimeAsync(100);
    timeline.at(210000, false);
    timeline.at(210000, true);
    await vi.advanceTimersByTimeAsync(119000);
    expect(sendMessage).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sendMessage.mock.calls[1][0].items).toEqual([{ id: '1', text: 'Caption 70' }]);
    expect(timeline.at(210000, true)?.translation).toBe('新位置');
    timeline.stop();
  });

  it('only sends the current window, refills in groups and reuses results on rewind', async () => {
    const sent: string[] = [];
    const sendMessage = vi.fn(async ({ items }: { items: TranslateItemInput[] }) => {
      sent.push(...items.map(item => item.id));
      return { ok: true, results: items.map(item => ({ id: item.id, translation: '译' + item.id })) };
    });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const timeline = new SubtitleTimeline(track, settings, vi.fn());
    expect(timeline.at(0, true)?.original).toBe('Caption 0');
    await vi.waitFor(() => expect(timeline.status).toBe('ready'));
    expect(sent).toEqual(Array.from({ length: 15 }, (_, n) => String(n)));
    expect(timeline.at(2800, true)).toBeNull();
    expect(timeline.at(10000, true)?.translation).toBe('译3');
    expect(sent).toHaveLength(15);
    timeline.at(12000, true);
    await vi.waitFor(() => expect(timeline.status).toBe('ready'));
    expect(sent.slice(15)).toEqual(['15', '16', '17', '18']);
    expect(timeline.at(0, true)?.translation).toBe('译0');
    expect(sent).toHaveLength(19);
    timeline.at(175000, false);
    expect(sent).toHaveLength(19);
    timeline.at(210000, true);
    expect(sent[19]).toBe('70');
    timeline.stop();
  });

  function slowTranslations() {
    const requests: { id: string; cues: string[]; finish: (response: TranslateItemsResponse) => void }[] = [];
    const canceled: string[] = [];
    const sendMessage = async ({ requestId, items }: { requestId: string; items?: TranslateItemInput[] }) => {
      if (!items) {
        canceled.push(requestId);
        return { ok: true };
      }
      return new Promise<TranslateItemsResponse>(finish =>
        requests.push({ id: requestId, cues: items.map(i => i.id), finish }));
    };
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const refresh = vi.fn();
    const timeline = new SubtitleTimeline(track, settings, refresh);
    return { timeline, requests, canceled, refresh };
  }

  it('starts a compact landing batch before either slow request returns and ignores late replies after stop', async () => {
    const { timeline, requests, canceled, refresh } = slowTranslations();
    timeline.at(0, true);
    timeline.at(90000, false);
    timeline.at(180000, false);
    expect(requests).toHaveLength(2);
    timeline.at(210000, true);
    expect(canceled).toEqual(requests.slice(0, 2).map(r => r.id));
    expect(requests[2].cues).toEqual(['70', '71']);
    expect(requests).toHaveLength(4);
    requests[0].finish({ ok: false });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(refresh).not.toHaveBeenCalled();
    timeline.stop();
    expect(canceled).toEqual(requests.map(r => r.id));
    for (const req of requests.slice(1)) req.finish({ ok: false });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(refresh).not.toHaveBeenCalled();
    expect(requests).toHaveLength(4);
  });

  it('keeps overlapping batches and frees one slot for a short rewind', () => {
    const { timeline, requests, canceled } = slowTranslations();
    timeline.at(30000, true);
    timeline.at(33000, false);
    timeline.at(33000, true);
    expect(canceled).toEqual([]);
    expect(requests).toHaveLength(2);
    timeline.at(24000, true);
    expect(canceled).toEqual([requests[1].id]);
    expect(requests[2].cues).toEqual(['8', '9']);
    timeline.stop();
  });

  it('keeps a fresh result on rapid A-B-A seeks even when a stale success or failure arrives late', async () => {
    const { timeline, requests, refresh } = slowTranslations();
    timeline.at(0, true);
    timeline.at(210000, true);
    timeline.at(0, true);
    requests[4].finish({ ok: true, results: [{ id: '0', translation: '新' }, { id: '1', translation: '新' }] });
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    requests[0].finish({ ok: true, results: [{ id: '0', translation: '旧' }] });
    requests[1].finish({ ok: false, error: 'timeout' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(timeline.at(0, true)?.translation).toBe('新');
    expect(timeline.error).toBeUndefined();
    expect(refresh).toHaveBeenCalledOnce();
    timeline.at(210000, true);
    expect(requests.at(-2)?.cues).toEqual(['70', '71']);
    timeline.stop();
  });

  it('does not pay to translate a target-language track or retry a failed request every frame', async () => {
    const sendMessage = vi.fn(async () => ({ ok: false, error: 'HTTP 429 rate limited' }));
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const same = new SubtitleTimeline({ ...track, language: 'zh-Hans' }, settings, vi.fn());
    expect(same.at(0, true)?.translation).toBe('Caption 0');
    expect(same.sameLanguage).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
    const timeline = new SubtitleTimeline({ ...track, cues: track.cues.slice(0, 1) }, settings, vi.fn());
    timeline.at(0, true);
    await Promise.resolve();
    expect(timeline.status).toBe('error');
    expect(timeline.error).toContain('429');
    expect(timeline.at(1000, true)?.original).toBe('Caption 0');
    expect(timeline.at(1000, true)?.failed).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    timeline.stop();
  });

  it('retries only failed cues without discarding already translated cues', async () => {
    let call = 0;
    const sendMessage = vi.fn(async ({ items }: { items: TranslateItemInput[] }) => {
      call++;
      if (call === 2) return { ok: false, error: 'Temporary timeout' };
      return { ok: true, results: items.map(item => ({ id: item.id, translation: '译' + item.id })) };
    });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const timeline = new SubtitleTimeline({ ...track, cues: track.cues.slice(0, 6) }, settings, vi.fn());
    timeline.at(0, true);
    await vi.waitFor(() => expect(timeline.status).toBe('error'));
    expect(timeline.error).toBe('Temporary timeout');
    expect(timeline.at(0, true)?.translation).toBe('译0');
    expect(timeline.at(9000, true)?.failed).toBe(true);

    timeline.retryFailed();
    timeline.at(0, true);
    await vi.waitFor(() => expect(timeline.status).toBe('ready'));
    expect(timeline.error).toBeUndefined();
    expect(timeline.at(9000, true)?.translation).toBe('译3');
    // Retry only re-sent the failed cues (2..5), never already-translated cues 0..1.
    const retriedIds = sendMessage.mock.calls.slice(2).flatMap(call => call[0].items.map(i => i.id));
    expect(retriedIds).toEqual(['2', '3', '4', '5']);
    timeline.stop();
  });

  it('backfills opening cues when track loads a few seconds into playback and honors cooldown retry delay', async () => {
    vi.useFakeTimers();
    try {
      let call = 0;
      const sendMessage = vi.fn(async ({ items }: { items: TranslateItemInput[] }) => {
        call++;
        if (call === 1) {
          return {
            ok: true,
            results: items.map(item => ({ id: item.id, error: '请求触发限流，请约 4 秒后重试 (429)' })),
          };
        }
        return {
          ok: true,
          results: items.map(item => ({ id: item.id, translation: '译' + item.id })),
        };
      });
      vi.stubGlobal('chrome', { runtime: { sendMessage } });
      const timeline = new SubtitleTimeline({ ...track, cues: track.cues.slice(0, 6) }, settings, vi.fn());
      // Track becomes ready at t=6.5s (cue 2 active); cues 0 and 1 should still be backfilled.
      timeline.at(6500, true);
      await Promise.resolve();
      await Promise.resolve();
      expect(timeline.status).toBe('error');
      // Must wait past the 4s server cooldown (not retry too early at 1.8s).
      await vi.advanceTimersByTimeAsync(2000);
      expect(timeline.at(6500, true)?.translation).toBeUndefined();

      await vi.advanceTimersByTimeAsync(3500);
      expect(timeline.status).toBe('ready');
      expect(timeline.at(6500, true)?.translation).toBe('译2');
      expect(timeline.at(0, true)?.translation).toBe('译0');
      expect(timeline.at(3000, true)?.translation).toBe('译1');
      timeline.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('surfaces per-item errors and auto-retries transient subtitle failures once', async () => {
    vi.useFakeTimers();
    try {
      let attempt = 0;
      const sendMessage = vi.fn(async ({ items }: { items: TranslateItemInput[] }) => {
        attempt++;
        if (attempt === 1) {
          return {
            ok: true,
            results: items.map(item => ({ id: item.id, error: '请求过于频繁或触发限流 (429)' })),
          };
        }
        return {
          ok: true,
          results: items.map(item => ({ id: item.id, translation: '译' + item.id })),
        };
      });
      vi.stubGlobal('chrome', { runtime: { sendMessage } });
      const timeline = new SubtitleTimeline({ ...track, cues: track.cues.slice(0, 2) }, settings, vi.fn());
      timeline.at(0, true);
      await Promise.resolve();
      await Promise.resolve();
      expect(timeline.status).toBe('error');
      expect(timeline.error).toContain('429');

      await vi.advanceTimersByTimeAsync(2000);
      expect(timeline.status).toBe('ready');
      expect(timeline.error).toBeUndefined();
      expect(timeline.at(0, true)?.translation).toBe('译0');
      expect(sendMessage).toHaveBeenCalledTimes(2);
      timeline.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('unwraps wrapped JSON objects, 1-based keys, numeric values, and trailing commas in batch responses', () => {
    expect(parseBatchJsonResponse('{"translations":{"0":"第一句","1":2026,}}', 2)).toEqual({
      translations: ['第一句', '2026'],
      missingIndices: [],
    });
    expect(parseBatchJsonResponse('Here you go:\n```json\n{"1":"一","2":"二","3":"三",}\n```', 3)).toEqual({
      translations: ['一', '二', '三'],
      missingIndices: [],
    });
    expect(
      parseBatchJsonResponse(
        '<think>Input had {"0": "hello"} so map keys carefully.</think>\n{"status":"ok","translations":{"line_0":"你好","line_1":"世界"}}',
        2
      )
    ).toEqual({
      translations: ['你好', '世界'],
      missingIndices: [],
    });
    expect(
      parseBatchJsonResponse('[{"id":"0","translation":"第一"},{"id":"1","text":"第二"}]', 2)
    ).toEqual({
      translations: ['第一', '第二'],
      missingIndices: [],
    });
    expect(stripReasoningTags('<think>internal reasoning</think>\n最终译文')).toBe('最终译文');
  });

  it('extends an active retry timer when a later batch reports a longer 429 cooldown', async () => {
    vi.useFakeTimers();
    try {
      let call = 0;
      const sendMessage = vi.fn(async ({ items }: { items: TranslateItemInput[] }) => {
        call++;
        if (call === 1) {
          return { ok: true, results: items.map(item => ({ id: item.id, error: 'Temporary timeout' })) };
        }
        if (call === 2) {
          return { ok: true, results: items.map(item => ({ id: item.id, error: '请求触发限流，请约 5 秒后重试 (429)' })) };
        }
        return { ok: true, results: items.map(item => ({ id: item.id, translation: '译' + item.id })) };
      });
      vi.stubGlobal('chrome', { runtime: { sendMessage } });
      const timeline = new SubtitleTimeline({ ...track, cues: track.cues.slice(0, 6) }, settings, vi.fn());
      timeline.at(0, true);
      await Promise.resolve();
      await Promise.resolve();
      expect(sendMessage).toHaveBeenCalledTimes(2);
      // Should NOT fire early at 2s because Batch 2 extended the timer past the 5s cooldown.
      await vi.advanceTimersByTimeAsync(2500);
      expect(sendMessage).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(3500);
      expect(timeline.status).toBe('ready');
      expect(timeline.at(0, true)?.translation).toBe('译0');
      expect(timeline.at(9000, true)?.translation).toBe('译3');
      timeline.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('watchTrack CC-already-on recovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('keeps timed captions when the parallel transcript fallback finishes later', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=slow'));
    vi.stubGlobal('PerformanceObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('performance', { getEntriesByType: () => [], now: () => Date.now() });
    vi.stubGlobal('fetch', async () => {
      await new Promise(resolve => setTimeout(resolve, 3800));
      return new Response(JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: 'Timed captions' }] }] }));
    });
    document.body.innerHTML = `
      <ytd-watch-flexy>
        <div id="movie_player"><button class="ytp-subtitles-button" aria-pressed="true">CC</button></div>
        <ytd-video-description-transcript-section-renderer><button>Show transcript</button></ytd-video-description-transcript-section-renderer>
      </ytd-watch-flexy>
      <script type="application/json">{"captionTracks":[{"baseUrl":"/api/timedtext?v=slow&lang=en"}]}</script>`;
    const transcriptClick = vi.fn();
    document.querySelector('ytd-video-description-transcript-section-renderer button')!
      .addEventListener('click', transcriptClick);
    const controller = new AbortController();
    const onTrack = vi.fn();
    watchTrack(document.getElementById('movie_player')!, 'zh-CN', controller.signal, onTrack);
    await vi.advanceTimersByTimeAsync(13000);
    expect(transcriptClick).toHaveBeenCalledOnce();
    expect(onTrack).toHaveBeenCalledOnce();
    expect(onTrack.mock.calls[0][0].language).toBe('en');
    controller.abort();
  });

  it('cycles CC off and back on when CC is already enabled and initial unsigned fetch returns empty', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=cc-on-1'));
    const clicks: string[] = [];
    let observerCb: ((list: { getEntries: () => { name: string }[] }) => void) | undefined;
    class MockPerformanceObserver {
      constructor(cb: (list: { getEntries: () => { name: string }[] }) => void) {
        observerCb = cb;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('PerformanceObserver', MockPerformanceObserver);
    vi.stubGlobal('performance', { getEntriesByType: () => [], now: () => Date.now() });
    const fetchMock = vi.fn(async (input: URL | string) => {
      const url = new URL(String(input));
      if (!url.searchParams.has('pot')) {
        return new Response('', { status: 200 });
      }
      return new Response(
        JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 3000, segs: [{ utf8: 'Signed cue' }] }] }),
        { status: 200 }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    document.body.innerHTML = `
      <div id="movie_player">
        <button class="ytp-subtitles-button" aria-pressed="true">CC</button>
      </div>
      <script type="application/json">
        {"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=cc-on-1&lang=en&kind=asr"}]}
      </script>
    `;
    const player = document.getElementById('movie_player')!;
    const button = player.querySelector<HTMLButtonElement>('.ytp-subtitles-button')!;
    button.addEventListener('click', () => {
      const next = button.getAttribute('aria-pressed') === 'false';
      button.setAttribute('aria-pressed', String(next));
      clicks.push(String(next));
      if (next) {
        observerCb?.({
          getEntries: () => [{ name: 'https://www.youtube.com/api/timedtext?v=cc-on-1&lang=en&kind=asr&fmt=json3&pot=FRESH_POT' }],
        });
      }
    });

    const controller = new AbortController();
    const onTrack = vi.fn();
    watchTrack(player, 'zh-CN', controller.signal, onTrack);
    await vi.advanceTimersByTimeAsync(700);
    expect(clicks).toEqual(['false', 'true']);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(onTrack).toHaveBeenCalledWith(expect.objectContaining({
      language: 'en',
      automatic: true,
      cues: [expect.objectContaining({ text: 'Signed cue' })],
    }));
    controller.abort();
  });
});

describe('transcript panel detection', () => {
  it('recognizes a sibling panel and reads timestamped buttons without chapter titles or unrelated rows', () => {
    const app = document.createElement('ytd-app');
    app.innerHTML = `
      <ytd-watch-flexy id="watch"></ytd-watch-flexy>
      <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-macro-markers-description-chapters"
        visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED">
        <button aria-label="0秒钟 unrelated"></button>
      </ytd-engagement-panel-section-list-renderer>
      <ytd-engagement-panel-section-list-renderer id="side" target-id="engagement-panel-transcript"
        visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED">
        <button aria-label="第 1 章：Painting"></button>
        <button aria-label="0秒钟 The opening."></button>
        <div role="button" aria-label="3分钟41秒钟 Add some details."></div>
        <div role="button" aria-label="3分钟48秒钟 Refine the sketch."></div>
        <button aria-label="1 hour 3 minutes 9 seconds The result."></button>
      </ytd-engagement-panel-section-list-renderer>`;
    const panel = findExpandedTranscriptPanel(app.querySelector('#watch')!)!;
    expect(panel).toBe(app.querySelector('#side'));
    expect(readTranscript(panel).map(c => [c.start, c.text])).toEqual([
      [0, 'The opening.'], [221000, 'Add some details.'], [228000, 'Refine the sketch.'], [3789000, 'The result.'],
    ]);
  });

  it('waits for a pre-opened panel to populate without closing it or treating placeholders as final', async () => {
    vi.useFakeTimers();
    try {
      const root = document.createElement('div');
      root.innerHTML = `
        <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript"
          visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED">
          <button aria-label="关闭"></button>
          <transcript-segment-view-model></transcript-segment-view-model>
        </ytd-engagement-panel-section-list-renderer>`;
      const close = vi.fn();
      root.querySelector('button')!.addEventListener('click', close);
      const result = loadTranscript(root, new AbortController().signal);
      await vi.advanceTimersByTimeAsync(1000);
      root.querySelector('transcript-segment-view-model')!.innerHTML =
        '<span class="segment-timestamp">0:04</span><span class="segment-text">Ready.</span>';
      await vi.advanceTimersByTimeAsync(500);
      await expect(result).resolves.toEqual([expect.objectContaining({ text: 'Ready.', start: 4000 })]);
      expect(close).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores unrelated expanded engagement panels such as chapters or description', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <ytd-engagement-panel-section-list-renderer
        target-id="engagement-panel-macro-markers-description-chapters"
        visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED">
        <div>Chapters</div>
      </ytd-engagement-panel-section-list-renderer>
      <ytd-engagement-panel-section-list-renderer
        target-id="engagement-panel-searchable-transcript"
        visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
      </ytd-engagement-panel-section-list-renderer>
    `;
    expect(findExpandedTranscriptPanel(root)).toBeNull();

    const transcriptPanel = root.querySelector('[target-id="engagement-panel-searchable-transcript"]')!;
    transcriptPanel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
    expect(findExpandedTranscriptPanel(root)).toBe(transcriptPanel);
  });
});

describe('YouTube subtitle auto-start', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['www.youtube.com', 'youtube.com', '*.YouTube.com', '*'])(
    'honors %s even with both automatic modes enabled and limits manual translation to one video', pattern => {
      vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=one'));
      const auto = toPublicSettings({
        ...DEFAULT_SETTINGS, apiKey: 'test', autoTranslateAll: true, autoTranslateDomains: ['youtube.com'],
        autoStartYouTubeSubtitles: true, excludedDomains: [pattern],
      });
      const sub = new YouTubeSubtitles(auto);
      try {
        document.dispatchEvent(new Event('yt-page-data-updated'));
        expect(sub.state()?.mode).toBe('off');
        sub.setMode('bilingual', true);
        expect(sub.state()?.mode).toBe('bilingual');
        vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=two'));
        document.dispatchEvent(new Event('yt-navigate-finish'));
        expect(sub.state()?.mode).toBe('off');
        sub.updateSettings({ ...auto, excludedDomains: ['notyoutube.com'] });
        expect(sub.state()?.mode).toBe('bilingual');
        sub.updateSettings(auto);
        expect(sub.state()?.mode).toBe('off');
        document.dispatchEvent(new Event('yt-navigate-finish'));
        expect(sub.state()?.mode).toBe('off');
      } finally {
        sub.dispose();
      }
    }
  );

  it('applies settings to automatic sessions and preserves independently started manual sessions', () => {
    vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=one'));
    const manual = toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'test' });
    const auto = { ...manual, autoStartYouTubeSubtitles: true };
    const sub = new YouTubeSubtitles(auto);
    try {
      sub.updateSettings({ ...auto, youtubeSubtitleMode: 'target-only' });
      expect(sub.state()?.mode).toBe('target-only');
      sub.updateSettings(manual);
      expect(sub.state()?.mode).toBe('off');
      sub.setMode('target-only', true);
      sub.updateSettings(manual);
      vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=two'));
      document.dispatchEvent(new Event('yt-navigate-finish'));
      expect(sub.state()?.mode).toBe('target-only');
    } finally {
      sub.dispose();
    }
  });

  it('defaults to off and auto-starts on watch pages only when opted in', () => {
    expect(DEFAULT_SETTINGS.autoStartYouTubeSubtitles).toBe(false);
    expect(DEFAULT_SETTINGS.youtubeSubtitleMode).toBe('bilingual');

    vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=first'));
    const offByDefault = new YouTubeSubtitles(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    expect(offByDefault.state()?.mode).toBe('off');
    offByDefault.dispose();

    const autoEnabled = new YouTubeSubtitles(
      toPublicSettings({
        ...DEFAULT_SETTINGS,
        apiKey: 'sk-test',
        autoStartYouTubeSubtitles: true,
        youtubeSubtitleMode: 'target-only',
      })
    );
    expect(autoEnabled.state()?.mode).toBe('target-only');

    // Manual off suppresses auto-start on the current video, but resumes on the next video.
    autoEnabled.setMode('off', true);
    expect(autoEnabled.state()?.mode).toBe('off');
    document.dispatchEvent(new Event('yt-navigate-finish'));
    expect(autoEnabled.state()?.mode).toBe('off');

    vi.stubGlobal('location', new URL('https://www.youtube.com/watch?v=second'));
    document.dispatchEvent(new Event('yt-navigate-finish'));
    expect(autoEnabled.state()?.mode).toBe('target-only');
    autoEnabled.dispose();
  });
});
