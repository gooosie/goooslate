import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_QUICK_TEMPLATES, DEFAULT_SETTINGS } from '@shared/defaults';
import { translateSingleText } from '../src/background/providers';

afterEach(() => vi.unstubAllGlobals());

describe('current provider presets', () => {
  it.each(API_QUICK_TEMPLATES.filter(template => template.id !== 'ollama'))(
    '$id can translate without unsupported sampling parameters', async template => {
      const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string);
        if ('temperature' in body) return new Response('Sampling parameters are unsupported', { status: 400 });
        return new Response(JSON.stringify(template.apiFormat === 'anthropic'
          ? { content: [{ type: 'text', text: '译文' }] }
          : { choices: [{ message: { content: '译文' } }] }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);
      const response = await translateSingleText('Hello world', { ...DEFAULT_SETTINGS, ...template, apiKey: 'test-key' });
      expect(response.content).toBe('译文');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
      if (template.id === 'deepseek') expect(body.thinking).toEqual({ type: 'disabled' });
    }
  );

  it('does not send DeepSeek-specific parameters to a custom endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '译文' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    await translateSingleText('Hello', { ...DEFAULT_SETTINGS, baseUrl: 'https://custom.example/v1', apiKey: 'test-key' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).not.toHaveProperty('thinking');
  });
});
