import { getTargetLanguagePromptName } from '@shared/defaults';
import { normalizeBaseUrlIdentity } from '@shared/hash';
import type { ExtensionSettings, TestConnectionResponse } from '@shared/types';

export interface ProviderResponse {
  content: string;
  truncated: boolean;
}

export class ProviderError extends Error {
  readonly status?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    status?: number,
    retryable = false,
    retryAfterMs?: number
  ) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const MAX_RETRY_BUDGET_MS = 28_000;
const MAX_RETRY_AFTER_MS = 300_000;

/**
 * Shared per-service cooldown map (keyed by normalized Base URL) so a 429 Retry-After
 * pauses subsequent concurrent tasks hitting the same rate-limited service.
 */
const serviceCooldownUntil = new Map<string, number>();

export function resetProviderCooldownsForTests(): void {
  serviceCooldownUntil.clear();
}

export function getServiceCooldownRemainingMs(baseUrl: string): number {
  const key = normalizeBaseUrlIdentity(baseUrl);
  const until = serviceCooldownUntil.get(key);
  if (!until) return 0;
  const remaining = until - Date.now();
  if (remaining <= 0) {
    serviceCooldownUntil.delete(key);
    return 0;
  }
  return remaining;
}

function recordServiceCooldown(baseUrl: string, waitMs: number): void {
  if (waitMs <= 0) return;
  const key = normalizeBaseUrlIdentity(baseUrl);
  const until = Date.now() + Math.min(waitMs, MAX_RETRY_AFTER_MS);
  const prev = serviceCooldownUntil.get(key) ?? 0;
  if (until > prev) {
    serviceCooldownUntil.set(key, until);
  }
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost');
}

export function assertSafeEndpointUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new ProviderError('未配置 API Base URL，请在插件设置中填写。');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ProviderError('API Base URL 格式无效，请检查设置。');
  }

  if (parsed.protocol === 'https:') {
    return parsed;
  }
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
    return parsed;
  }
  throw new ProviderError(
    '为保护 API Key 安全，远程接口仅支持 HTTPS；仅本地地址（localhost / 127.0.0.1）允许 HTTP。'
  );
}

export function resolveOpenAiEndpoint(baseUrl: string): string {
  const parsed = assertSafeEndpointUrl(baseUrl);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const base = `${parsed.origin}${cleanPath}`;
  if (/\/chat\/completions$/i.test(cleanPath)) {
    return base;
  }
  if (/\/v\d+(?:beta|alpha)?$/i.test(cleanPath)) {
    return `${base}/chat/completions`;
  }
  return `${base}/v1/chat/completions`;
}

export function resolveAnthropicEndpoint(baseUrl: string): string {
  const parsed = assertSafeEndpointUrl(baseUrl);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const base = `${parsed.origin}${cleanPath}`;
  if (/\/messages$/i.test(cleanPath)) {
    return base;
  }
  if (/\/v\d+$/i.test(cleanPath)) {
    return `${base}/messages`;
  }
  return `${base}/v1/messages`;
}

/**
 * Strip API keys, auth headers, URL credentials, and query params before surfacing errors.
 */
export function sanitizeErrorMessage(raw: string, apiKey?: string): string {
  let msg = raw;
  const trimmedKey = apiKey?.trim();
  if (trimmedKey && trimmedKey.length >= 4) {
    msg = msg.split(trimmedKey).join('[REDACTED]');
  }
  msg = msg
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_\-]{8,}\b/g, '[REDACTED]')
    .replace(/(https?:\/\/)([^/\s@]+@)/gi, '$1[REDACTED]@')
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[REDACTED]');
  return msg.replace(/\s+/g, ' ').trim().slice(0, 140);
}

function shouldSkipErrorBodyRead(status: number): boolean {
  return status === 401 || status === 403 || status === 404 || status === 429 || status >= 500;
}

function formatSafeHttpError(
  status: number,
  detail: string,
  apiKey?: string,
  retryAfterMs?: number
): string {
  switch (status) {
    case 401:
      return 'API Key 无效或已过期 (401)';
    case 403:
      return 'API 访问被拒绝，请检查权限或余额 (403)';
    case 404:
      return '接口地址或模型名称不存在 (404)';
    case 429: {
      if (retryAfterMs && retryAfterMs >= 2000) {
        const secs = Math.ceil(retryAfterMs / 1000);
        return `请求触发限流，请约 ${secs} 秒后重试 (429)`;
      }
      return '请求过于频繁或触发限流，请稍后重试 (429)';
    }
    default: {
      if (status >= 500) {
        return `翻译服务暂时不可用 (${status})`;
      }
      const safeDetail = sanitizeErrorMessage(detail, apiKey);
      return safeDetail ? `API 错误 (${status}): ${safeDetail}` : `API 错误 (${status})`;
    }
  }
}

/**
 * Parse HTTP Retry-After header (delta seconds or HTTP-date) without artificially
 * shortening server-declared cooldown durations.
 */
export function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    if (seconds === 0) return 250;
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(seconds * 1000));
  }

  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    const delta = parsedDate - Date.now();
    if (delta > 0) {
      return Math.min(MAX_RETRY_AFTER_MS, delta);
    }
  }
  return undefined;
}

export function buildSingleSystemPrompt(
  targetLang: string,
  customPrompt?: string
): string {
  const langName = getTargetLanguagePromptName(targetLang);
  const extra = customPrompt?.trim() ? `\nAdditional style instructions: ${customPrompt.trim()}` : '';
  return (
    `You are a fluent, accurate web content translator.\n` +
    `Translate the user's text into ${langName}.\n` +
    `Rules:\n` +
    `- Preserve technical terms, code identifiers, URLs, @mentions, #hashtags, and line breaks.\n` +
    `- Keep the tone natural and idiomatic.\n` +
    `- Output ONLY the translated text without quotes, explanations, or markdown wrappers.${extra}`
  );
}

export function buildBatchSystemPrompt(
  targetLang: string,
  customPrompt?: string
): string {
  const langName = getTargetLanguagePromptName(targetLang);
  const extra = customPrompt?.trim() ? `\nAdditional style instructions: ${customPrompt.trim()}` : '';
  return (
    `You are a fluent, accurate web content translator.\n` +
    `You will receive a JSON object mapping numeric string keys ("0", "1", ...) to source text paragraphs.\n` +
    `Translate every value into ${langName}.\n` +
    `Rules:\n` +
    `- Return ONLY a valid JSON object with the exact same keys ("0", "1", ...) and translated string values.\n` +
    `- Preserve technical terms, code identifiers, URLs, @mentions, #hashtags, and line breaks.\n` +
    `- Do NOT merge or skip keys. Do NOT wrap output in markdown fences or add commentary.${extra}`
  );
}

export function parseBatchJsonResponse(
  raw: string,
  expectedCount: number
): { translations: (string | undefined)[]; missingIndices: number[] } {
  const translations: (string | undefined)[] = Array.from({ length: expectedCount });
  let cleaned = raw.trim();

  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      try {
        parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
      } catch {
        parsed = undefined;
      }
    }
    if (parsed === undefined) {
      const arrStart = cleaned.indexOf('[');
      const arrEnd = cleaned.lastIndexOf(']');
      if (arrStart !== -1 && arrEnd > arrStart) {
        try {
          parsed = JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
        } catch {
          parsed = undefined;
        }
      }
    }
  }

  if (Array.isArray(parsed)) {
    for (let i = 0; i < expectedCount; i++) {
      if (typeof parsed[i] === 'string' && parsed[i].trim()) {
        translations[i] = parsed[i].trim();
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    for (let i = 0; i < expectedCount; i++) {
      const val = record[String(i)];
      if (typeof val === 'string' && val.trim()) {
        translations[i] = val.trim();
      }
    }
  }

  const missingIndices: number[] = [];
  for (let i = 0; i < expectedCount; i++) {
    if (!translations[i]) {
      missingIndices.push(i);
    }
  }

  return { translations, missingIndices };
}

function parseErrorBodyText(text: string, status: number): string {
  try {
    const json = JSON.parse(text) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof json.error === 'string') return json.error;
    if (json.error?.message) return json.error.message;
    if (json.message) return json.message;
  } catch {
    // Not JSON
  }
  return text.slice(0, 160) || `HTTP ${status}`;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

type FetchOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; detail: string; retryAfterMs?: number };

/**
 * Execute fetch + full response body read (both 2xx JSON and non-2xx error text)
 * under ONE single AbortController bounded by an absolute deadline.
 * Cancels unneeded error bodies immediately (401/403/404/429/5xx) and blocks
 * redirects (`redirect: 'error'`) so API keys are never silently forwarded cross-origin.
 */
async function fetchWithAbsoluteDeadline<T>(
  endpoint: string,
  init: Omit<RequestInit, 'signal' | 'redirect'>,
  deadlineMs: number,
  apiKey?: string,
  externalSignal?: AbortSignal
): Promise<FetchOutcome<T>> {
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 100) {
    throw new ProviderError('请求超出总耗时预算', undefined, false);
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new ProviderError('请求已取消', undefined, false);
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const abortPromise = new Promise<never>((_resolve, reject) => {
    const onAbort = () => {
      reject(
        timedOut
          ? new ProviderError('请求超时，请检查网络或代理设置', undefined, true)
          : new ProviderError('请求已取消', undefined, false)
      );
    };
    controller.signal.addEventListener('abort', onAbort, { once: true });
  });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, remainingMs);

  try {
    const response = await Promise.race([
      fetch(endpoint, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      }),
      abortPromise,
    ]);

    if (!response.ok) {
      const status = response.status;
      const retryAfterMs = parseRetryAfterMs(response.headers?.get('retry-after'));

      if (shouldSkipErrorBodyRead(status)) {
        try {
          await response.body?.cancel();
        } catch {
          // ignore cancel errors
        }
        return { ok: false, status, detail: '', retryAfterMs };
      }

      const rawText = await Promise.race([response.text(), abortPromise]);
      return {
        ok: false,
        status,
        detail: parseErrorBodyText(rawText, status),
        retryAfterMs,
      };
    }

    const data = (await Promise.race([response.json(), abortPromise])) as T;
    return { ok: true, data };
  } catch (err) {
    if (err instanceof ProviderError) {
      throw err;
    }
    if (timedOut) {
      throw new ProviderError('请求超时，请检查网络或代理设置', undefined, true);
    }
    if (externalSignal?.aborted) {
      throw new ProviderError('请求已取消', undefined, false);
    }
    const safe = sanitizeErrorMessage(
      err instanceof Error ? err.message : String(err),
      apiKey
    );
    throw new ProviderError(`网络请求失败: ${safe}`, undefined, true);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function callOpenAiChat(
  settings: ExtensionSettings,
  systemPrompt: string,
  userContent: string,
  expectJson: boolean,
  deadlineMs: number,
  signal?: AbortSignal
): Promise<ProviderResponse> {
  const endpoint = resolveOpenAiEndpoint(settings.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.apiKey.trim()) {
    headers['Authorization'] = `Bearer ${settings.apiKey.trim()}`;
  }

  const body: Record<string, unknown> = {
    model: settings.model.trim(),
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
  };

  // DeepSeek enables thinking by default. Translation uses non-thinking mode
  // to keep requests within the extension's latency budget. Do not impose
  // vendor-specific fields on arbitrary OpenAI-compatible endpoints.
  if (new URL(endpoint).origin === 'https://api.deepseek.com') {
    body.thinking = { type: 'disabled' };
  }

  if (expectJson) {
    body.response_format = { type: 'json_object' };
  }

  type OpenAiResp = {
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
  };

  let result = await fetchWithAbsoluteDeadline<OpenAiResp>(
    endpoint,
    { method: 'POST', headers, body: JSON.stringify(body) },
    deadlineMs,
    settings.apiKey,
    signal
  );

  // Fallback once without response_format under the SAME absolute deadline
  if (!result.ok && expectJson && result.status === 400 && deadlineMs - Date.now() > 500) {
    delete body.response_format;
    result = await fetchWithAbsoluteDeadline<OpenAiResp>(
      endpoint,
      { method: 'POST', headers, body: JSON.stringify(body) },
      deadlineMs,
      settings.apiKey,
      signal
    );
  }

  if (!result.ok) {
    if (result.status === 429 && result.retryAfterMs) {
      recordServiceCooldown(settings.baseUrl, result.retryAfterMs);
    }
    throw new ProviderError(
      formatSafeHttpError(result.status, result.detail, settings.apiKey, result.retryAfterMs),
      result.status,
      isRetryableStatus(result.status),
      result.retryAfterMs
    );
  }

  const choice = result.data.choices?.[0];
  const content = choice?.message?.content?.trim();
  if (!content) {
    throw new ProviderError('API 返回内容为空', 200, false);
  }
  return {
    content,
    truncated: choice?.finish_reason === 'length',
  };
}

async function callAnthropicMessages(
  settings: ExtensionSettings,
  systemPrompt: string,
  userContent: string,
  deadlineMs: number,
  signal?: AbortSignal
): Promise<ProviderResponse> {
  const endpoint = resolveAnthropicEndpoint(settings.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  if (settings.apiKey.trim()) {
    headers['x-api-key'] = settings.apiKey.trim();
  }

  const body = {
    model: settings.model.trim(),
    max_tokens: 4096,
    system: systemPrompt,
    messages: [{ role: 'user', content: userContent }],
  };

  type AnthropicResp = {
    content?: Array<{ type?: string; text?: string }>;
    stop_reason?: string;
  };

  const result = await fetchWithAbsoluteDeadline<AnthropicResp>(
    endpoint,
    { method: 'POST', headers, body: JSON.stringify(body) },
    deadlineMs,
    settings.apiKey,
    signal
  );

  if (!result.ok) {
    if (result.status === 429 && result.retryAfterMs) {
      recordServiceCooldown(settings.baseUrl, result.retryAfterMs);
    }
    throw new ProviderError(
      formatSafeHttpError(result.status, result.detail, settings.apiKey, result.retryAfterMs),
      result.status,
      isRetryableStatus(result.status),
      result.retryAfterMs
    );
  }

  const content = result.data.content
    ?.filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();

  if (!content) {
    throw new ProviderError('API 返回内容为空', 200, false);
  }
  return {
    content,
    truncated: result.data.stop_reason === 'max_tokens',
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBackoffMs(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) {
    // Honor the server-declared minimum wait time (never shorten it!)
    const jitter = Math.min(500, Math.round(retryAfterMs * (0.05 + Math.random() * 0.1)));
    return retryAfterMs + jitter;
  }
  const base = 600 * Math.pow(2, attempt);
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

export async function callLlmWithRetry(
  settings: ExtensionSettings,
  systemPrompt: string,
  userContent: string,
  expectJson: boolean,
  maxRetries = 2,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<ProviderResponse> {
  if (!settings.model.trim()) {
    throw new ProviderError('未配置模型名称，请在插件设置中填写。');
  }

  const overallBudgetMs = Math.min(MAX_RETRY_BUDGET_MS, Math.max(requestTimeoutMs, 1000));
  const overallDeadline = Date.now() + overallBudgetMs;

  let attempt = 0;
  let lastError: unknown;

  while (attempt <= maxRetries) {
    // Re-check shared service cooldown before EVERY network attempt (and again after waking)
    // so a cooldown extended by a concurrent task is strictly honored by already-waiting retries.
    while (true) {
      const existingCooldown = getServiceCooldownRemainingMs(settings.baseUrl);
      if (existingCooldown <= 0) break;
      if (existingCooldown >= overallDeadline - Date.now() - 1000) {
        const secs = Math.ceil(existingCooldown / 1000);
        throw new ProviderError(
          `接口限流冷却中，请约 ${secs} 秒后重试 (429)`,
          429,
          false,
          existingCooldown
        );
      }
      await sleep(existingCooldown);
    }

    const remainingMs = overallDeadline - Date.now();
    if (remainingMs <= 500) {
      throw lastError ?? new ProviderError('请求超出总耗时预算', undefined, false);
    }
    const attemptDeadline = Math.min(Date.now() + requestTimeoutMs, overallDeadline);

    try {
      if (settings.apiFormat === 'anthropic') {
        return await callAnthropicMessages(
          settings,
          systemPrompt,
          userContent,
          attemptDeadline
        );
      }
      return await callOpenAiChat(
        settings,
        systemPrompt,
        userContent,
        expectJson,
        attemptDeadline
      );
    } catch (err) {
      lastError = err;
      const retryable = err instanceof ProviderError && err.retryable;
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      const errRetryAfter = err instanceof ProviderError ? err.retryAfterMs : undefined;
      const sharedCooldown = getServiceCooldownRemainingMs(settings.baseUrl);
      const effectiveRetryAfter =
        errRetryAfter !== undefined || sharedCooldown > 0
          ? Math.max(errRetryAfter ?? 0, sharedCooldown)
          : undefined;
      const delayMs = computeBackoffMs(attempt, effectiveRetryAfter);
      // Never shorten a long Retry-After / shared cooldown: fail fast if wait exceeds our remaining budget
      if (Date.now() + delayMs >= overallDeadline - 1000) {
        throw err;
      }
      await sleep(delayMs);
      attempt++;
    }
  }
  throw lastError;
}

export async function translateSingleText(
  text: string,
  settings: ExtensionSettings
): Promise<ProviderResponse> {
  const systemPrompt = buildSingleSystemPrompt(
    settings.targetLang,
    settings.customPrompt
  );
  return callLlmWithRetry(settings, systemPrompt, text, false);
}

export async function translateBatchTexts(
  texts: string[],
  settings: ExtensionSettings
): Promise<{
  translations: (string | undefined)[];
  missingIndices: number[];
  truncated: boolean;
}> {
  const payload: Record<string, string> = {};
  texts.forEach((text, idx) => {
    payload[String(idx)] = text;
  });

  const systemPrompt = buildBatchSystemPrompt(
    settings.targetLang,
    settings.customPrompt
  );
  const resp = await callLlmWithRetry(
    settings,
    systemPrompt,
    JSON.stringify(payload),
    true
  );
  const parsed = parseBatchJsonResponse(resp.content, texts.length);
  return { ...parsed, truncated: resp.truncated };
}

export async function testProviderConnection(
  settings: ExtensionSettings
): Promise<TestConnectionResponse> {
  const start = Date.now();
  try {
    const resp = await translateSingleText(
      'Hello! The translation API connection is working smoothly.',
      settings
    );
    return {
      ok: true,
      sample: resp.content,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
