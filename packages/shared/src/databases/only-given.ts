/**
 * ACR-6 (docs/cloud/data-questions.md, "No number of the agent's own"): the words of an agent about data, on their way to whoever reads them, without each sentence that says a number nobody gave.
 *
 * It works while the words still come. A sentence, a line of a list or of a table, a heading and a block between fences are each held until they are whole, then shown or left out as a whole: half a
 * sentence would say something else, and a number that was taken back was read already. What is left out is counted, and nothing is put in its place. Browser-safe: no Node imports.
 */
import { type GivenNumbers, ListMarks, MONTH } from './given-numbers.ts';

/** What a block between fences is: shown as it is, checked as the text that it is or as another one, or never shown. */
export type BlockIs = 'shown' | 'checked' | 'left-out' | { check: string };
export interface OnlyGivenOptions {
  given: () => GivenNumbers;
  block?: (language: string, body: string) => BlockIs;
}
export interface LeftOut {
  /** How many sentences, lines and blocks. */
  count: number;
  /** The first numbers that nobody gave, for the agent and for a log. */
  numbers: string[];
}

/** Numbers of a drawing that nobody reads. */
const OF_THE_DRAWING = /^(?:width|height|size|font_?size|stroke_?width|padding|margin|gap|angle|opacity|version|decimals|precision|radius|index|max_?rows|page_?size|(?:min|max)imum_?fraction_?digits)$/i;
/** What ends with a dot and no sentence does. */
const SHORT = /(?:^|[\s(])(?:ca|approx|nr|no|mio|mrd|tsd|bzw|inkl|exkl|zzgl|vgl|vs|etc|dr|mr|mrs|ms|st|abs|art|bsp|max|min|inc|ltd|co|[a-z]|z\.\s?b|d\.\s?h|e\.g|i\.e|u\.\s?a|a\.m|p\.m|jan|feb|apr|jun|jul|aug|sep|sept|oct|okt|nov|dec|dez|mrz|mär)\.$/iu;
const MARK = /^(?:[ \t]*(?:>[ \t]?)*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|[ \t]*(?:>[ \t]?)+|[ \t]*#{1,6}[ \t]+|[ \t]+)/;
const FENCE = /^[ \t]*(?:>[ \t]?)*(`{3,}|~{3,})[ \t]*([^\n`]*)$/;
/** The line may still become a fence or a row of a table. */
const MAY_BE_A_BLOCK = /^[ \t]*(?:>[ \t]?)*(?:`{1,}|~{1,}|\|)/;
const MOST_NAMED = 12;

const count = (text: string, sign: string): number => text.split(sign).length - 1;

export class OnlyGiven {
  private line = '';
  /** What of the line went out or was left out already. */
  private done = 0;
  private mark = '';
  private isMarkOut = false;
  private isLineOut = false;
  private isLineHit = false;
  private fence: { sign: string; language: string; opening: string; lines: string[] } | null = null;
  private isTableGone = false;
  private isInTable = false;
  private readonly marks = new ListMarks();
  private isBold = false;
  private isBoldGone = false;
  readonly left: LeftOut = { count: 0, numbers: [] };

  constructor(private readonly options: OnlyGivenOptions) {}

  /** The next words of the agent. Answers what can be shown by now. */
  push(text: string): string {
    let out = '';
    for (const piece of text.replace(/\r\n?/g, '\n').split(/(?<=\n)/)) {
      this.line += piece;
      if (piece.endsWith('\n')) { out += this.closeLine(true); continue; }
      if (!this.fence && !MAY_BE_A_BLOCK.test(this.line)) out += this.sentences(false);
    }
    return out;
  }
  /** The agent is done: what is still held, when it can be shown. */
  end(): string {
    const out = this.line === '' ? '' : this.closeLine(false);
    return this.fence ? out + this.closeBlock('') : out;
  }

  private passes(text: string): boolean {
    const wrong = this.options.given().notGiven(text);
    if (wrong.length === 0) return true;
    this.leaveOut(wrong);
    return false;
  }
  private leaveOut(numbers: readonly string[]): void {
    this.left.count += 1;
    for (const number of numbers) if (this.left.numbers.length < MOST_NAMED && !this.left.numbers.includes(number)) this.left.numbers.push(number.slice(0, 40));
  }

  private closeLine(hasEnd: boolean): string {
    const line = hasEnd ? this.line.slice(0, -1) : this.line;
    const end = hasEnd ? '\n' : '';
    if (this.fence) {
      const close = new RegExp(`^[ \\t>]*${this.fence.sign[0]}{${this.fence.sign.length},}[ \\t]*$`).test(line);
      this.line = '';
      if (!close) { this.fence.lines.push(line); return ''; }
      return this.closeBlock(line + end);
    }
    const fence = FENCE.exec(line);
    if (fence) {
      this.newLine();
      this.isInTable = false;
      this.fence = { sign: fence[1]!, language: fence[2]!.trim(), opening: line, lines: [] };
      return '';
    }
    if (/^[ \t]*(?:>[ \t]?)*\|/.test(line)) { this.newLine(); return this.isTableLineGiven(line) ? line + end : ''; }
    this.isInTable = false;
    this.isTableGone = false;
    this.line = line;
    const out = this.sentences(true);
    // a line of which nothing is left takes its mark and its end with it, and an empty one stays
    const isShown = this.isLineOut || (!this.isLineHit && line.trim() === '');
    if (line.trim() === '') { this.isBold = false; this.isBoldGone = false; }
    this.newLine();
    return isShown ? out + end : out;
  }
  private newLine(): void {
    this.line = '';
    this.done = 0;
    this.mark = '';
    this.isMarkOut = false;
    this.isLineOut = false;
    this.isLineHit = false;
  }

  /** The sentences of the line that are whole. `isWhole`: no more of it comes. */
  private sentences(isWhole: boolean): string {
    if (this.done === 0) {
      const mark = MARK.exec(this.line)?.[0] ?? '';
      // "1" may still become "1." or "1,200"
      if (!isWhole && (/^[ \t]*(?:>[ \t]?)*(?:(?:[-*+#]+|\d{1,3}[.)]?)[ \t]*)?(?:\[[ xX]?\]?[ \t]*)?$/.test(this.line))) return '';
      this.mark = this.markOf(mark);
      this.done = this.mark.length;
    }
    let out = '';
    for (;;) {
      const rest = this.line.slice(this.done);
      const end = endOfSentence(rest, isWhole) || (isWhole ? rest.length : 0);
      if (end <= 0) return out;
      this.done += end;
      out += this.sentence(rest.slice(0, end));
    }
  }
  /** The mark in front of a line, when it counts the lines. Else the number belongs to what is said. */
  private markOf(mark: string): string {
    const [, before, number] = /^([ \t>]*)(\d{1,3})[.)][ \t]/.exec(mark) ?? [];
    return number === undefined || this.marks.isNext(before!, Number(number)) ? mark : before!;
  }
  private sentence(text: string): string {
    if (text.trim() !== '' && !this.passes(text)) {
      this.isLineHit = true;
      if (count(text, '**') % 2 === 0) return '';
      // the other half of the mark is in a sentence that stays
      if (this.isBold) { this.isBold = false; return '**'; }
      this.isBoldGone = !this.isBoldGone;
      return '';
    }
    let words = text;
    if (this.isBoldGone && words.includes('**')) { words = words.replace('**', ''); this.isBoldGone = false; }
    if (count(words, '**') % 2 === 1) this.isBold = !this.isBold;
    const before = this.isMarkOut ? '' : this.mark;
    if (words.trim() === '' && !this.isLineOut) return '';
    this.isMarkOut = true;
    this.isLineOut = true;
    return before + words;
  }

  private isTableLineGiven(line: string): boolean {
    const isFirst = !this.isInTable;
    this.isInTable = true;
    if (isFirst) this.isTableGone = false;
    if (this.isTableGone) return false;
    if (/^[ \t>]*\|[ \t:|-]+$/.test(line)) return true;
    // each cell says something of its own: "4 | 2" is no 42
    const wrong = line.replace(/^[ \t>]*\||\|[ \t]*$/g, '').split(/(?<!\\)\|/).flatMap((cell) => this.options.given().notGiven(cell.trim()));
    if (wrong.length === 0) return true;
    this.leaveOut(wrong);
    // without its head a table is none
    if (isFirst) this.isTableGone = true;
    return false;
  }

  private closeBlock(close: string): string {
    const { language, opening, lines } = this.fence!;
    const body = lines.join('\n');
    const whole = `${opening}\n${lines.length > 0 ? `${body}\n` : ''}${close}`;
    this.fence = null;
    const is = this.options.block?.(language.split(/\s/)[0]!.toLowerCase(), body) ?? 'checked';
    if (is === 'shown') return whole;
    if (is === 'left-out') { this.leaveOut([]); return ''; }
    const wrong = [...this.options.given().notGiven(language), ...notGivenInBlock(this.options.given(), is === 'checked' ? body : is.check)];
    if (wrong.length === 0) return whole;
    this.leaveOut(wrong);
    return '';
  }
}

/** "1. März", "am 31. Dezember", "im 4. Quartal": a number with a dot in German, and no end. */
const COUNTED = new RegExp(String.raw`^(?:${MONTH}|quartal|halbjahr|platz|rang|stelle|woche|kalenderwoche|tag|monat|jahr|mal|teil|schritt)(?!\p{L})`, 'iu');

/** Where the first sentence ends, with the room behind it. 0: nobody knows yet. */
function endOfSentence(text: string, isWhole: boolean): number {
  for (const found of text.matchAll(/(?<![.!?…。！？।؟۔])[.!?…。！？।؟۔]+[)\]"'”’»*_`]{0,20}(\s+|(?<=[。！？][)\]"'”’»*_`]{0,20}))(?=\S)/gu)) {
    const before = text.slice(0, found.index + 1);
    const end = found.index + found[0].length;
    const next = text.slice(end);
    if (SHORT.test(before.trimStart())) continue;
    // "でした。11月は" and "입니다. 11월은" begin a sentence, and "ca. 11" and "2026. 12. 26." do not
    if (/^[\p{Ll}\d]/u.test(next) && !/(?:[。！？।؟۔]|\p{Script=Hangul}\.)$/u.test(before)) continue;
    if (/(?<![\d.,])\d{1,2}\.$/.test(before)) {
      if (!isWhole && /^\p{L}*$/u.test(next)) return 0;
      if (COUNTED.test(next)) continue;
    }
    return end;
  }
  return 0;
}

/** The numbers of a block that nobody gave. What is JSON is read as it will be drawn, and everything else as text. */
export function notGivenInBlock(given: GivenNumbers, body: string): string[] {
  let value: unknown;
  try { value = JSON.parse(body); } catch { return body.split('\n').flatMap((line) => given.notGiven(line)); }
  const wrong: string[] = [];
  const look = (one: unknown, name: string): void => {
    if (typeof one === 'number') { if (!OF_THE_DRAWING.test(name)) wrong.push(...given.notGiven(plain(one))); }
    else if (typeof one === 'string') wrong.push(...given.notGiven(one));
    else if (Array.isArray(one)) for (const item of one) look(item, name);
    else if (one && typeof one === 'object') for (const [key, item] of Object.entries(one)) { wrong.push(...given.notGiven(key)); look(item, key); }
  };
  look(value, '');
  return wrong;
}
/** A number of JSON without an exponent. */
const plain = (value: number): string => (Number.isInteger(value) && Math.abs(value) < 1e21 ? BigInt(value).toString() : /e/i.test(String(value)) ? value.toFixed(12).replace(/0+$/, '') : String(value));

/** A text that is whole already. */
export function onlyGiven(text: string, options: OnlyGivenOptions): { text: string; left: LeftOut } {
  const filter = new OnlyGiven(options);
  return { text: filter.push(text) + filter.end(), left: filter.left };
}
