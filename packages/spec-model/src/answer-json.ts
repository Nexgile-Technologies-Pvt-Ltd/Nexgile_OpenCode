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
