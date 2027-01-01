import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { testProviderConnection, translateSingleText } from '../src/background/providers';

afterEach(() => vi.unstubAllGlobals());

const PROVIDER_PROTOCOLS = [
  { id: 'deepseek', apiFormat: DEFAULT_SETTINGS.apiFormat, baseUrl: DEFAULT_SETTINGS.baseUrl, model: DEFAULT_SETTINGS.model },
  { id: 'openai', apiFormat: 'openai' as const, baseUrl: 'https://api.openai.com/v1', model: 'gpt-5-mini' },
  { id: 'anthropic', apiFormat: 'anthropic' as const, baseUrl: 'https://api.anthropic.com', model: 'claude-haiku' },
];

describe('provider protocol defaults', () => {
  it.each(PROVIDER_PROTOCOLS)(
    '$id can translate without unsupported sampling parameters', async protocol => {
      const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string);
        if ('temperature' in body) return new Response('Sampling parameters are unsupported', { status: 400 });
        return new Response(JSON.stringify(protocol.apiFormat === 'anthropic'
          ? { content: [{ type: 'text', text: '译文' }] }
          : { choices: [{ message: { content: '译文' } }] }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);
      const response = await translateSingleText('Hello world', { ...DEFAULT_SETTINGS, ...protocol, apiKey: 'test-key' });
      expect(response.content).toBe('译文');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
      if (protocol.id === 'deepseek') {
        expect(body.model).toBe('deepseek-flash');
        expect(body.thinking).toEqual({ type: 'disabled' });
      }
    }
  );

  it.each(['openai', 'anthropic'] as const)('keeps the custom prompt out of %s connection checks only', async apiFormat => {
    const settings = {
      ...DEFAULT_SETTINGS, apiFormat, baseUrl: 'https://custom.example/v1',
      customPrompt: 'PRIVATE_TRANSLATION_STYLE', customSiteRulesJson: 'PRIVATE_RULES',
    };
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      requests.push(String(init.body));
      return new Response(JSON.stringify(apiFormat === 'anthropic'
        ? { content: [{ type: 'text', text: '成功' }] }
        : { choices: [{ message: { content: '成功' } }] }));
    }));
    expect((await testProviderConnection(settings)).ok).toBe(true);
    expect(requests[0]).not.toMatch(/PRIVATE_/);
    expect(JSON.parse(requests[0]).messages.at(-1)).toEqual({
      role: 'user', content: 'Hello! The translation API connection is working smoothly.',
    });
    await translateSingleText('Real translation', settings);
    expect(requests[1]).toContain(settings.customPrompt);
    expect(settings.customPrompt).toBe('PRIVATE_TRANSLATION_STYLE');
  });

  it('does not send DeepSeek-specific parameters to a custom endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '译文' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    await translateSingleText('Hello', { ...DEFAULT_SETTINGS, baseUrl: 'https://custom.example/v1', apiKey: 'test-key' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).not.toHaveProperty('thinking');
  });
});
