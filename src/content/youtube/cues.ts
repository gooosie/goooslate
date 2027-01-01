/** Times use the same millisecond clock as YouTube's JSON3 caption events. */
export interface Cue {
  start: number;
  end: number;
  text: string;
}

interface CaptionSegment {
  utf8?: string;
  tOffsetMs?: number;
}

interface CaptionEvent {
  tStartMs?: number;
  dDurationMs?: number;
  segs?: CaptionSegment[];
}

const CJK_WIDE_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF\u3040-\u30FF\uAC00-\uD7AF]/;
const ABBREV_RE = /\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|no|vol|eg|ie|e\.g|i\.e)$/i;
const SINGLE_INITIAL_RE = /(?:^|[\s(])[A-Z]$/;

const MAX_ASR_VISUAL_LEN = 72;
const CLAUSE_BREAK_VISUAL_LEN = 34;
const MAX_ASR_DURATION_MS = 5200;
const MAX_ASR_MERGE_GAP_MS = 350;
const INTERNAL_PAUSE_SPLIT_MS = 1200;

function visualLength(text: string): number {
  let len = 0;
  for (const ch of text) {
    len += CJK_WIDE_RE.test(ch) ? 2 : 1;
  }
  return len;
}

function isSentenceEnd(raw: string): boolean {
  const text = raw.trimEnd();
  const match = text.match(/([.!?。！？])["'”’)\]]*$/u);
  if (!match) return false;
  if (match[1] !== '.') return true;
  const beforeDot = text.slice(0, match.index);
  if (beforeDot.endsWith('.')) return false;
  if (ABBREV_RE.test(beforeDot) || SINGLE_INITIAL_RE.test(beforeDot)) return false;
  return true;
}

function isClauseEnd(raw: string): boolean {
  return /[,;:，；：—–]["'”’)\]]*$/u.test(raw.trimEnd());
}

function isTightJoin(left: string, right: string): boolean {
  return (
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(left) ||
    /^[.,!?:;，。！？、)\]}”’]/.test(right) ||
    /^'[a-z]/i.test(right)
  );
}

function joinFragments(left: string, right: string): string {
  return left + (isTightJoin(left, right) ? '' : ' ') + right;
}

interface Word extends Cue {
  space: boolean;
  lineStart: boolean;
  pause: boolean;
  width: number;
}

// YouTube's scrolling rows are presentation units. Keep their word clocks,
// including when a sentence begins part way through a row.
function appendWords(words: Word[], segs: CaptionSegment[], start: number, end: number) {
  let raw = '';
  const offsets = new Map<number, number>();
  for (const seg of segs) {
    if (typeof seg?.utf8 !== 'string') continue;
    const offset = seg.tOffsetMs;
    const first = seg.utf8.search(/\S/);
    if (first >= 0 && typeof offset === 'number' && Number.isFinite(offset) &&
        offset >= 0 && start + offset < end) {
      offsets.set(raw.length + first, start + offset);
    }
    raw += seg.utf8;
  }

  // Keep identifiers, numbers and contractions intact. CJK can wrap without
  // spaces. Closing punctuation belongs to the preceding word.
  const tokens = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][，。！？、；：”’」』）]*|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}!?。！？]+[!?。！？]*["'”’)\]]*|[!?。！？]+/gu;
  const first = words.length;
  let anchor = first;
  let width = 0;
  const finishSpan = (until: number) => {
    const from = words[anchor].start;
    let consumed = 0;
    for (let i = anchor; i < words.length; i++) {
      const word = words[i];
      word.start = i === anchor ? from : words[i - 1].end;
      consumed += word.width;
      word.end = from + (until - from) * (consumed / width);
    }
    anchor = words.length;
    width = 0;
  };

  for (const match of raw.matchAll(tokens)) {
    const pos = match.index!;
    const text = match[0];
    const lineStart = words.length === first;
    const prev = words.at(-1);
    const space = !!prev && (lineStart ? !isTightJoin(prev.text, text) : /\s/.test(raw[pos - 1]));
    const time = offsets.get(pos);
    let pause = false;
    if (!lineStart && time !== undefined && time > words[anchor].start) {
      // A long interval covering several untimed words isn't a speech pause.
      pause = words.length === anchor + 1 && time - words[anchor].start >= INTERNAL_PAUSE_SPLIT_MS;
      finishSpan(time);
    }
    const wordWidth = visualLength(text);
    words.push({ text, space, width: wordWidth, lineStart, pause, start: time ?? start, end });
    width += wordWidth;
  }
  if (width) finishSpan(end);
}

const HANGING_WORDS = new Set((
  'a an the my your our their his its this these those some any each such another many little ' +
  "i you we they he she it i'm we're i'll we'll it's that's you're there's let's " +
  'to of for in on with from at by over into about through between than as unless if when while ' +
  'and or but so because that what which who how why is are was were will would can could should ' +
  'have has very semi uh um 把 的 和 在 与 是'
).split(' '));
const CLAUSE_START = /^(?:and|but|because|unless|while|whereas|although|then|so|now|okay|ok|if|when|instead|however|let's)$/i;

function breakCost(left: Word, right: Word, previous?: Word): number {
  if (isClauseEnd(left.text)) return -18;
  if (/^[,.:;!?)，。！？、；：”’]/.test(right.text)) return 50;
  if (/^(?:unless|although|because)$/i.test(left.text)) return 60;
  if (HANGING_WORDS.has(left.text.toLowerCase()) || /[-–]$/.test(left.text)) return 32;
  if (/^(?:up|out|off|down)$/i.test(left.text) && /^(?:this|that|the|a|some)$/i.test(right.text)) return 15;
  if (CLAUSE_START.test(right.text)) return -16;
  if (/^(?:i|we|you|they|he|she|i'm|we're|we'll|i'll)$/i.test(right.text)) return -7;
  if (previous && /^(?:at|a|little)$/i.test(previous.text) && /^(?:least|lot|few|bit)$/i.test(left.text)) return 12;
  if (right.lineStart) return -2;
  return 0;
}

// Minimize awkward cuts over a whole spoken phrase. The inner search stops
// at the screen/time limits, so a long unpunctuated talk stays inexpensive.
function wrapPhrase(words: Word[], first: number, end: number, cues: Cue[]) {
  const count = end - first;
  const cost = new Float64Array(count + 1);
  const next = new Uint32Array(count);
  for (let i = count - 1; i >= 0; i--) {
    cost[i] = Infinity;
    // This cost belongs to the cut before i, regardless of where the cue ends.
    const boundary = i === 0 ? 0 : breakCost(words[first + i - 1], words[first + i], words[first + i - 2]);
    let width = 0;
    for (let j = i; j < count; j++) {
      const word = words[first + j];
      width += word.width + Number(j > i && word.space);
      const duration = word.end - words[first + i].start;
      // A single long identifier is preferable to dropping or splitting it.
      if (j > i && (duration > MAX_ASR_DURATION_MS || width > MAX_ASR_VISUAL_LEN)) break;
      // Prefer about 48 visual units and avoid flashing very brief fragments.
      const short = Math.max(0, 1100 - duration) / 40;
      const score = cost[j + 1] + 11 + (width - 48) ** 2 / 90 + short + boundary;
      if (score < cost[i]) {
        cost[i] = score;
        next[i] = j + 1;
      }
    }
  }
  for (let i = 0; i < count; i = next[i]) {
    let text = words[first + i].text;
    for (let j = i + 1; j < next[i]; j++) {
      const word = words[first + j];
      text += (word.space ? ' ' : '') + word.text;
    }
    cues.push({ start: words[first + i].start, end: words[first + next[i] - 1].end, text });
  }
}

function groupWords(words: Word[]): Cue[] {
  const cues: Cue[] = [];
  let first = 0;
  let width = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = words[i + 1];
    width += word.width + Number(i > first && word.space);
    // Offsets measure onset-to-onset, so a drawn-out connector can look like
    // a pause. Allow rebalancing there, but never bridge a real silent gap.
    const pause = next?.pause && !HANGING_WORDS.has(word.text.toLowerCase());
    if (!next || pause || next.start - word.end > MAX_ASR_MERGE_GAP_MS ||
        isSentenceEnd(word.text) || (isClauseEnd(word.text) && width >= CLAUSE_BREAK_VISUAL_LEN)) {
      wrapPhrase(words, first, i + 1, cues);
      first = i + 1;
      width = 0;
    }
  }
  return cues;
}

export function parseCaptions(data: { events?: CaptionEvent[] }, automatic: boolean): Cue[] {
  if (!Array.isArray(data?.events)) return [];
  const rawEvents: { start: number; end: number; segs: CaptionSegment[]; text: string }[] = [];
  for (const event of data.events) {
    const start = event?.tStartMs;
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0 ||
        !Array.isArray(event.segs)) continue;
    // ASR uses separate word offsets within a line and standalone newline events
    // to scroll its two-line window. Only text-bearing events start a new cue.
    const text = event.segs.map(s => typeof s?.utf8 === 'string' ? s.utf8 : '')
      .join('').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const duration = event.dDurationMs;
    const end = start + (duration && Number.isFinite(duration) && duration > 0 ? duration : 3000);
    const prev = rawEvents.at(-1);
    if (prev && start < prev.start) continue;
    if (prev && start === prev.start) {
      const sep: CaptionSegment[] = isTightJoin(prev.text, text) ? [] : [{ utf8: ' ' }];
      prev.text = joinFragments(prev.text, text);
      prev.segs = [...prev.segs, ...sep, ...event.segs];
      prev.end = Math.max(prev.end, end);
    } else {
      // Overlapping ASR durations describe how long a line stays in the
      // rolling window, not how long it should cover the following line.
      if (prev) prev.end = Math.min(prev.end, start);
      rawEvents.push({ start, end, segs: event.segs, text });
    }
  }
  if (!automatic) {
    return rawEvents.map(({ start, end, text }) => ({ start, end, text }));
  }

  const words: Word[] = [];
  for (const event of rawEvents) {
    appendWords(words, event.segs, event.start, event.end);
  }
  return groupWords(words);
}

/** First current or future cue, including when seeking through a silent gap. */
export function cueIndex(cues: Cue[], time: number): number {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].end <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
