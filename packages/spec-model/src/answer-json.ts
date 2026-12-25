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

const FENCED = /```(?:json)?[^\S\n]*\n?([\s\S]*?)(?<=[}\]\n][^\S\n]*)```/gi;

/** The blocks of an answer, the last one first: it is the one an agent means. */
export function answerJsonBlocks(text: string): AnswerJsonBlock[] {
  return [...text.matchAll(FENCED)].map((m) => ({ json: m[1]!.trim(), start: m.index, end: m.index + m[0].length })).reverse();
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
