/**
 * SCP-1: the demands of a tender, a contract or a regulation (docs/specs/demands.md).
 *
 * - `demandSections` cuts a file's text into sections that are read one at a time, each with the places that look like a
 *   demand. Whoever reads the file (the agent, or a person) is measured against them: a section with 14 demands and 15
 *   places shows that one may be missed.
 * - `demandPlaces` finds those places: a row of a table with a number, a paragraph or a list item with "shall", "must" or
 *   "should" in the five writing languages or in Chinese, a line with a number such as `3.2.1` or `REQ-012`.
 * - `compareDemands` tells what changed between two versions of the source, by number and text.
 *
 * Everything here reads text only: a place is never an instruction, whatever it says. Pure and browser-safe.
 */
import { demandKindOf, isKindWord, isMark, kindInCell } from './demand-words.ts';
import { ruleSimilarity } from './feature-rules.ts';
import { quoteIndex, quoteKey, type QuotePassage, type QuoteProblem } from './quote-find.ts';
import { withoutEnd } from './text-ends.ts';

/** What the source asks for. `information` is something to know, not to do. */
export type DemandKind = 'must' | 'should' | 'information';

/** Characters a section has at most; a longer one is cut between two paragraphs or rows. */
export const DEMAND_SECTION_MAX_CHARS = 8_000;
/** Short sections of one chapter are read together, up to this many characters. */
const JOINED_CHARS = 4_000;
/** The longest demand; the longest number. */
export const DEMAND_TEXT_MAX_CHARS = 4_000;
export const DEMAND_NUMBER_MAX_CHARS = 60;

/** A piece of a file's text as the knowledge module has it: the headings that are new before it, and its text. */
export interface DemandSourcePiece {
  headingPath: readonly string[];
  headings: ReadonlyArray<{ depth: number; text: string }>;
  text: string;
}

/** A place of a text that looks like a demand. */
export interface DemandPlace {
  /** As the source writes it, or the number of the heading it stands under; null when it has none. */
  number: string | null;
  text: string;
  kind: DemandKind;
  /** The row of the sheet, for a file that was a table. */
  row: number | null;
}

export interface DemandSection {
  /** The headings all of its text stands under. */
  headingPath: string[];
  /** Its first and its last heading, for a person to find it; empty in a file without headings. */
  title: string;
  /** The text with its headings, as it is read and quoted. */
  text: string;
  places: DemandPlace[];
}

// ── what a line says ────────────────────────────────────────────────────────

/** `3.2.1`, `REQ-012`, `Requirement 3`, `Art. 5`, `A.1.4`, `§ 5`, `(b)`, `iv)` at the start of a line; French has a space before the colon. */
const NUMBER = /^\[?((?:(?:Art|Nr|N[o\u00ba\u00b0]|N\u00fam|Kap|Ziff|Anf|Cap|Ch|Cl|Sec|Pos|Req|R[e\u00e9]f|Exig|Pt)\. ?|(?:(?!\p{Script=Han})\p{L}){1,12}[-_ .]?)?\d+(?:[.\-/]\d+)*(?:\.?\p{Ll}(?![\p{L}\p{N}]))?|\p{Lu}{1,6}(?:[-.]\p{Lu}{1,6})*(?:[-.]\d+)+(?:\.\d+)*|§ ?\d+\p{Ll}?(?: Abs\. ?\d+)?|\([\p{L}\p{N}]{1,5}\)|(?:[ivxl]{1,6}|\p{Ll})\))\]?([.:)]?)(?:\s+[-\u2013\u2014]|\s+(:))?\s+(?=\S)/u;
/** The same as Chinese writes it, often without a space after it: `第三条`, `条款 3.2`, `（一）`, `一、`, `3、`, `3．`, `2.1系统`. */
const HAN_DIGITS = '[\\d〇零一二三四五六七八九十百]{1,5}';
const WIDE_NUMBER = new RegExp(
  `^((?:第 ?${HAN_DIGITS}(?:[.．]\\d+)* ?[章节節条條款项項](?![件例约約目])|(?:需求|要求|条款|條款|条目) ?\\d+(?:[.．-]\\d+)*|[（(]${HAN_DIGITS}[）)]|${HAN_DIGITS}(?=、)|\\d+(?:[.．]\\d+)+(?=[、 \\p{Script=Han}])|\\d{1,3}(?=．(?!\\d))))[、：:．.]?\\s*(?=\\S)`,
  'u',
);
const DATE = /^\d{1,2}[./-]\d{1,2}[./-](?:\d{2}|\d{4})$/;
/** What follows an amount, not a number: `99.9 %`, `1.5 GB`, `500.00 元`. */
const UNIT = /^(?:[%‰€$£]|元|[万萬](?!能)|[亿億]|倍|天(?!气|氣|然)|个月|個月|个工作日|個工作日|小[时時]|分[钟鐘]|秒|米|公里|千克|吨|(?:[KMGT]i?B|[KMG]?bit|GHz|MHz|k?W|k?V|ms|min|km|cm|mm|kg|EUR|USD|days?|hours?|minutes?|seconds?|Tage?n?|Stunden?|Minuten?|Sekunden?|(?:Arbeits|Werk|Kalender)tagen?|Wochen?|Monate?n?|Jahre?n?|Prozent|Euro|Mal|(?:(?:Benutzer|Nutzer|Anwender)(?:innen)?|Personen|Mitarbeiter|Mitarbeitende|Arbeitsplätze|Exemplare|Kopien|Stück)(?= (?!und |sowie )\p{Ll}))(?![\p{L}\p{N}]))/u;
/** `1. März 2027`: a day, not the first demand of a list. */
const MONTH = /^(?:Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?![\p{L}])/u;
/** A number that is a name of its own in the document: `3.2.1`, `REQ-12`; not `3.` or `(b)`, which every list has. */
const OWN_NUMBER = /^(?=.*\d)(?=.*\p{L}|\d+[.\-/]\d+).*$/u;
/** The number of a whole document or a month, as in its title: `Tender 2027-04`, `2027/12`; not `REQ-2027-04`. */
const YEAR_NUMBER = /^(?:\p{L}+[ .])?(?:19|20)\d{2}(?:[-/.]\d{1,4})*$/u;

/** Markdown's marks around a line, and what it escapes, gone. */
const plain = (line: string) =>
  line
    .replace(/^\s{0,12}(?:[-*+]\s+(?:\[[ xX]\]\s+)?|>\s?)+/, '')
    .replace(/\\([^\p{L}\p{N}\s])/gu, '$1')
    .replace(/\*{2,3}|(?<![\p{L}\p{N}])_{1,2}(?=\S)|(?<=\S)_{1,2}(?![\p{L}\p{N}])|`/gu, '')
    .trim();

/** A line's number and the rest of it; a number needs a mark after it, a capital, or parts of its own: "14 days after" has none. */
export function splitDemandNumber(line: string): { number: string | null; text: string } {
  const text = plain(line);
  const wide = WIDE_NUMBER.exec(text);
  const after = wide === null ? '' : text.slice(wide[0].length);
  // "3.2 Sign in" is a number for the rules below; "第三条 The supplier shall" is one whatever follows
  const isWide = wide !== null && /\p{Script=Han}/u.test(wide[1]! + after);
  if (isWide && !UNIT.test(after) && !DATE.test(wide[1]!) && !YEAR_NUMBER.test(wide[1]!)) return { number: wide[1]!, text: after };
  const found = NUMBER.exec(text);
  if (!found) return { number: null, text };
  const [all, number, mark, colon] = found as unknown as [string, string, string, string | undefined];
  const rest = text.slice(all.length);
  const isMarked = mark !== '' || colon !== undefined || /[)\]§]|\d[.\-/]\d/.test(all) || /^["'\u201C\u201E\u00AB]?\p{Lu}/u.test(rest);
  // "Phase 2 The supplier" is a number with its word, "In 2027 The" is not worth a rule of its own
  if (!isMarked || UNIT.test(rest) || (/^\d{1,2}$/.test(number) && MONTH.test(rest)) || DATE.test(number) || number.length > DEMAND_NUMBER_MAX_CHARS) return { number: null, text };
  return { number, text: rest };
}

// ── tables ──────────────────────────────────────────────────────────────────

const RULE = /^\s*(?:\|\s*)?:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/;
/** What the converter calls the column with the number of the sheet's row; it says beside a heading or a row that Excel hides it. */
const ROW_HEADING = /^Row(?: \([^()]*hidden\))?$/;
const ROW_CELL = /^(\d+)(?: \(hidden\))?$/;
const rowOf = (cell: string | undefined): number | null => {
  const found = ROW_CELL.exec(cell?.trim() ?? '');
  return found ? Number(found[1]) : null;
};

/** The cells of a table's row, without their bars. */
export function tableCells(line: string): string[] {
  const inside = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return inside.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, ' ').trim());
}

const NUMBER_HEADING = /^(?:(?:需求|要求|条款|條款|条目|控制项)?(?:编号|編號|序号|序號|号|號)|(?:req(?:uirement)?|demand|item|clause|control|anforderungs?|lfd|exigence|requisito)?[\s.\-_]*(?:no|nr|nº|n°|n|num|number|nummer|numéro|número|id|ref|reference|referenz|référence|referencia|pos|position|ziffer|key|code)\.?|#|item|clause|control)$/i;
const TEXT_HEADING = /require|demand|descri|obligation|clause text|control text|anforderung|beschreib|forderung|exigence|requisito|exigência|text$|^text|需求|要求|描述|内容|內容|条款|條款|说明|說明|leistungsmerkmal|merkmal|feature|spezifikation|specification|spécification|especifica|kriteri|crit[eéè]r|besoin|requerimiento|^leistung(?:en)?$|fonctionnalité|funcionalidad|funktionalität|功能|规格|規格|指标|指標|参数|參數/i;
const KIND_HEADING = /priorit|priorid|must|mandatory|^kind$|^type$|muss|verbindlich|obligat|moscow|wichtigkeit|obligatorio|obrigat|优先级|優先級|必要性|是否必|强制|強制|kriterium|pflicht|obligatoire|caractère|重要性|重要程度/i;
const NUMBER_CELL = /^(?=.*\p{N})[\p{L}\p{N}§#][\p{L}\p{N}.\-_/§# ()]{0,59}$/u;

interface Table {
  headings: string[];
  rows: string[][];
}

/** What the converter calls a column without a heading. */
const COLUMN_LETTER = /^(?:[A-Z]{1,3}|\(column [A-Z]{1,3}\))?$/;
/** `REQ-012` is `REQ-#`, `2.1.4` is `#`. */
const numberShape = (cell: string) => (NUMBER_CELL.test(cell) && !YEAR_NUMBER.test(cell) ? cell.replace(/\d+(?:\.\d+)*/g, '#') : null);

/**
 * A table whose first row is a demand like those below it: in Markdown each table has a heading row, and a table that was
 * typed without headings has its first row there. Its number looks as the one below it, or it is a sentence that asks for something.
 */
function withoutHeadings({ headings, rows }: Table): Table {
  const hasRow = ROW_HEADING.test(headings[0] ?? '');
  const own = headings.map((cell, i) => (hasRow && i === 0 ? '' : plain(cell)));
  const next = rows.find((r) => r.some((cell, i) => cell !== '' && !(hasRow && i === 0)));
  const isHeading = own.some((cell) => cell !== '' && wordsIn(cell) <= 3 && !isKindWord(cell) && [NUMBER_HEADING, TEXT_HEADING, KIND_HEADING].some((heading) => heading.test(cell)));
  const isRow = !isHeading && own.some((cell, i) => {
    const shape = numberShape(cell);
    const isLike = shape !== null && /\d/.test(cell) && next?.[i] !== undefined && next[i] !== cell && numberShape(plain(next[i]!)) === shape;
    return isLike ? own.some((other, k) => k !== i && wordsIn(other) >= 3) : wordsIn(cell) >= 4 && /[.\u3002]$/.test(cell) && demandKindOf(cell) !== null;
  });
  if (!isRow) return { headings, rows };
  const row = hasRow ? rowOf(rows[0]?.[0]) : null;
  return { headings: own.map((_, i) => (hasRow && i === 0 ? headings[0]! : '')), rows: [[...(hasRow ? [row === null ? '' : String(row - 1)] : []), ...own.slice(hasRow ? 1 : 0)], ...rows] };
}

/** The rows of a table that are demands: those with a number, or with a sentence that asks for something. */
function placesInTable(table: Table): DemandPlace[] {
  const { headings: written, rows } = withoutHeadings(table);
  const headings = written.map((heading) => heading.replace(/ \(hidden\)$/, ''));
  const rowColumn = ROW_HEADING.test(headings[0] ?? '') && rows.every((r) => !r[0] || rowOf(r[0]) !== null) ? 0 : -1;
  const columns = headings.map((_, i) => i).filter((i) => i !== rowColumn);
  // a cell over all columns has its words in each of them: the name of a group, or one sentence
  const isOneCell = (r: string[]) => columns.length > 1 && columns.every((i) => (r[i] ?? '') === (r[columns[0]!] ?? ''));
  /** The rows that say what the columns are for; the name of a group stands alone in its row. */
  const full = rows.filter((r) => !isOneCell(r) && columns.filter((i) => (r[i] ?? '') !== '').length > 1);
  const cellsOf = (column: number) => (full.length > 0 ? full : rows).map((r) => r[column] ?? '').filter((cell) => cell !== '');
  const looksNumbered = (column: number) => {
    const cells = cellsOf(column);
    return cells.length > 0 && cells.filter((cell) => NUMBER_CELL.test(plain(cell)) && cell.length <= 24).length >= cells.length * 0.6 && new Set(cells).size >= cells.length * 0.9;
  };
  const numbers = columns.find((i) => NUMBER_HEADING.test(headings[i]!.trim()) && looksNumbered(i)) ?? (looksNumbered(columns[0] ?? -1) && columns.length > 1 ? columns[0]! : -1);
  const others = columns.filter((i) => i !== numbers);
  const lengthOf = (column: number) => cellsOf(column).reduce((n, cell) => n + cell.length, 0);
  const longest = [...others].sort((a, b) => lengthOf(b) - lengthOf(a))[0];
  const texts = others.find((i) => TEXT_HEADING.test(headings[i]!) && lengthOf(i) * 3 >= lengthOf(longest ?? i)) ?? longest;
  if (texts === undefined) return [];
  const kinds =
    others.find((i) => i !== texts && KIND_HEADING.test(headings[i]!) && cellsOf(i).some((cell) => kindInCell(cell))) ??
    others.find((i) => i !== texts && cellsOf(i).some(isKindWord) && cellsOf(i).every((cell) => kindInCell(cell)) && cellsOf(i).filter(isKindWord).length * 2 >= cellsOf(i).length);
  /** `Must`, `Should` and `May` as columns of their own, with a mark in one of them. */
  const hasLetters = headings.includes('M') && headings.includes('S') && !headings.includes('L');
  const marked = others.filter((i) => i !== texts && (isKindWord(headings[i]!) || (hasLetters && /^[MSCKW]$/.test(headings[i]!))) && cellsOf(i).every(isMark));
  const kindOfRow = (r: string[]): DemandKind | null => {
    const mark = marked.find((i) => (r[i] ?? '') !== '');
    if (mark !== undefined) return kindInCell(headings[mark]!);
    // a row without a mark under `Must`, where others have one
    if (marked.length > 0 && marked.some((i) => cellsOf(i).length > 0)) return marked.some((i) => kindInCell(headings[i]!) === 'must') ? 'should' : null;
    return kinds === undefined ? null : kindInCell(r[kinds] ?? '');
  };
  /** A row with a name alone, in a table whose rows say more, is the heading of the rows below it. */
  const saysMore = rows.filter((r) => others.filter((i) => (r[i] ?? '') !== '').length > 1).length * 2 > rows.length;
  /** Whether the rows are demands although no heading says so: most of them ask for something. */
  const areDemands = COLUMN_LETTER.test(headings[texts]!) && rows.filter((r) => demandKindOf(plain(r[texts] ?? ''))).length * 2 >= rows.length;
  return rows.flatMap((r): DemandPlace[] => {
    const text = plain(r[texts] ?? '');
    const number = numbers === -1 || isOneCell(r) ? '' : plain(r[numbers] ?? '');
    const asks = demandKindOf(text);
    if ((text.match(/\p{L}/gu)?.length ?? 0) < 5 || (!number && !asks)) return [];
    const isGroup = !asks && wordsIn(text) < 6 && (saysMore ? others.every((i) => i === texts || (r[i] ?? '') === '') : false);
    if (isGroup) return [];
    // a table of names with numbers (a list of ports, of people) asks for nothing
    const isNamed = (areDemands || OWN_NUMBER.test(number)) && COLUMN_LETTER.test(headings[texts]!) && wordsIn(text) >= 3;
    if (!asks && kinds === undefined && marked.length === 0 && !TEXT_HEADING.test(headings[texts]!) && !isNamed) return [];
    const kind = kindOfRow(r) ?? asks ?? 'must';
    return [{ number: number || null, text, kind, row: rowColumn === 0 ? rowOf(r[0]) : null }];
  });
}

// ── the text ────────────────────────────────────────────────────────────────

const FENCE = /^\s{0,3}(?:```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s+(?!\s)(.*)$/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/;
/** What the converter of Excel files writes about a sheet: its formulas and rules are no demands. */
export const NOT_DEMAND_HEADINGS: readonly string[] = ['Formulas on this sheet', 'What can be entered on this sheet', 'Drawn on this sheet', 'Named ranges'];

/** How many words a text has; in Chinese two characters count as one. */
const wordsIn = (text: string): number => text.replace(/\p{Script=Han}{1,2}/gu, ' x ').trim().split(/\s+/).length;

const SENTENCE_END = /[.;:!?\u3002\uff1b\uff1a\uff01\uff1f]["'\u201d\u2019\u00bb)\]]*$/;

/** What stands in the place of words that the agent does not get (`knowledge/left-out/leave-out.ts` of platform-api). */
const LEFT_OUT_END = /\[left out \d+: [^[\]]*\]$/;
const LEFT_OUT_LINE = /^\s*\[left out \d+: [^\]]*\]\s*$/;

/** Whether `after` is the number a count goes on with: 2.2, 3 or 2.1.1 after 2.1, REQ-013 after REQ-012. */
function goesOn(before: string, after: string): boolean {
  const letters = (number: string) => number.replace(/[^\p{L}]/gu, '');
  if (letters(before) !== letters(after)) return false;
  const [a, b] = [before, after].map((number) => (number.match(/\d+/g) ?? []).map(Number)) as [number[], number[]];
  if (b.length > a.length) return b.length === a.length + 1 && b.at(-1) === 1 && a.every((part, i) => part === b[i]);
  const last = b.length - 1;
  return last >= 0 && b[last] === a[last]! + 1 && b.slice(0, last).every((part, i) => part === a[i]);
}

/**
 * Whether a line inside a paragraph is a numbered clause or chapter of its own, as in a contract that is typed line under line,
 * or stands for one that was left out. A line that only goes on with a sentence ("the rules of" / "3.2.1 and 3.2.2") is none:
 * what stands before it has to be whole, or its number the next one (also after `last`, that of the demand before), or the number of a line after
 * it the one after this: a PDF has the rows of a table as such lines, the first of them below the heading row.
 */
function isOwnClause(line: string, before: readonly string[], after: readonly string[], last: string | null): boolean {
  const above = before.at(-1)!.trim();
  const isWhole = SENTENCE_END.test(above) || LEFT_OUT_END.test(above);
  if (LEFT_OUT_LINE.test(line)) return isWhole;
  const { number, text } = numbered(line, after[0]);
  if (number === null || YEAR_NUMBER.test(number)) return false;
  // "3 Conditions" above "§ 5 The supplier": the first of its chapter
  if (before.length === 1 && wordsIn(above) <= 8 && OWN_NUMBER.test(number) && !/^\p{Ll}/u.test(text) && isChapter(above, line, after[0])) return true;
  const first = numbered(before[0]!, before[1] ?? line).number;
  const isNext = [first, last].some((known) => known !== null && goesOn(known, number));
  if (!OWN_NUMBER.test(number)) return isWhole && isNext;
  if (isWhole) return true;
  if (/^\p{Ll}/u.test(text)) return false;
  return isNext || after.some((later, i) => { const next = numbered(later, after[i + 1]).number; return next !== null && goesOn(number, next); });
}

/** A line's number and the rest of it; one that stands alone, as in a cell beside a long one, is that of the line below it. */
function numbered(line: string, below: string | undefined): ReturnType<typeof splitDemandNumber> {
  const alone = line.trim();
  if (below === undefined || /\s/.test(alone) || !OWN_NUMBER.test(alone)) return splitDemandNumber(line);
  const { number } = splitDemandNumber(`${alone} X`);
  return number === null ? splitDemandNumber(line) : { number, text: below.trim() };
}

/** Whether a paragraph is the name of a chapter, as a PDF or a typed text has it: a number and a few words that ask for nothing, right above what is counted in another way. */
function isChapter(text: string, below: string | undefined, afterThat: string | undefined): boolean {
  const { number, text: words } = splitDemandNumber(text);
  if (number === null || !/^\d/.test(number) || below === undefined || text.length > 200 || SENTENCE_END.test(text.trim()) || demandKindOf(words)) return false;
  const next = numbered(below, afterThat).number;
  return next !== null && (!goesOn(number, next) || next.length > number.length + 1);
}

const BULLET = /^\s*[\u2022\u25aa\u25ab\u25cf\u25cb\u25e6\u2023\u2043\u27a2]\s*/u;

/** Whether a line begins with a bullet that no Markdown list has, as a PDF does, and is an entry of its own: not one of what a numbered demand lists. */
function isOwnBullet(line: string, before: readonly string[]): boolean {
  if (!BULLET.test(line)) return false;
  if (BULLET.test(before[0]!)) return true;
  const above = before.at(-1)!.trim();
  return numbered(before[0]!, before[1] ?? line).number === null && SENTENCE_END.test(above) && !/[:\uff1a]$/.test(above) && demandKindOf(line) !== null;
}

/** The heading row of a table in a PDF, `No.   Requirement   Must`: none of its words asks for anything. */
function headingCells(line: string): string[] | null {
  const cells = line.trim().split(/\s{3,}/);
  const isHeading = cells.length > 1 && cells.every((cell) => wordsIn(cell) <= 4) && cells.some((cell) => NUMBER_HEADING.test(cell)) && cells.some((cell) => !NUMBER_HEADING.test(cell) && TEXT_HEADING.test(cell));
  return isHeading ? cells : null;
}

/**
 * What a PDF has behind the demand in a table's row: the cell that says must or should, after a wide gap or, below a cell of several lines, on a
 * line of its own. The row ends with it. Below a heading such as `Priority` (`isColumn`) a narrow gap is enough.
 */
function kindCell(parts: readonly string[], isColumn: boolean): { source: string; kind: DemandKind } | null {
  const last = parts.at(-1)!.trimEnd();
  const narrow = isColumn ? /^(.*\S)\s(\S{2,24})$/u.exec(last) : null;
  const beside = /^(.*\S)\s{3,}(\S.{0,24})$/u.exec(last) ?? (narrow && isKindWord(narrow[2]!) ? narrow : null);
  const kind = beside && kindInCell(beside[2]!);
  if (kind) return { source: [...parts.slice(0, -1), beside[1]!].join(' '), kind };
  const below = parts.length > 1 && last.trim().length > 2 && SENTENCE_END.test(parts.at(-2)!.trim()) ? kindInCell(last) : null;
  return below && { source: parts.slice(0, -1).join(' '), kind: below };
}

/** The places of a section's text that look like a demand, in its order. */
export function demandPlaces(text: string, headingPath: readonly string[] = []): DemandPlace[] {
  const out: DemandPlace[] = [];
  const lines = text.split('\n');
  let heading = headingPath.at(-1) ?? '';
  /** The places under the heading now. */
  let under: DemandPlace[] = [];
  /** Whether the rows of a PDF's table below this end with must or should. */
  let hasKinds = false;
  /** The lines of a paragraph from one on, as far as a number that goes on is looked for. */
  const blockFrom = (from: number): string[] => {
    const out: string[] = [];
    for (let i = from; i < lines.length && out.length < 60 && lines[i]!.trim(); i++) out.push(lines[i]!);
    return out;
  };
  const closeHeading = () => {
    const { number } = splitDemandNumber(heading);
    // the number of a heading is that of the one demand under it
    if (number && under.length === 1) under[0]!.number ??= number;
    under = [];
  };
  const add = (source: string, { isHeading = false, kind = null, number: known = null }: { isHeading?: boolean; kind?: DemandKind | null; number?: string | null } = {}) => {
    const { number, text: words } = known !== null && source.startsWith(known) ? { number: known, text: plain(source.slice(known.length)) } : splitDemandNumber(source);
    const asks = demandKindOf(words);
    const isNamed = number !== null && OWN_NUMBER.test(number) && !YEAR_NUMBER.test(number) && !isHeading && wordsIn(words) >= 3;
    // a row of a table that says must or should beside a name: "F-03 Mobile app   Optional"
    const isRow = number !== null && kind !== null && !isHeading && /\p{L}{3}/u.test(words);
    if (!asks && !isNamed && !isRow) return;
    const place: DemandPlace = { number, text: words, kind: kind ?? asks ?? 'must', row: null };
    out.push(place);
    if (!isHeading) under.push(place);
  };
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      for (i++; i < lines.length && !FENCE.test(lines[i]!); ) i++;
      i++;
      continue;
    }
    const isHeading = HEADING.exec(line);
    if (isHeading) {
      closeHeading();
      hasKinds = false;
      heading = isHeading[1]!;
      add(heading, { isHeading: true });
      i++;
      continue;
    }
    if (!line.trim() || NOT_DEMAND_HEADINGS.includes(heading)) {
      i++;
      continue;
    }
    if (line.includes('|') && RULE.test(lines[i + 1] ?? '') && lines[i + 1]!.includes('|')) {
      const rows: string[][] = [];
      let at = i + 2;
      for (; at < lines.length && lines[at]!.includes('|'); at++) rows.push(tableCells(lines[at]!));
      out.push(...placesInTable({ headings: tableCells(line), rows }));
      i = at;
      continue;
    }
    const cells = headingCells(line);
    if (cells) {
      hasKinds = KIND_HEADING.test(cells.at(-1)!);
      i++;
      continue;
    }
    // a paragraph or a list item with the lines that go on with it
    const parts = [line];
    let row = kindCell(parts, hasKinds);
    for (i++; !row && i < lines.length; i++) {
      const next = lines[i]!;
      if (!next.trim() || ITEM.test(next) || HEADING.test(next) || FENCE.test(next) || headingCells(next) || isOwnBullet(next, parts) || isOwnClause(next, parts, blockFrom(i + 1), under.at(-1)?.number ?? null)) break;
      parts.push(next.trim());
      row = kindCell(parts, hasKinds);
    }
    const source = row?.source ?? parts.join(' ');
    const alone = parts.length > 1 && !/\s/.test(line.trim()) ? numbered(line, parts[1]).number : null;
    if (!isChapter(source, lines[i], lines[i + 1])) add(source.trim(), { kind: row?.kind ?? null, number: alone });
  }
  closeHeading();
  return out;
}

/** A text in parts of at most `max` characters: cut between paragraphs, between the rows of a table (each part with its heading row), and only then inside a line. */
function cutText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const units: string[] = [];
  for (const block of text.split(/\n[ \t]*\n+/)) {
    if (block.length <= max) {
      units.push(block);
      continue;
    }
    const lines = block.split('\n');
    const table = lines.findIndex((line, i) => line.includes('|') && RULE.test(lines[i + 1] ?? ''));
    const head = table === -1 ? '' : `${lines[table]}\n${lines[table + 1]}`;
    let part = '';
    lines.forEach((line, i) => {
      if (table !== -1 && i > table + 1 && part === '' && head.length < max / 2) part = head;
      for (let rest = line; rest !== ''; ) {
        const joined = part === '' ? rest : `${part}\n${rest}`;
        if (joined.length <= max) {
          part = joined;
          break;
        }
        if (part !== '' && part !== head) units.push(part);
        part = table !== -1 && i > table + 1 && head.length < max / 2 && head.length + rest.length < max ? head : '';
        if (part !== '') continue;
        // never inside a character of two code units
        const cut = rest.slice(0, /[\uD800-\uDBFF]$/.test(rest.slice(0, max)) ? max - 1 : max);
        units.push(cut);
        rest = rest.slice(cut.length);
      }
    });
    if (part !== '' && part !== head) units.push(part);
  }
  const out: string[] = [];
  for (const unit of units) {
    const joined = out.length === 0 ? unit : `${out.at(-1)}\n\n${unit}`;
    if (out.length > 0 && joined.length <= max) out[out.length - 1] = joined;
    else out.push(unit);
  }
  return out;
}

const commonPath = (a: readonly string[], b: readonly string[]) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return a.slice(0, n);
};

/**
 * The sections of a file, in its order. Short ones that stand beside each other in one chapter are one section, a long one
 * is several: each can be read in one go, and what one holds can be compared with what was found in it.
 */
export function demandSections(pieces: readonly DemandSourcePiece[], maxChars = DEMAND_SECTION_MAX_CHARS): DemandSection[] {
  interface Group {
    path: string[];
    /** The headings of the pieces, for the title. */
    names: string[];
    depth: number;
    text: string;
  }
  const groups: Group[] = [];
  for (const piece of pieces) {
    const heads = piece.headings.map((h) => `${'#'.repeat(Math.min(Math.max(h.depth, 1), 6))} ${h.text}`);
    const text = [...heads, piece.text.trim()].filter((part) => part !== '').join('\n\n');
    if (text === '') continue;
    const last = groups.at(-1);
    const path = last ? commonPath(last.path, piece.headingPath) : [];
    const isBeside = last !== undefined && path.length >= Math.max(last.depth, piece.headingPath.length) - 1 && (path.length > 0 || (last.path.length === 0 && piece.headingPath.length === 0));
    const name = piece.headingPath.at(-1);
    if (last && isBeside && last.text.length + text.length + 2 <= Math.min(JOINED_CHARS, maxChars)) {
      last.text = `${last.text}\n\n${text}`;
      last.path = path;
      last.depth = Math.max(last.depth, piece.headingPath.length);
      if (name !== undefined) last.names.push(name);
    } else groups.push({ path: [...piece.headingPath], names: name === undefined ? [] : [name], depth: piece.headingPath.length, text });
  }
  return groups.flatMap((group) => {
    const [first, last] = [group.names[0] ?? '', group.names.at(-1) ?? ''];
    const title = first === last ? first : `${first} \u2013 ${last}`;
    const parts = cutText(group.text, maxChars);
    return parts.map((text, i) => ({ headingPath: group.path, title: parts.length === 1 ? title : `${title} (${i + 1}/${parts.length})`.trim(), text, places: demandPlaces(text, group.path) }));
  });
}

// ── a demand somebody names ─────────────────────────────────────────────────

/** Why a demand is not taken from a section: `number_not_found` when its words are there, but not the number given with them. */
export type DemandProblem = QuoteProblem | 'number_not_found';

export interface FoundDemand {
  number: string | null;
  /** The words as the source writes them. */
  text: string;
  headingPath: string[];
  /** Its line in the section, for the order. */
  line: number;
  row: number | null;
}

/** A section's text prepared for several demands. */
export interface DemandFinder {
  find(quote: string, number?: string | null): FoundDemand | DemandProblem;
}

interface Line extends QuotePassage {
  row: number | null;
}

/** The lines of a section, each with the headings above it and, in a sheet, its row. */
function linesOf(section: Pick<DemandSection, 'headingPath' | 'text'>): Line[] {
  let path = [...section.headingPath];
  let hasRows = false;
  const lines = section.text.split('\n');
  return lines.map((text, i) => {
    const heading = HEADING.exec(text);
    if (heading) path = [...path.slice(0, /#+/.exec(text)![0].length - 1), heading[1]!.trim()];
    if (!text.includes('|')) hasRows = false;
    else if (RULE.test(lines[i + 1] ?? '')) hasRows = ROW_HEADING.test(tableCells(text)[0] ?? '');
    return { headingPath: path, text, row: hasRows ? rowOf(tableCells(text)[0]) : null };
  });
}

/**
 * Looks demands up in a section by their exact words. A number counts only when the section, or a heading above it, has it;
 * without one, the demand gets the number of the place its words are in.
 */
export function demandFinder(section: Pick<DemandSection, 'headingPath' | 'text' | 'places'>): DemandFinder {
  const lines = linesOf(section);
  const index = quoteIndex(lines, DEMAND_TEXT_MAX_CHARS);
  const places = section.places.map((place) => ({ place, key: demandTextKey(place.text) }));
  /** The numbers each line has: a whole cell, or what stands at its start. */
  const numbersIn = (text: string): string[] =>
    (text.includes('|') ? tableCells(text) : [text]).flatMap((cell) => {
      const { number } = splitDemandNumber(cell.replace(/^\s{0,3}#{1,6}\s+/, ''));
      return [demandNumberKey(plain(cell)), ...(number === null ? [] : [demandNumberKey(number)])];
    });
  const numbers = lines.map((line) => new Set(numbersIn(line.text)));
  const written = new Set([...section.headingPath.flatMap(numbersIn), ...numbers.flatMap((n) => [...n])]);
  /** The line with these words that has the number too, when the first one with the words has another. */
  const lineOf = (passage: number, words: string, number: string) => {
    if (number === '' || numbers[passage]!.has(number)) return passage;
    const other = lines.findIndex((line, i) => numbers[i]!.has(number) && demandTextKey(line.text).includes(words));
    return other === -1 ? passage : other;
  };
  return {
    find(quote, number = null) {
      const found = index.find(quote);
      if (typeof found === 'string') return found;
      // the words may begin with the number itself; those of a whole place have lost theirs, and may begin with an amount
      const isPlace = places.some((p) => p.key === demandTextKey(found.exact) && p.place.text === found.exact.trim());
      const own = isPlace ? { number: null, text: found.exact } : splitDemandNumber(found.exact);
      const text = own.number !== null && own.text !== '' ? own.text : found.exact;
      const key = demandTextKey(text);
      const at = lineOf(found.passage, key, demandNumberKey(number === null ? null : plain(number)));
      const line = lines[at]!;
      const place = places.find((p) => p.key === key && (line.row === null || p.place.row === line.row)) ?? places.find((p) => (p.key.includes(key) || key.includes(p.key)) && (line.row === null || p.place.row === line.row));
      const given = number === null || number.trim() === '' ? null : plain(number).slice(0, DEMAND_NUMBER_MAX_CHARS);
      if (given !== null && !written.has(demandNumberKey(given))) return 'number_not_found';
      return { number: given ?? own.number ?? place?.place.number ?? null, text, headingPath: [...line.headingPath], line: at, row: line.row };
    },
  };
}

// ── found and missed ────────────────────────────────────────────────────────

/** A demand's words as two are compared: without spaces, marks, capitals and the full stop at the end. The database keeps its hash with each demand, so what it takes away stays as it is. */
export const demandTextKey = (text: string): string => withoutEnd(quoteKey(text), '.;,');
/** A number as two are compared: `3.2.1.` is `3.2.1`, `Req 12` is `REQ-12`. */
export const demandNumberKey = (number: string | null): string =>
  withoutEnd(
    (number ?? '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\-_()[\]]+/g, ''),
    '.:',
  );

/** The places no demand covers: neither its words nor its own number stands among `found`. */
export function missedPlaces(places: readonly DemandPlace[], found: ReadonlyArray<{ number: string | null; text: string }>): DemandPlace[] {
  const texts = found.map((f) => demandTextKey(f.text)).filter((key) => key !== '');
  const numbers = new Set(found.flatMap((f) => (f.number !== null && OWN_NUMBER.test(f.number) ? [demandNumberKey(f.number)] : [])));
  return places.filter((place) => {
    if (place.number !== null && OWN_NUMBER.test(place.number) && numbers.has(demandNumberKey(place.number))) return false;
    const key = demandTextKey(place.text);
    return !texts.some((text) => key.includes(text) || text.includes(key));
  });
}

// ── two versions of the source ──────────────────────────────────────────────

export interface ComparedDemand {
  id: string;
  number: string | null;
  text: string;
  headingPath: readonly string[];
}

export interface DemandComparison {
  /** The same words: its answer stays. `renumbered`: under another number. */
  same: Array<{ before: string; after: string; renumbered: boolean }>;
  /** Other words, by its number or because they are nearly the same. */
  changed: Array<{ before: string; after: string }>;
  added: string[];
  dropped: string[];
}

/** With its number, a demand is the same one when it shares this much of its words: below, another took the number. */
const SAME_NUMBER = 0.3;
/** Without a number to go by, it needs this much. */
const SAME_WORDS = 0.7;
/** At most this many pairs are compared word by word. */
const PAIRS_MAX = 250_000;

/**
 * What is the same, changed, new and dropped in a newer version of the source. The same words come first, whatever their
 * number: a demand that moved keeps its answer. Then the same number with other words, then nearly the same words.
 */
export function compareDemands(before: readonly ComparedDemand[], after: readonly ComparedDemand[]): DemandComparison {
  const out: DemandComparison = { same: [], changed: [], added: [], dropped: [] };
  const [openBefore, openAfter] = [new Map(before.map((d) => [d.id, d])), new Map(after.map((d) => [d.id, d]))];
  const renumbered = (a: ComparedDemand, b: ComparedDemand) => demandNumberKey(a.number) !== demandNumberKey(b.number);
  const place = (d: ComparedDemand) => demandTextKey(d.headingPath.at(-1) ?? '');
  const [number, words] = [(d: ComparedDemand) => demandNumberKey(d.number), (d: ComparedDemand) => demandTextKey(d.text)];
  // the same words: with the same number under the same heading, then with either, then anywhere
  const same: Array<(d: ComparedDemand) => string> = [
    (d) => `${words(d)}\n${number(d)}\n${place(d)}`,
    (d) => `${words(d)}\n${number(d)}`,
    (d) => `${words(d)}\n${place(d)}`,
    words,
  ];
  for (const keyOf of same) {
    const known = new Map<string, ComparedDemand[]>();
    for (const d of openBefore.values()) known.set(keyOf(d), [...(known.get(keyOf(d)) ?? []), d]);
    for (const d of [...openAfter.values()]) {
      const match = known.get(keyOf(d))?.shift();
      if (!match) continue;
      out.same.push({ before: match.id, after: d.id, renumbered: renumbered(match, d) });
      openBefore.delete(match.id);
      openAfter.delete(d.id);
    }
  }
  // other words: the most alike pairs first
  const pairs: Array<{ a: ComparedDemand; b: ComparedDemand; score: number }> = [];
  const byNumber = new Map<string, ComparedDemand[]>();
  for (const a of openBefore.values()) if (number(a)) byNumber.set(number(a), [...(byNumber.get(number(a)) ?? []), a]);
  const compareAll = openBefore.size * openAfter.size <= PAIRS_MAX;
  for (const b of openAfter.values()) {
    const named = number(b) ? (byNumber.get(number(b)) ?? []) : [];
    for (const a of compareAll ? openBefore.values() : named) {
      const isNamed = named.includes(a);
      const likeness = ruleSimilarity(a.text, b.text);
      if (likeness >= (isNamed ? SAME_NUMBER : SAME_WORDS)) pairs.push({ a, b, score: likeness + (isNamed ? 1 : 0) + (place(a) === place(b) ? 0.1 : 0) });
    }
  }
  for (const { a, b } of pairs.sort((x, y) => y.score - x.score)) {
    if (!openBefore.has(a.id) || !openAfter.has(b.id)) continue;
    out.changed.push({ before: a.id, after: b.id });
    openBefore.delete(a.id);
    openAfter.delete(b.id);
  }
  out.added = [...openAfter.keys()];
  out.dropped = [...openBefore.keys()];
  return out;
}

/**
 * Demands found in a part of the source that was read, which say a demand of a part that stayed as it was once more in
 * other words: an amendment that comes as a further file names the clause it changes by its number. Pairs each found
 * demand with the kept demand of the same number that shares enough of its words, the most alike first, each once.
 */
export function restatedDemands(kept: readonly ComparedDemand[], found: readonly ComparedDemand[]): Array<{ before: string; after: string }> {
  const byNumber = new Map<string, ComparedDemand[]>();
  for (const a of kept) {
    const key = demandNumberKey(a.number);
    if (key) byNumber.set(key, [...(byNumber.get(key) ?? []), a]);
  }
  const pairs: Array<{ a: ComparedDemand; b: ComparedDemand; score: number }> = [];
  for (const b of found) {
    const key = demandNumberKey(b.number);
    for (const a of key ? (byNumber.get(key) ?? []) : []) {
      // the same words under the same number are no change: the source says it twice
      if (demandTextKey(a.text) === demandTextKey(b.text)) continue;
      const score = ruleSimilarity(a.text, b.text);
      if (score >= SAME_NUMBER) pairs.push({ a, b, score });
    }
  }
  const [before, after] = [new Set<string>(), new Set<string>()];
  const out: Array<{ before: string; after: string }> = [];
  for (const { a, b } of pairs.sort((x, y) => y.score - x.score)) {
    if (before.has(a.id) || after.has(b.id)) continue;
    out.push({ before: a.id, after: b.id });
    before.add(a.id);
    after.add(b.id);
  }
  return out;
}
