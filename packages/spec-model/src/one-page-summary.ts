/**
 * The one-page summary for people who decide (PGE-7, docs/specs/one-page-summary.md). Pure and browser-safe: what a summary has to look
 * like, how it is written down and read again, and which of its numbers and dates no source has.
 *
 * - Eight parts, always the same ones in the same order (`SUMMARY_PARTS`), each with its heading in the language of the summary. A part
 *   that nobody knows anything about says "Not decided yet".
 * - A part has statements. Each ends with links to what it rests on, which are no words of it (`withoutSources`). A person who goes on
 *   writing behind them leaves them between two sentences (`isSourcePlace`).
 * - The text is ordinary Markdown: a person changes it as any other page, so what is read here may lack a part or have another one.
 */
import type { SpecLanguage } from './ears-languages.ts';

export const SUMMARY_PARTS = ['what', 'why_now', 'included', 'not_included', 'when', 'needs', 'decisions', 'risk'] as const;
export type SummaryPart = (typeof SUMMARY_PARTS)[number];

export const SUMMARY_LIMITS = {
  /** Words of the whole page, with its headings and without the names of its sources. */
  words: 350,
  /** Statements of one part, and those of What is in. */
  statements: 6,
  included: 5,
  /** Sentences of What and for whom. */
  whatSentences: 2,
  statementChars: 600,
  /** Links behind one statement, and different sources of one summary. */
  sourcesPerStatement: 5,
  sources: 40,
} as const;

/** The skill that writes one (`skills/builtin/executive-summary.md`). */
export const SUMMARY_SKILL = 'executive-summary';

const HEADINGS: Readonly<Record<SpecLanguage, Readonly<Record<SummaryPart, string>>>> = {
  en: {
    what: 'What and for whom',
    why_now: 'Why now',
    included: 'What is in',
    not_included: 'What is not in',
    when: 'When',
    needs: 'What it costs or needs',
    decisions: 'Open decisions',
    risk: 'Biggest risk',
  },
  de: {
    what: 'Was und für wen',
    why_now: 'Warum jetzt',
    included: 'Was dabei ist',
    not_included: 'Was nicht dabei ist',
    when: 'Wann',
    needs: 'Was es kostet oder braucht',
    decisions: 'Offene Entscheidungen',
    risk: 'Größtes Risiko',
  },
  fr: {
    what: 'Quoi et pour qui',
    why_now: 'Pourquoi maintenant',
    included: 'Ce qui est inclus',
    not_included: 'Ce qui n’est pas inclus',
    when: 'Quand',
    needs: 'Ce que cela coûte ou demande',
    decisions: 'Décisions à prendre',
    risk: 'Le plus grand risque',
  },
};

const NOT_DECIDED: Readonly<Record<SpecLanguage, string>> = { en: 'Not decided yet.', de: 'Noch nicht entschieden.', fr: 'Pas encore décidé.' };
const ON_ONE_PAGE: Readonly<Record<SpecLanguage, (name: string) => string>> = { en: (name) => `${name} on one page`, de: (name) => `${name} auf einer Seite`, fr: (name) => `${name} en une page` };

export const summaryHeading = (part: SummaryPart, language: SpecLanguage): string => HEADINGS[language][part];
/** What a part says that nobody knows anything about. */
export const notDecided = (language: SpecLanguage): string => NOT_DECIDED[language];
/** "Storefront checkout on one page": what the summary of `name` is called. */
export const summaryTitle = (name: string, language: SpecLanguage): string => ON_ONE_PAGE[language](name);

const headingKey = (text: string): string => text.normalize('NFC').replace(/[’']/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const PART_OF_HEADING: ReadonlyMap<string, SummaryPart> = new Map(Object.values(HEADINGS).flatMap((words) => SUMMARY_PARTS.map((part) => [headingKey(words[part]), part] as const)));
/** The part that a heading begins, in any of the languages; null for a heading that a person wrote. */
export const partOfHeading = (heading: string): SummaryPart | null => PART_OF_HEADING.get(headingKey(heading)) ?? null;

/** The language that a summary's headings are in, whatever the project writes in now; null without any of them. */
export function summaryLanguage(headings: readonly string[]): SpecLanguage | null {
  const keys = new Set(headings.map(headingKey));
  const [best] = (Object.keys(HEADINGS) as SpecLanguage[]).map((language) => ({ language, found: SUMMARY_PARTS.filter((part) => keys.has(headingKey(HEADINGS[language][part]))).length })).sort((a, b) => b.found - a.found);
  return best && best.found > 0 ? best.language : null;
}

const UNDECIDED: ReadonlySet<string> = new Set(Object.values(NOT_DECIDED).map((text) => headingKey(text).replace(/\.$/, '')));
/** Whether a statement says that nothing is decided: it needs no source. */
export const saysNotDecided = (statement: string): boolean => [...UNDECIDED].some((words) => headingKey(statement).startsWith(words));

// ---- writing it down ----

export interface SummaryLink {
  label: string;
  href: string;
}
export interface SummaryStatement {
  /** One line of Markdown without links. */
  text: string;
  sources: readonly SummaryLink[];
}

const linkOf = ({ label, href }: SummaryLink): string => `[${label.replace(/\s+/g, ' ').replace(/[[\]\\]/g, (c) => `\\${c}`)}](${/[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, (c) => (c === '<' ? '%3C' : '%3E'))}>` : href})`;
/** "1. March 2027: go-live" is a sentence, and "- none" is one too: Markdown would begin a list with either. */
const asSentence = (text: string): string => text.replace(/^(\d{1,9})(?=[.)](?:\s|$))/, '$1\\').replace(/^(?=[-*+>](?:\s|$)|#{1,6}(?:\s|$))/, '\\');
const lineOf = (s: SummaryStatement): string => [asSentence(s.text.replace(/\s+/g, ' ').trim()), ...s.sources.map(linkOf)].join(' ');

/** What stands under a part's heading: one statement as a sentence, several as a list, and none as "Not decided yet". */
export function summaryPartMarkdown(statements: readonly SummaryStatement[], language: SpecLanguage): string {
  if (statements.length === 0) return notDecided(language);
  return statements.length === 1 ? lineOf(statements[0]!) : statements.map((s) => `- ${lineOf(s)}`).join('\n');
}

export function summaryMarkdown(of: { title: string; language: SpecLanguage; parts: Readonly<Record<SummaryPart, readonly SummaryStatement[]>> }): string {
  const parts = SUMMARY_PARTS.map((part) => `## ${summaryHeading(part, of.language)}\n\n${summaryPartMarkdown(of.parts[part], of.language)}`);
  return `# ${of.title.replace(/\s+/g, ' ').trim()}\n\n${parts.join('\n\n')}\n`;
}

// ---- reading it again ----

const LINK = String.raw`!?\[(?:\\.|[^[\]\\])*\]\((?:<[^<>\n]*>|(?:\\.|[^()\\\s]|\([^()\s]*\))*)(?:\s+"[^"]*")?\)`;
const ANY_LINK = new RegExp(LINK, 'g');
const LINKS_TOGETHER = new RegExp(String.raw`(?<![\s·,;])(?:[\s·,;]*${LINK})+`, 'g');

/** Signs that are looked at for the end of a sentence before a source: the full stop, and quotes and brackets that close behind it. */
const SOURCE_BEHIND_SIGNS = 20;

/** Whether links between these words are sources: at the end, or behind a sentence and before the next one. A link inside a sentence is a word of it. */
export const isSourcePlace = (before: string, after: string): boolean => after.trim() === '' || (/[.!?…。]["'”’»)*_]*$/.test(before.trimEnd().slice(-SOURCE_BEHIND_SIGNS)) && /^\s+[^\p{Ll}\s]/u.test(after));

/** Takes the links to the sources out of a line. `found` is told each group of them. */
const takeSources = (line: string, found?: (links: string) => void): string =>
  line
    .replace(LINKS_TOGETHER, (links, at: number) => {
      if (!isSourcePlace(line.slice(0, at), line.slice(at + links.length))) return links;
      found?.(links);
      return '';
    })
    .trimEnd();

/** A line without the links to its sources. */
export const withoutSources = (line: string): string => takeSources(line);

const LIST_MARK = /^(?:>\s*)*(?:[-*+]|\d{1,9}[.)])\s+/;

/** A line under a heading as what it says and the links to its sources, as `summaryPartMarkdown` wrote them. */
export function statementOf(line: string): SummaryStatement {
  const written = line.replace(LIST_MARK, '').trim();
  const groups: string[] = [];
  const text = takeSources(written, (links) => groups.push(links)).replace(/^(?:(\d{1,9})\\(?=[.)])|\\(?=[-*+>#]))/, '$1');
  const sources = [...groups.join(' ').matchAll(ANY_LINK)].map(([link]) => {
    const at = link.lastIndexOf('](');
    return { label: link.slice(link.indexOf('[') + 1, at).replace(/\\([[\]\\])/g, '$1'), href: link.slice(at + 2, -1).replace(/^<(.*)>$/, '$1') };
  });
  return { text, sources };
}

export interface ReadSummaryPart {
  /** Null for a part that a person added or named otherwise. */
  part: SummaryPart | null;
  heading: string;
  /** The lines under the heading that are not empty, as they are written. */
  lines: string[];
}
export interface ReadSummary {
  title: string | null;
  parts: ReadSummaryPart[];
}

/** The parts of a summary as it stands now. */
export function readSummary(markdown: string): ReadSummary {
  const body = markdown.replace(/\r\n?/g, '\n').replace(/^\ufeff?---\n[\s\S]*?\n---(?:\n|$)/, '');
  const out: ReadSummary = { title: null, parts: [] };
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    const heading = /^(#{1,6})\s+(?!\s)(|.*?(?!##|\s).)\s*#*$/.exec(line);
    if (heading && heading[1] === '#' && out.title === null && out.parts.length === 0) out.title = heading[2]!;
    else if (heading) out.parts.push({ part: partOfHeading(heading[2]!), heading: heading[2]!, lines: [] });
    else if (out.parts.length > 0) out.parts.at(-1)!.lines.push(line);
    // words that stand over the first heading belong to the page all the same
    else out.parts.push({ part: null, heading: '', lines: [line] });
  }
  return out;
}

const WORD = /[\p{L}\p{N}]+(?:['’.,:\u2011-][\p{L}\p{N}]+)*/gu;
/** Markdown without its signs: what a person reads. */
const asRead = (line: string): string =>
  line
    .replace(LIST_MARK, '')
    .replace(ANY_LINK, (link) => link.slice(link.indexOf('[') + 1, link.lastIndexOf('](')))
    .replace(/(\*\*|__|[*_`])(?=\S)([^*_`]+?)\1/g, '$2')
    .replace(/\\([\\`*_[\]<>#|~!().+-])/g, '$1');

/** How many words the page has: its headings and its sentences, without its title and the names of its sources. */
export function summaryWords(markdown: string): number {
  const { parts } = readSummary(markdown);
  return parts.reduce((sum, p) => sum + [p.heading, ...p.lines.map(withoutSources)].reduce((n, line) => n + (asRead(line).match(WORD)?.length ?? 0), 0), 0);
}

/** The sentences of a statement. */
export const sentencesOf = (text: string): number => [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text.trim())].filter(({ segment }) => /[\p{L}\p{N}]/u.test(segment)).length;

/** The page as plain text for an email or a message: headings on lines of their own, no signs of Markdown, no sources. */
export function summaryPlainText(markdown: string): string {
  const { title, parts } = readSummary(markdown);
  const isItem = (line: string) => /^(?:[-*+]|\d{1,9}[.)])\s/.test(line);
  const blocks = parts.map((p) => [...(p.heading ? [asRead(p.heading)] : []), ...p.lines.map((line) => `${isItem(line) ? '- ' : ''}${asRead(withoutSources(line))}`)].join('\n'));
  return [...(title ? [asRead(title)] : []), ...blocks].join('\n\n');
}

// ---- numbers and dates that no source has ----

const MONTHS: ReadonlyArray<readonly string[]> = [
  ['january', 'jan', 'januar', 'jänner', 'janvier', 'janv'],
  ['february', 'feb', 'februar', 'février', 'févr'],
  ['march', 'mar', 'märz', 'mars'],
  ['april', 'apr', 'avril', 'avr'],
  ['may', 'mai'],
  ['june', 'jun', 'juni', 'juin'],
  ['july', 'jul', 'juli', 'juillet', 'juil'],
  ['august', 'aug', 'août'],
  ['september', 'sep', 'sept', 'septembre'],
  ['october', 'oct', 'oktober', 'okt', 'octobre'],
  ['november', 'nov', 'novembre'],
  ['december', 'dec', 'dezember', 'dez', 'décembre', 'déc'],
];
const MONTH_NUMBER: ReadonlyMap<string, number> = new Map(MONTHS.flatMap((names, i) => names.map((name) => [name, i + 1] as const)));
const MONTH = `(${[...MONTH_NUMBER.keys()].sort((a, b) => b.length - a.length).join('|')})`;
const END = String.raw`(?![\p{L}\p{N}])`;

interface WrittenDate {
  year: number | null;
  month: number;
  day: number | null;
}

const monthOf = (word: string): number => MONTH_NUMBER.get(word.toLowerCase())!;
const isDay = (n: number) => n >= 1 && n <= 31;
const isMonth = (n: number) => n >= 1 && n <= 12;

/** Each way to write a date, with the dates that it can mean: `3/4/2027` is two. */
const DATES: ReadonlyArray<[RegExp, (m: RegExpExecArray) => WrittenDate[]]> = [
  [/(?<!\d)(\d{4})-(\d{2})(?:-(\d{2}))?(?!\d)/gu, (m) => (isMonth(+m[2]!) ? [{ year: +m[1]!, month: +m[2]!, day: m[3] ? +m[3] : null }] : [])],
  [
    /(?<![\d.])(\d{1,2})([./])\s?(\d{1,2})\2\s?(\d{4}|\d{2})(?!\d)/gu,
    (m) => {
      const [a, b, y] = [+m[1]!, +m[3]!, m[4]!.length === 2 ? 2000 + +m[4]! : +m[4]!];
      return [...(isDay(a) && isMonth(b) ? [{ year: y, month: b, day: a }] : []), ...(m[2] === '/' && isMonth(a) && isDay(b) ? [{ year: y, month: a, day: b }] : [])];
    },
  ],
  [new RegExp(String.raw`(?<![\p{L}\p{N}])(\d{1,2})(?:st|nd|rd|th|er)?\.?\s+(?:of\s+)?${MONTH}${END}\.?(?:,?\s+(\d{4})(?!\d))?`, 'giu'), (m) => (isDay(+m[1]!) ? [{ year: m[3] ? +m[3] : null, month: monthOf(m[2]!), day: +m[1]! }] : [])],
  [new RegExp(String.raw`(?<![\p{L}\p{N}])${MONTH}${END}\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?![\d])(?:,?\s+(\d{4})(?!\d))?`, 'giu'), (m) => (isDay(+m[2]!) ? [{ year: m[3] ? +m[3] : null, month: monthOf(m[1]!), day: +m[2]! }] : [])],
  [new RegExp(String.raw`(?<![\p{L}\p{N}])${MONTH}${END}\.?\s+(\d{4})(?!\d)`, 'giu'), (m) => [{ year: +m[2]!, month: monthOf(m[1]!), day: null }]],
];

/** The dates of a text, as written and as meant, and the text without them. */
function datesOf(text: string): { found: Array<{ written: string; dates: WrittenDate[] }>; rest: string } {
  const found: Array<{ written: string; dates: WrittenDate[] }> = [];
  let rest = text;
  for (const [pattern, read] of DATES) {
    rest = rest.replace(pattern, (...args) => {
      const groups = args.slice(0, args.findIndex((a, i) => i > 0 && typeof a === 'number')) as unknown as RegExpExecArray;
      const dates = read(groups);
      if (dates.length === 0) return groups[0]!;
      found.push({ written: groups[0]!.trim().replace(/\.$/, ''), dates });
      return ' ';
    });
  }
  return { found, rest };
}

const COUNTS: ReadonlyMap<string, number> = new Map(
  ['two,zwei,deux', 'three,drei,trois', 'four,vier,quatre', 'five,fünf,cinq', 'six,sechs', 'seven,sieben,sept', 'eight,acht,huit', 'nine,neun,neuf', 'ten,zehn,dix', 'eleven,elf,onze', 'twelve,zwölf,douze'].flatMap((words, i) =>
    words.split(',').map((word) => [word, i + 2] as const),
  ),
);
const PERCENT = String.raw`\s?(?:%|percent${END}|per cent${END}|prozent${END}|pour cent${END})`;
const NUMBER = new RegExp(String.raw`\d+(?:[.,'’\u00a0\u202f ]\d{3})+(?:[.,]\d+)?(?!\d)|\d+(?:[.,]\d+)*`, 'gu');
const IS_PERCENT = new RegExp(`^${PERCENT}`, 'iu');

/** `1,000`, `1.000` and `1 000` are one number, and so are `1.5` and `1,5`. */
function plainNumber(written: string): string {
  const joined = written.replace(/[.,'’\u00a0\u202f ](?=\d{3}(?:\D|$))/g, '');
  const value = joined.replace(/,/g, '.').replace(/^0+(?=\d)/, '');
  return value.includes('.') ? value.replace(/(?<!0)0+$/, '').replace(/\.$/, '') : value;
}

function numbersOf(text: string): Array<{ written: string; value: string; percent: boolean }> {
  return [...text.matchAll(NUMBER)].map((m) => {
    const percent = IS_PERCENT.exec(text.slice(m.index + m[0].length))?.[0] ?? '';
    return { written: `${m[0]}${percent}`.trim(), value: plainNumber(m[0]), percent: percent !== '' };
  });
}

/** The numbers and dates of what a statement rests on. */
export class KnownFacts {
  private readonly numbers = new Set<string>();
  private readonly percents = new Set<string>();
  private readonly dates: WrittenDate[] = [];

  constructor(texts: Iterable<string>) {
    for (const text of texts) this.add(text);
  }

  private add(text: string): void {
    const { found, rest } = datesOf(text);
    const dates = found.flatMap((d) => d.dates);
    this.dates.push(...dates);
    // the year of a date is a number too; its day is none
    for (const d of dates) if (d.year !== null) this.numbers.add(String(d.year));
    for (const n of numbersOf(rest)) {
      this.numbers.add(n.value);
      if (n.percent) this.percents.add(n.value);
    }
    for (const [word] of text.toLowerCase().matchAll(/\p{L}+/gu)) if (COUNTS.has(word)) this.numbers.add(String(COUNTS.get(word)));
  }

  private hasDate = (d: WrittenDate): boolean =>
    this.dates.some((own) => own.month === d.month && (d.day === null || own.day === d.day) && (d.year === null || own.year === d.year || (own.year === null && this.numbers.has(String(d.year)))));

  /** The numbers and dates of `statement` that are nowhere in the sources, as it writes them. */
  missingIn(statement: string): string[] {
    const { found, rest } = datesOf(statement);
    const dates = found.filter(({ dates: all }) => !all.some(this.hasDate)).map((d) => d.written);
    const numbers = numbersOf(rest).filter((n) => !(n.percent ? this.percents : this.numbers).has(n.value));
    return [...new Set([...dates, ...numbers.map((n) => n.written)])];
  }
}

/** The lines of a text that say a date, for whoever compares what several pages say about the same day. */
export function linesWithDates(markdown: string, max: number): string[] {
  const out: string[] = [];
  for (const raw of markdown.split('\n')) {
    if (out.length >= max) break;
    const line = asRead(raw.trim().replace(/^#{1,6}\s+/, ''));
    if (line !== '' && datesOf(line).found.length > 0) out.push(line);
  }
  return out;
}
