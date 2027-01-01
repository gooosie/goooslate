import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { translationCache } from '../src/background/cache';
import {
  parseBatchJsonResponse, stripReasoningTags, translateBatchTexts, translateSingleText,
} from '../src/background/providers';
import { resetTranslatorStateForTests, translateItems } from '../src/background/translator';

const settings = { ...DEFAULT_SETTINGS, baseUrl: 'http://localhost:11434/v1' };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetTranslatorStateForTests();
});

describe('cancelable subtitle translation', () => {
  const config = { ...settings, concurrency: 1 };
  const line = [{ id: '1', text: 'Render the drawing.' }];
  const success = () => new Response(JSON.stringify({ choices: [{ message: { content: '刻画这幅画。' } }] }));

  function setup() {
    vi.spyOn(translationCache, 'get').mockResolvedValue(undefined);
    const save = vi.spyOn(translationCache, 'set').mockResolvedValue(undefined);
    const calls: { signal: AbortSignal; finish: (response: Response) => void }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) =>
      new Promise<Response>(finish => calls.push({ signal: init.signal!, finish }))));
    return { calls, save };
  }

  it.each(['openai', 'anthropic'] as const)('aborts active and queued batches under a single %s slot', async apiFormat => {
    const { calls, save } = setup();
    const old = new AbortController();
    const pending = translateItems([...line, { id: '2', text: 'Add details.' }], { ...config, apiFormat }, old.signal);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const queued = translateItems([{ id: '3', text: 'Waiting.' }], config, old.signal);
    await Promise.resolve();
    old.abort();
    const fresh = translateItems(line, config);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0].signal.aborted).toBe(true);
    expect(calls[1].signal.aborted).toBe(false);
    calls[1].finish(success());
    expect((await fresh)[0].translation).toBe('刻画这幅画。');
    await Promise.all([pending, queued]);
    expect(calls).toHaveLength(2);
    expect(save).toHaveBeenCalledOnce();
  });

  it('keeps a shared fetch for a second tab and cancels when the last consumer leaves', async () => {
    const { calls, save } = setup();
    const a = new AbortController();
    const b = new AbortController();
    const first = translateItems(line, config, a.signal);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const second = translateItems(line, config, b.signal);
    await Promise.resolve();
    a.abort();
    expect(calls[0].signal.aborted).toBe(false);
    b.abort();
    expect(calls[0].signal.aborted).toBe(true);
    await Promise.all([first, second]);
    expect(calls).toHaveLength(1);
    expect(save).not.toHaveBeenCalled();
  });

  it('preserves deduplication for a caller that does not support cancellation', async () => {
    const { calls } = setup();
    const owner = new AbortController();
    const first = translateItems(line, config, owner.signal);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const other = translateItems(line, config);
    await Promise.resolve();
    owner.abort();
    expect(calls[0].signal.aborted).toBe(false);
    calls[0].finish(success());
    expect((await other)[0].translation).toBe('刻画这幅画。');
    await first;
    expect(calls).toHaveLength(1);
  });

  it('interrupts backoff on seek while respecting the shared rate limit', async () => {
    vi.useFakeTimers();
    const { calls } = setup();
    const old = new AbortController();
    const pending = translateItems(line, config, old.signal);
    await vi.advanceTimersByTimeAsync(0);
    calls[0].finish(new Response('', { status: 429, headers: { 'Retry-After': '4' } }));
    await vi.advanceTimersByTimeAsync(10);
    old.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    await pending;
    const fresh = translateItems(line, config);
    await vi.advanceTimersByTimeAsync(3900);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toHaveLength(2);
    calls[1].finish(success());
    await fresh;
  });
});

describe('translation response validation', () => {
  it.each(['openai', 'anthropic'] as const)('keeps ASR context in user data and in single-item retries for %s', async apiFormat => {
    vi.spyOn(translationCache, 'get').mockResolvedValue(undefined);
    vi.spyOn(translationCache, 'set').mockResolvedValue(undefined);
    const bodies: { system?: string; messages: { content: string }[] }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const content = bodies.length === 1 ? '{"0":"移动图层","1":""}' : '{"0":"向右移动","after":"额外的参考译文"}';
      return new Response(JSON.stringify(apiFormat === 'anthropic'
        ? { content: [{ type: 'text', text: content }] }
        : { choices: [{ message: { content } }] }));
    }));
    const result = await translateItems([
      { id: '6', text: 'Move the layer', context: { before: 'Select a layer.', after: 'to the right' } },
      { id: '7', text: 'to the right', context: { before: 'Move the layer', after: 'Next, add shadows.' } },
    ], { ...settings, apiFormat });
    expect(result.map(r => r.translation)).toEqual(['移动图层', '向右移动']);
    expect(bodies).toHaveLength(2);
    const batch = JSON.parse(bodies[0].messages.at(-1)!.content);
    expect(Object.keys(batch)).toEqual(['0', '1']);
    expect(batch[0]).toMatchObject({ text: 'Move the layer', before: 'Select a layer.' });
    expect(batch[1]).toMatchObject({ text: 'to the right', after: 'Next, add shadows.' });
    expect(JSON.parse(bodies[1].messages.at(-1)!.content)).toEqual({
      0: { text: 'to the right', before: 'Move the layer', after: 'Next, add shadows.' },
    });
    for (const body of bodies) {
      const system = body.system ?? body.messages[0].content;
      expect(system).toContain('before');
      expect(system).not.toContain('Next, add shadows.');
    }
  });

  it('separates repeated ASR phrases by context and reuses a matching result', async () => {
    const stored = new Map<string, string>();
    vi.spyOn(translationCache, 'get').mockImplementation(async key => stored.get(key));
    vi.spyOn(translationCache, 'set').mockImplementation(async (key, value) => { stored.set(key, value); });
    const fetchMock = vi.fn(async (_url, init: RequestInit) => {
      const input = JSON.parse(String(init.body)).messages.at(-1).content;
      return new Response(JSON.stringify({ choices: [{ message: {
        content: JSON.stringify({ 0: input.includes('river') ? '河岸' : '银行' }),
      } }] }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const inputs = ['river', 'deposit'].map((before, i) => ({ id: String(i), text: 'bank', context: { before } }));
    const config = { ...settings, batchMaxItems: 1 };
    expect((await translateItems(inputs, config)).map(i => i.translation)).toEqual(['河岸', '银行']);
    expect((await translateItems(inputs, config)).every(i => i.fromCache)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(stored.size).toBe(2);
  });

  it('does not accept an echoed context object as a translation', async () => {
    const input = { 0: { after: 'Add highlights', text: 'Keep the shape' } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(input) } }],
    }))));
    await expect(translateSingleText(input[0].text, settings, { after: input[0].after }))
      .rejects.toThrow('内容为空');
  });

  it('parses the whole response before interpreting code fences within translations', () => {
    const lines = ['示例代码：```[1,2]```', '正常的译文'];
    const json = JSON.stringify({ 0: lines[0], 1: lines[1] });
    for (const response of [json, '```json\n' + json + '\n```', '<think>notes</think>\n' + json]) {
      expect(parseBatchJsonResponse(response, 2).translations).toEqual(lines);
    }
  });

  it('repairs trailing commas only outside JSON strings, including escaped quotes', () => {
    const text = '保留 ", ] 和 , } 以及 \\';
    const json = '{"translations":[' + JSON.stringify(text) + ',"保留",],}';
    expect(parseBatchJsonResponse(json, 2).translations).toEqual([text, '保留']);
  });

  it('keeps explicit ids aligned even when the translated field is empty', () => {
    const raw = JSON.stringify([
      { id: 2, translation: '第二句' },
      { id: 1, text: 'Original', translation: '' },
    ]);
    expect(parseBatchJsonResponse(raw, 2)).toEqual({
      translations: [undefined, '第二句'], missingIndices: [0],
    });
    expect(parseBatchJsonResponse('{"0":{"translated":null,"content":"source"}}', 1).missingIndices).toEqual([0]);
  });

  it('retries only the missing translation and never caches the echoed input', async () => {
    vi.spyOn(translationCache, 'get').mockResolvedValue(undefined);
    const cache = vi.spyOn(translationCache, 'set').mockResolvedValue(undefined);
    const batch = JSON.stringify([
      { id: 0, text: 'Original', translation: ' ' },
      { id: 1, translation: '第二句' },
    ]);
    const response = (content: string) => new Response(JSON.stringify({
      choices: [{ message: { content }, finish_reason: 'stop' }],
    }));
    const fetchMock = vi.fn().mockResolvedValueOnce(response(batch)).mockResolvedValueOnce(response('第一句'));
    vi.stubGlobal('fetch', fetchMock);
    const result = await translateItems([{ id: 'a', text: 'Original' }, { id: 'b', text: 'Second' }], settings);
    expect(result.map(r => r.translation)).toEqual(['第一句', '第二句']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cache.mock.calls.map(call => call[1]).sort()).toEqual(['第一句', '第二句'].sort());
  });

  it.each(['openai', 'anthropic'] as const)('rejects reasoning-only %s replies and isolates JSON values', async apiFormat => {
    const config = { ...settings, apiFormat };
    const response = (content: string) => new Response(JSON.stringify(apiFormat === 'anthropic'
      ? { content: [{ type: 'text', text: content }] }
      : { choices: [{ message: { content } }] }));
    const raw = '{"0":"<think>unfinished","1":"</think>第二句"}';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response('<thinking>draft</thinking>'))
      .mockResolvedValueOnce(response(raw)));
    expect(stripReasoningTags('<think>draft only</think>')).toBe('');
    await expect(translateSingleText('Hello', config)).rejects.toThrow('内容为空');
    const result = await translateBatchTexts(['First', 'Second'], config);
    expect(result.translations).toEqual([undefined, '第二句']);
    expect(result.missingIndices).toEqual([0]);
  });
});
