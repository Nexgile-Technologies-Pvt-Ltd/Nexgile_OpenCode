/**
 * The fenced JSON of an agent's answer (```json or ```). A closing fence ends a line of its own or follows the JSON's
 * last bracket. A fence inside a string (`"markdown": "Send:\n```json\n{}\n```"`, where the line breaks are written
 * `\n`) is a part of the JSON and ends nothing: an answer that holds a passage with a code block is read whole. Pure.
 */
export interface AnswerJsonBlock {
  json: string;
  /** Where the block stands in the answer, its fences included. */
  start: number;
  end: number;
}

const OPENS = /```(?:json)?[^\S\n]*\n?/giy;

/** Where a closing fence may stand: behind a line break or a bracket, spaces between them aside. */
function closingFences(text: string): number[] {
  const out: number[] = [];
  for (let at = text.indexOf('```'); at !== -1; ) {
    let before = at;
    while (before > 0 && /[^\S\n]/.test(text[before - 1]!)) before--;
    if (before > 0 && '}]\n'.includes(text[before - 1]!)) out.push(at);
    while (text[at] === '`') at++;
    at = text.indexOf('```', at);
  }
  return out;
}

/** The blocks of an answer, the last one first: it is the one an agent means. */
export function answerJsonBlocks(text: string): AnswerJsonBlock[] {
  const closing = closingFences(text);
  const out: AnswerJsonBlock[] = [];
  let next = 0;
  for (let start = text.indexOf('```'); start !== -1; ) {
    OPENS.lastIndex = start;
    OPENS.exec(text);
    const from = OPENS.lastIndex;
    while (next < closing.length && closing[next]! < from) next++;
    const close = closing[next];
    // what does not end here ends nowhere behind it
    if (close === undefined) break;
    out.push({ json: text.slice(from, close).trim(), start, end: close + 3 });
    start = text.indexOf('```', close + 3);
  }
  return out.reverse();
}

/**
 * The JSON texts of an answer that may hold an object with `key`, the last one first. Without a fence it is the part from
 * the first brace to the last, when it names `key`.
 */
export function answerJson(text: string, key: string): string[] {
  const blocks = answerJsonBlocks(text).map((b) => b.json);
  if (blocks.length > 0) return blocks;
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  const bare = from >= 0 && to > from ? text.slice(from, to + 1) : '';
  return bare.includes(`"${key}"`) ? [bare] : [];
}

/** Where the bracket at `start` closes; -1: nowhere. Brackets in a text count for nothing. No text goes over the end of a line, so one whose quote is missing ends there. */
function closeOf(json: string, start: number): number {
  let depth = 0;
  let inText = false;
  for (let i = start; i < json.length; i++) {
    const c = json[i]!;
    if (inText) {
      if (c === '\\') i++;
      else if (c === '"' || c === '\n') inText = false;
    } else if (c === '"') inText = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i;
  }
  return -1;
}

const TEXT = /"(?:[^"\\\n]|\\.)*"/y;

/**
 * The lists of an answer with a slip in it (one bracket too many, a colon or a quote that is missing), entry by entry: what cannot be read is
 * left out, and since every caller asks for what is missing, nothing is lost by that. Null when more than a tenth cannot be read, or when
 * the answer stops in the middle.
 */
export function listsIn(json: string, keys: readonly string[]): Record<string, unknown> | null {
  if (!/\]\s*\}+\s*$/.test(json)) return null;
  const out: Record<string, unknown[]> = {};
  let [read, lost] = [0, 0];
  for (const key of keys) {
    const at = new RegExp(`(?<!\\\\)"${key}"\\s*:\\s*\\[`).exec(json);
    if (!at) continue;
    const list: unknown[] = (out[key] = []);
    for (let i = at.index + at[0].length; i < json.length && json[i] !== ']'; i++) {
      TEXT.lastIndex = i;
      const word = TEXT.exec(json);
      if (!word && json[i] !== '{') continue;
      let end = word ? TEXT.lastIndex - 1 : closeOf(json, i);
      try {
        list.push(JSON.parse(json.slice(i, end + 1)));
        read++;
      } catch {
        lost++;
        // what is broken may seem to close far behind its end: the next entry begins with the same key
        const first = /^\{\s*("[^"\n]*"\s*:)/.exec(json.slice(i, i + 200))?.[1];
        const next = first === undefined ? -1 : json.indexOf(first, i + first.length + 1);
        const begins = next < 0 ? -1 : json.lastIndexOf('{', next);
        if (begins > i && json.slice(begins + 1, next).trim() === '') end = begins - 1;
        if (end < 0) return null;
      }
      i = end;
    }
  }
  return read === 0 || lost > Math.max(1, read / 10) ? null : out;
}
