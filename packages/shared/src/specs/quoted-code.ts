/**
 * Code that an answer of Ask the agent shows in a code block beside a link to its file (`[code:acme/app/src/lock.ts:12]`),
 * compared with that file. A model that writes thirty lines of a schema from what it read minutes before gets most of
 * them right and some of them wrong, and nobody sees which: the link beside them makes all of them look checked.
 *
 * - `quotedCode` finds the blocks and the files each may be from: the code links in the paragraph above the block, else
 *   those in the paragraph right below it.
 * - `compareQuoted` says how many of a block's lines the file has. White space does not count, so a line that was
 *   indented anew or joined from two is still the file's; `…` and `...` stand for what was left out; a line that is only
 *   a comment, or only brackets, is not compared.
 * - Only a block that is mostly the file's own text is a quote with mistakes (`QUOTE_LINES_MIN`, `QUOTE_SHARE_MIN`). A
 *   block with less of it is a proposal or a sketch, which no file has: nothing is said about it.
 *
 * Pure, browser-safe: the runner reads the files (packages/server-core/src/handlers/rpc/quoted-code.ts).
 */
import { parseAgentChatCitations } from './agent-chat-prompt.ts';

export interface QuotedCodeSource {
  marker: string;
  /** As the marker has it: `<owner>/<repo>`, with `@<release>` for the code of a release. */
  repository: string;
  path: string;
}

export interface QuotedCode {
  lines: string[];
  sources: QuotedCodeSource[];
}

/** What of a block its file does not have: of how many lines that were compared, how many, and the first of them. */
export interface QuotedCodeDifference {
  marker: string;
  lines: number;
  missing: number;
  examples: string[];
}

/** Blocks of an answer that are compared, lines of one, files one may be from. */
export const QUOTED_CODE_LIMITS = { blocks: 20, lines: 400, sources: 4, examples: 5, exampleChars: 200 } as const;
/** A block is a quote when the file has at least so many of its lines, and at least this share of them. */
export const QUOTE_LINES_MIN = 3;
export const QUOTE_SHARE_MIN = 0.6;

const FENCE = /^\s{0,12}(`{3,}|~{3,})\s*([^\s`]*)/;
/** Not code of a file as it is: a diagram, a change, what a program printed. */
const OTHER_BLOCKS = new Set(['mermaid', 'diff', 'patch', 'text', 'txt', 'console', 'output', 'markdown', 'md']);

const codeSources = (paragraph: string): QuotedCodeSource[] =>
  parseAgentChatCitations(paragraph)
    .flatMap((c) => (c.kind === 'code' && !('invalid' in c) ? [{ marker: c.marker, repository: c.repository, path: c.path }] : []))
    .slice(-QUOTED_CODE_LIMITS.sources);

/** The code blocks of an answer that stand beside a link to a file, in order. */
export function quotedCode(answer: string): QuotedCode[] {
  const lines = answer.replace(/\r\n?/g, '\n').split('\n');
  const blocks: { from: number; to: number; language: string; body: string[] }[] = [];
  /** 1 for each line of a block. */
  const ofBlocks = new Uint8Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i]!);
    if (!open) continue;
    const fence = open[1]!;
    let end = i + 1;
    while (end < lines.length && !(lines[end]!.trim().startsWith(fence) && /^[`~]+$/.test(lines[end]!.trim()))) end++;
    blocks.push({ from: i, to: end, language: open[2]!.toLowerCase(), body: lines.slice(i + 1, end) });
    ofBlocks.fill(1, i, end + 1);
    i = end;
  }
  const inBlock = (n: number) => ofBlocks[n] === 1;
  /** The lines from `start` on, in one direction, up to the next empty line, heading or block. */
  const paragraph = (start: number, step: 1 | -1): string => {
    let n = start;
    while (lines[n] !== undefined && lines[n]!.trim() === '') n += step;
    const found: string[] = [];
    for (; lines[n] !== undefined && lines[n]!.trim() !== '' && !inBlock(n); n += step) {
      found.push(lines[n]!);
      if (/^ {0,3}#{1,6}\s/.test(lines[n]!)) break;
    }
    return (step === 1 ? found : found.reverse()).join('\n');
  };
  const quoted: QuotedCode[] = [];
  for (const b of blocks) {
    if (quoted.length >= QUOTED_CODE_LIMITS.blocks || OTHER_BLOCKS.has(b.language) || b.body.length > QUOTED_CODE_LIMITS.lines) continue;
    const above = codeSources(paragraph(b.from - 1, -1));
    const sources = above.length > 0 ? above : codeSources(paragraph(b.to + 1, 1));
    if (sources.length > 0) quoted.push({ lines: b.body, sources });
  }
  return quoted;
}

const COMMENT_ONLY = /^(?:\/\/|\/\*|\*|#(?!\[|include|define|if|else|endif|pragma|region)|--|<!--|;|%|'\s|\{-)/;
/** The number of the line, as some answers write it in front: `316: ` or `316 | `. */
const LINE_NUMBER = /^\s*\d{1,7}\s*[:|│]\s?/;
const TRAILING_COMMENT = /(?<!\s)\s+(?:\/\/|#|--|\/\*|<!--).*$/;
const LEFT_OUT = /…|\.{3,}/;
const bare = (text: string): string => text.replace(/\s+/g, '');
const hasWord = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/** The pieces of a line that a file has to have, without white space; none for one that says nothing about it. */
function piecesOf(line: string): string[] {
  const trimmed = line.trim();
  if (!hasWord(trimmed) || COMMENT_ONLY.test(trimmed)) return [];
  return trimmed.split(LEFT_OUT).map(bare).filter(hasWord);
}

/** Compares a block with the text of its file; null when it is no quote of it (or every line is there: `missing` 0). */
export function compareQuoted(block: readonly string[], file: string): Omit<QuotedCodeDifference, 'marker'> | null {
  const text = bare(file);
  let compared = 0;
  const missing: string[] = [];
  const numbered = block.filter((l) => LINE_NUMBER.test(l)).length > block.length / 2;
  for (const written of block) {
    const line = numbered ? written.replace(LINE_NUMBER, '') : written;
    const pieces = piecesOf(line);
    if (pieces.length === 0) continue;
    compared++;
    if (pieces.every((p) => text.includes(p))) continue;
    // a remark that the answer wrote behind a line of the file is no part of the line
    const said = piecesOf(line.replace(TRAILING_COMMENT, ''));
    if (said.length > 0 && said.every((p) => text.includes(p))) continue;
    missing.push(line.trim());
  }
  const there = compared - missing.length;
  if (there < QUOTE_LINES_MIN || there < compared * QUOTE_SHARE_MIN) return null;
  return { lines: compared, missing: missing.length, examples: missing.slice(0, QUOTED_CODE_LIMITS.examples).map((l) => (l.length > QUOTED_CODE_LIMITS.exampleChars ? `${l.slice(0, QUOTED_CODE_LIMITS.exampleChars - 1)}…` : l)) };
}
