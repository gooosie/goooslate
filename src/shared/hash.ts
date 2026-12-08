/**
 * Fast, deterministic dual-32bit FNV-1a hash (returns 16 hex chars)
 * suitable for translation cache keys without async SubtleCrypto overhead.
 */
export function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function normalizeBaseUrlIdentity(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) return 'none';
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin.toLowerCase()}${cleanPath}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

export function buildCacheKey(
  text: string,
  targetLang: string,
  apiFormat: string,
  model: string,
  customPrompt: string,
  baseUrl = ''
): string {
  const promptSig = customPrompt.trim() ? hashString(customPrompt.trim()) : 'default';
  const serviceSig = hashString(normalizeBaseUrlIdentity(baseUrl));
  return `v2:${targetLang}:${apiFormat}:${serviceSig}:${model}:${promptSig}:${hashString(text)}`;
}
