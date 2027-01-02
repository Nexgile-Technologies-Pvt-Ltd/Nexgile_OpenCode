/**
 * TRC-1: the sentences of a file's text that a person can choose from when they name it as the source of a requirement
 * (`Add source`): each sentence, list item and table row on its own, with the headings above it, in the file's order.
 *
 * A sentence that a file breaks over lines is one piece, a heading is one too, and what cannot be a source (fewer
 * letters than `SOURCE_QUOTE_MIN_SIGNS`, the lines of a table's frame, a code fence) is left out. A sentence longer than
 * a source may be is cut between two words. Every piece is found again by `quoteIndex` in the same text, since it is
 * that function's answer. Pure and browser-safe.
 */
import { quoteIndex, quoteProblem, SOURCE_QUOTE_MAX_CHARS, type QuotePassage } from './quote-find.ts';

export interface QuotePiece {
  /** The words, as the source would keep them. */
  text: string;
  headingPath: string[];
}

const ITEM = /^\s*(?:[-*+]|\p{N}{1,4}[.)])\s+/u;
const ROW = /^\s*\|/;
const FRAME = /^[\s|:=+\-_*]+$/;
const FENCE = /^\s*(?:```|~~~)/;
/** A line with a wide gap inside it: the row of a table as a PDF has it, `REQ-001   The supplier must deliver.   must`. */
const CELLS = /\S {3,}\S/;
/** Whether such a line begins a row: `on time.   must` ends the one above. */
const beginsRow = (line: string) => CELLS.test(line) && !/^\s*\p{Ll}/u.test(line);
/** A piece this short joins the one after it: the end of `Art.` or `No.` is not the end of a sentence. */
const SHORT_CHARS = 12;

/** The lines of a text that belong together: a paragraph, a list item or a row of a PDF with its wrapped lines, one table row, one line of code. */
export function textBlocks(text: string): string[] {
  const out: string[] = [];
  let open: string[] = [];
  let code = false;
  const close = () => {
    if (open.length > 0) out.push(open.join('\n'));
    open = [];
  };
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) {
      close();
      code = !code;
    } else if (!line.trim() || FRAME.test(line)) close();
    else if (code || ROW.test(line)) {
      close();
      out.push(line);
    } else {
      if (ITEM.test(line) || beginsRow(line)) close();
      open.push(line);
    }
  }
  close();
  return out;
}

/** The sentences of a block; one that ends at once (`Art.`) goes on with the next. */
function sentencesOf(block: string, segmenter: Intl.Segmenter): string[] {
  if (ROW.test(block)) return [block];
  const marker = ITEM.exec(block)?.[0] ?? '';
  const out: string[] = [];
  let open = '';
  // a line end inside a sentence is a space here, so that it ends none; both have one length, so the text can be cut by it
  const text = block.slice(marker.length);
  for (const { index, segment } of segmenter.segment(text.replace(/\n/g, ' '))) {
    open += text.slice(index, index + segment.length);
    if (Array.from(open.trim()).length < SHORT_CHARS) continue;
    out.push(open);
    open = '';
  }
  if (open.trim()) out.length > 0 ? (out[out.length - 1] += open) : out.push(open);
  return out;
}

/** Every sentence, list item and table row of a text, in its order, as the text writes them. */
export function sentencePieces(text: string): string[] {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  return textBlocks(text).flatMap((block) => sentencesOf(block, segmenter).map((piece) => piece.trim()));
}

/** TRC-6: the whole sentences, list items or table rows of `text` that the words from `from` to `to` stand in. */
export function wholeSentences(text: string, from: number, to: number): { from: number; to: number } {
  let start = from;
  let end = to;
  let at = 0;
  for (const piece of sentencePieces(text)) {
    const begins = text.indexOf(piece, at);
    if (begins === -1) continue;
    at = begins + piece.length;
    if (begins <= from && from < at) start = begins;
    if (begins < to && to <= at) end = at;
    if (begins >= to) break;
  }
  return { from: start, to: end };
}

/** A text no longer than a source may be, cut between two words where it is. */
function cut(text: string): string[] {
  const out: string[] = [];
  let rest = Array.from(text.trim());
  while (rest.length > SOURCE_QUOTE_MAX_CHARS) {
    let at = SOURCE_QUOTE_MAX_CHARS;
    while (at > SOURCE_QUOTE_MAX_CHARS / 2 && !/\s/.test(rest[at]!)) at--;
    if (!/\s/.test(rest[at]!)) at = SOURCE_QUOTE_MAX_CHARS;
    out.push(rest.slice(0, at).join(''));
    rest = Array.from(rest.slice(at).join('').trim());
  }
  if (rest.length > 0) out.push(rest.join(''));
  return out;
}

/** A text as a search compares it: capitals, accents, soft hyphens and the width of letters make no difference. */
const plain = (text: string) =>
  text
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
/** The same with a word joined that the file breaks over two lines. */
const joined = (text: string) => plain(text.replace(/(?<=\p{L})-[^\S\n]*\n\s*(?=\p{L})/gu, ''));

export interface QuotePieces {
  items: QuotePiece[];
  /** There are more than were asked for. */
  more: boolean;
}

/** The pieces that hold every word of `query` (all of them without one), at most `limit`, each once. */
export function quotePieces(passages: readonly QuotePassage[], opts: { query?: string | undefined; limit: number }): QuotePieces {
  const words = plain(opts.query ?? '').split(' ').filter(Boolean);
  const holds = (text: string) => words.length === 0 || [joined(text), plain(text)].some((held) => words.every((w) => held.includes(w)));
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
  const seen = new Set<string>();
  const items: QuotePiece[] = [];
  for (const passage of passages) {
    if (!holds(passage.text)) continue;
    const index = quoteIndex([passage]);
    for (const block of textBlocks(passage.text)) {
      for (const piece of sentencesOf(block, segmenter).flatMap(cut)) {
        if (!holds(piece) || quoteProblem(piece) !== null) continue;
        const found = index.find(piece);
        if (typeof found === 'string' || seen.has(found.exact)) continue;
        if (items.length >= opts.limit) return { items, more: true };
        seen.add(found.exact);
        items.push({ text: found.exact, headingPath: found.headingPath });
      }
    }
  }
  return { items, more: false };
}
