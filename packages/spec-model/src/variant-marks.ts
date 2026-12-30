/**
 * SCP-10: the two lines that say what differs between the variants of a product (countries, editions, customers), and
 * which variants a rule holds for.
 *
 * ```
 * 3. WHEN a customer sends goods back within {Days to return} days THEN THE shop SHALL refund them
 *
 *    _Variants: not CH_
 *
 *    _Value: Days to return: 14; DE: 30; FR: 14 plus holidays_
 * ```
 *
 * - `_Variants: DE, AT_`: only for these. Codes of one dimension are alternatives; codes of two dimensions must both
 *   be true (`DE, AT, PRO`: the edition PRO in Germany or Austria). `_Variants: not CH_`: not for any that is named.
 *   Without the line a rule holds for all.
 * - `_Value: <name>: <for all>; <codes>: <value>; …_`: what differs. The value for all can be left out
 *   (`_Value: Days to return: DE: 30; AT: 14_`), and `{Days to return}` in the rule stands for it.
 *
 * The lines are read in every language, whatever the document's is, and both parsers (`ears.ts`,
 * `grammar/spec/requirements.ts`) keep them out of a criterion's text. Which codes there are is the project's
 * (`ProjectVariants`): nothing here knows them until it is told. Pure and browser-safe, without other modules: the
 * parsers run on every page of a spec. The text of one variant and the checks: `variant-view.ts`, `variant-checks.ts`.
 */
import type { SpecLanguage } from './ears-languages.ts';

export interface Variant {
  /** What the marks in the documents say (`DE`). */
  code: string;
  /** What people read (`Germany`). */
  name: string;
}

/** One way in which the product differs, such as country or edition. */
export interface VariantDimension {
  name: string;
  variants: readonly Variant[];
}

/** The variants of a project: one or two dimensions; none: the project has no variants. */
export type ProjectVariants = readonly VariantDimension[];

export const VARIANT_LIMITS = {
  dimensions: 2,
  /** In both dimensions together. */
  variants: 50,
  codeChars: 20,
  nameChars: 100,
  dimensionNameChars: 60,
  valueNameChars: 100,
  valueChars: 300,
} as const;

/** For a character class: the letters of languages that put no space between a number and what is beside it, as `收货后14天内`, `14日以内`, `14일`. */
export const UNSPACED_LETTERS = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}';

/** Letters and digits of any script, with single `.`, `_` or `-` inside: `DE`, `PRO`, `de-CH`. */
export const VARIANT_CODE_REGEX = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}._-]*[\p{L}\p{M}\p{N}])?$/u;

interface VariantWords {
  variants: string;
  not: string;
  all: string;
  value: string;
  /** What stands where a value is missing, before the variant's code. */
  noValue: string;
}

export const VARIANT_WORDS: Readonly<Record<SpecLanguage, VariantWords>> = {
  en: { variants: 'Variants', not: 'not', all: 'all', value: 'Value', noValue: 'no value for' },
  de: { variants: 'Varianten', not: 'nicht', all: 'alle', value: 'Wert', noValue: 'kein Wert für' },
  fr: { variants: 'Variantes', not: 'sauf', all: 'toutes', value: 'Valeur', noValue: 'aucune valeur pour' },
};

const WORDS = Object.values(VARIANT_WORDS);
const either = (...words: string[]) => [...new Set(words)].join('|');

const VARIANTS_LINE = new RegExp(`^\\s*(?:[-*+]\\s+)?([_*])(?:${either(...WORDS.map((w) => w.variants), 'Variant', 'Variante')})\\s*:\\s*(?!\\s)(|.*?\\S)\\s*\\1\\s*$`, 'iu');
const VALUE_LINE = new RegExp(`^\\s*(?:[-*+]\\s+)?([_*])(?:${either(...WORDS.map((w) => w.value), 'Values', 'Werte', 'Valeurs')})\\s*:\\s*(?!\\s)(|.*?\\S)\\s*\\1\\s*$`, 'iu');
const NOT = new RegExp(`^(?:${either(...WORDS.map((w) => w.not), 'except', 'außer')})(?:\\s+|$)`, 'iu');
const ALL = new RegExp(`^(?:${either(...WORDS.map((w) => w.all), 'tous')})$`, 'iu');

/** Longer lines are not marks. */
const MAX_LINE = 20_000;

/** Which variants a rule holds for. */
export interface VariantMark {
  /** `only`: for what is named; `not`: for all but what is named. */
  kind: 'only' | 'not';
  /** As written. */
  codes: string[];
}

/** A value for some variants. */
export interface VariantValueEntry {
  codes: string[];
  text: string;
}

/** What differs, by variant. */
export interface VariantValue {
  name: string;
  /** For every variant without a value of its own; null: none is given. */
  base: string | null;
  entries: VariantValueEntry[];
}

/** The sign of a line break at the end of a line, as an editor writes the one of Shift and Enter. */
export const LINE_BREAK = /(?<!\\)((?:\\\\)*)\\(?=\s*$)/;

/** The line without the escapes an editor writes before signs of Markdown (`snake\_case`), and without a line break's. */
const plain = (line: string): string => line.normalize('NFC').replace(LINE_BREAK, '$1').replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, '$1');

/** One key for codes, names and values that differ only in case, spaces or the form of their letters. */
export const variantKey = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

const codesOf = (text: string): string[] =>
  text
    .replace(/\.$/, '')
    .split(/(?:(?<!\s)\s+)?[,+]\s*/)
    .map((c) => c.trim())
    .filter((c) => c !== '');

/** Whether a text can be a code: the words of the marks themselves cannot. */
export function isVariantCode(text: string): boolean {
  return [...text].length <= VARIANT_LIMITS.codeChars && VARIANT_CODE_REGEX.test(text) && !NOT.test(text) && !ALL.test(text);
}

/**
 * A line that says which variants a rule holds for, read; undefined for every other line. `_Variants: all_` is read as
 * "not for: nobody", which is what no line at all says.
 */
export function readVariantMark(line: string): VariantMark | undefined {
  const m = line.length > MAX_LINE ? null : VARIANTS_LINE.exec(plain(line));
  if (!m) return undefined;
  const text = m[2]!.replace(/\.$/, '').trim();
  if (ALL.test(text)) return { kind: 'not', codes: [] };
  const not = NOT.exec(text);
  return not ? { kind: 'not', codes: codesOf(text.slice(not[0].length)) } : { kind: 'only', codes: codesOf(text) };
}

/** A line that says what differs, read; undefined for every other line. One without any value has no `entries` and a null `base`. */
export function readVariantValue(line: string): VariantValue | undefined {
  const m = line.length > MAX_LINE ? null : VALUE_LINE.exec(plain(line));
  if (!m) return undefined;
  const parts = m[2]!.split(';').map((p) => p.trim());
  const first = /^([^:]*?)(?<!\s)\s*:\s*(.*)$/s.exec(parts[0]!);
  if (!first) return { name: parts[0]!, base: null, entries: [] };
  const entries: VariantValueEntry[] = [];
  let base: string | null = null;
  // the value for all comes first, unless what stands there is a value for some variants already (`Days: DE: 30; …`)
  const head = forAll(first[2]!);
  const own = entryOf(head);
  if (own) entries.push(own);
  else if (head !== '') base = head;
  for (const written of parts.slice(1)) {
    const part = forAll(written);
    const entry = part === written ? entryOf(part) : null;
    if (entry) entries.push(entry);
    // a part that names nobody goes on with the value before it: whoever wrote it did not know that `;` separates
    else if (part !== '') {
      const last = entries.at(-1);
      if (last) last.text = `${last.text}; ${part}`.replace(/^; /, '');
      else base = base === null ? part : `${base}; ${part}`;
    }
  }
  return { name: first[1]!, base, entries };
}

/** Whether a line is one of the two: for whom a rule holds, or what differs in it. */
export const isVariantLine = (line: string): boolean => /^\s*(?:[-*+]\s+)?[_*]/.test(line) && (readVariantMark(line) !== undefined || readVariantValue(line) !== undefined);

/** `all: 14` as `14`: whoever writes out that a value is for all. */
function forAll(part: string): string {
  const m = /^(\S+?)\s*:\s+(.*)$/s.exec(part);
  return m && ALL.test(m[1]!) ? m[2]! : part;
}

/** `DE, PRO: 30` as its codes and the text; null when what stands before the colon is no list of codes (`9:30`, `on workdays: 5`). */
function entryOf(part: string): VariantValueEntry | null {
  const m = /^([^:]*?)(?<!\s)\s*:(?:\s+(.*)|)$/s.exec(part);
  if (!m) return null;
  const codes = codesOf(m[1]!);
  return codes.length > 0 && codes.every(isVariantCode) ? { codes, text: (m[2] ?? '').trim() } : null;
}

const colonOf = (language: SpecLanguage) => (language === 'fr' ? ' :' : ':');
/** A text that can stand in a mark: on one line, and without what would end it or start another part. */
export const markText = (text: string): string => text.replace(/[\s\u0085\u2028\u2029]+/g, ' ').replace(/^[_*\s]+|(?<![_*\s])[_*\s]+$/g, '');

/** The mark's line, `_Variants: not DE, AT_`, in the document's language. */
export function formatVariantMark(mark: VariantMark, language: SpecLanguage): string {
  const w = VARIANT_WORDS[language];
  const codes = mark.codes.map(markText).join(', ');
  const said = mark.kind === 'only' ? codes : codes === '' ? w.all : `${w.not} ${codes}`;
  return `_${w.variants}${colonOf(language)} ${said}_`;
}

/** What a value says without the line's own word: `Days to return: 14; DE: 30`. */
export function variantValueText(value: VariantValue, language: SpecLanguage = 'en'): string {
  const colon = colonOf(language);
  const entries = value.entries.map((e) => `${e.codes.map(markText).join(', ')}${colon} ${markText(e.text)}`);
  const parts = [...(value.base === null ? [] : [markText(value.base)]), ...entries];
  return `${markText(value.name)}${colon} ${parts.join('; ')}`;
}

/** The value's line, `_Value: Days to return: 14; DE: 30_`, in the document's language. */
export const formatVariantValue = (value: VariantValue, language: SpecLanguage): string => `_${VARIANT_WORDS[language].value}${colonOf(language)} ${variantValueText(value, language)}_`;

// ── which variants ─────────────────────────────────────────────────────────

/** One variant of each dimension that is chosen, by code; a dimension without one stays open. */
export type VariantSelection = readonly string[];

/** Codes of a mark or a value as they are compared: the keys of each dimension, and those that no variant has. */
interface SortedCodes {
  byDimension: string[][];
  unknown: string[];
}

/** The codes of the project, by what they are compared with. */
export class VariantIndex {
  private readonly byKey = new Map<string, { dimension: number; variant: Variant }>();
  private readonly sortedCodes = new WeakMap<readonly string[], SortedCodes>();
  private readonly weighed = new WeakMap<VariantValue, WeighedEntry[]>();

  constructor(readonly variants: ProjectVariants) {
    variants.forEach((d, dimension) => {
      for (const variant of d.variants) if (!this.byKey.has(variantKey(variant.code))) this.byKey.set(variantKey(variant.code), { dimension, variant });
    });
  }

  /** The variant of a written code, whatever its case; undefined for a code the project does not have. */
  find(code: string): { dimension: number; variant: Variant } | undefined {
    return this.byKey.get(variantKey(code));
  }

  /** The codes of one list, sorted once: the checks ask for every combination of the variants. */
  sorted(codes: readonly string[]): SortedCodes {
    const known = this.sortedCodes.get(codes);
    if (known) return known;
    const out: SortedCodes = { byDimension: this.variants.map(() => []), unknown: [] };
    for (const code of codes) {
      const found = this.find(code);
      if (found) out.byDimension[found.dimension]!.push(variantKey(code));
      else out.unknown.push(code);
    }
    this.sortedCodes.set(codes, out);
    return out;
  }

  /** A value's entries, those that name more dimensions first, then as they are written; without those of a code nobody knows. */
  entries(value: VariantValue): readonly WeighedEntry[] {
    const known = this.weighed.get(value);
    if (known) return known;
    const out = value.entries
      .map((entry) => ({ entry, ...this.sorted(entry.codes) }))
      .filter((e) => e.unknown.length === 0 && e.entry.codes.length > 0)
      .map(({ entry, byDimension }) => ({ entry, byDimension, weight: byDimension.filter((c) => c.length > 0).length }))
      .sort((a, b) => b.weight - a.weight);
    this.weighed.set(value, out);
    return out;
  }

  /** The chosen variant of each dimension (its key), null where none is; undefined when a code is unknown or a dimension has two. */
  chosen(selection: VariantSelection): Array<string | null> | undefined {
    const out: Array<string | null> = this.variants.map(() => null);
    for (const code of selection) {
      const found = this.find(code);
      if (!found || (out[found.dimension] !== null && out[found.dimension] !== variantKey(found.variant.code))) return undefined;
      out[found.dimension] = variantKey(found.variant.code);
    }
    return out;
  }

  /** The codes as the project writes them, in its order, each once; codes it does not have as they are, at the end. */
  inOrder(codes: readonly string[]): string[] {
    const known = new Set(codes.map(variantKey));
    const mine = this.variants.flatMap((d) => d.variants).filter((v) => known.has(variantKey(v.code)));
    return [...mine.map((v) => v.code), ...codes.filter((c, i) => !this.find(c) && codes.findIndex((x) => variantKey(x) === variantKey(c)) === i)];
  }
}

/** `yes`, `no`, or what is left to say about the dimensions nobody chose. */
export type Holds = 'yes' | 'no' | VariantMark;

/**
 * Whether a rule with this mark holds for the chosen variant. A code the project does not have decides nothing: the rule
 * stays, with the code in what is left of its mark, so that a typing error never makes a rule disappear.
 */
export function holdsFor(mark: VariantMark | undefined, index: VariantIndex, chosen: ReadonlyArray<string | null>): Holds {
  if (!mark) return 'yes';
  const { byDimension, unknown } = index.sorted(mark.codes);
  /** The codes, as written, of the dimensions nobody chose. */
  const open = (withUnknown: boolean) => mark.codes.filter((c) => (index.find(c) ? chosen[index.find(c)!.dimension] === null : withUnknown));
  if (mark.kind === 'not') {
    if (byDimension.some((codes, d) => chosen[d] !== null && codes.includes(chosen[d]!))) return 'no';
    const left = unknown.length === 0 && !chosen.includes(null) ? [] : open(true);
    return left.length === 0 ? 'yes' : { kind: 'not', codes: left };
  }
  const others = byDimension.some((codes, d) => codes.length > 0 && chosen[d] !== null && !codes.includes(chosen[d]!));
  // what is written wrong may have been this one
  if (others && unknown.length === 0) return 'no';
  if (others || mark.codes.length === 0 || unknown.length === mark.codes.length) return { kind: 'only', codes: mark.codes };
  const left = chosen.includes(null) ? open(false) : [];
  return left.length === 0 ? 'yes' : { kind: 'only', codes: left };
}

/** The value for the chosen variant; what is left of it where a dimension is open and it still differs; `missing` when there is none. */
export type ValueFor = { text: string } | { left: VariantValue } | 'missing';

/** `weight`: how many dimensions it names. */
interface WeighedEntry {
  entry: VariantValueEntry;
  byDimension: string[][];
  weight: number;
}

/** An empty text is no value: a place in a list that nobody filled in. */
const said = (text: string | null): string | null => (text === null || text.trim() === '' ? null : text);

export function valueFor(value: VariantValue, index: VariantIndex, chosen: ReadonlyArray<string | null>): ValueFor {
  const left: VariantValueEntry[] = [];
  /** How many dimensions the entry names that counts for a variant of the one open dimension. */
  const counted = new Map<string, number>();
  const oneOpen = chosen.filter((c) => c === null).length === 1;
  let whole: string | null | undefined;
  // more dimensions named win over fewer, then the one written first
  for (const { entry, byDimension, weight } of index.entries(value)) {
    if (byDimension.some((codes, d) => codes.length > 0 && chosen[d] !== null && !codes.includes(chosen[d]!))) continue;
    const open = chosen.includes(null) ? entry.codes.filter((c) => chosen[index.find(c)!.dimension] === null) : [];
    if (open.length > 0) {
      // the value that names more has won for these already: beside it, this one would read as a second value for them
      const codes = oneOpen ? open.filter((c) => (counted.get(variantKey(c)) ?? weight) === weight) : open;
      for (const c of codes) counted.set(variantKey(c), weight);
      if (codes.length > 0) left.push({ codes, text: entry.text });
    } else {
      whole = said(entry.text);
      break;
    }
  }
  const base = whole === undefined ? said(value.base) : whole;
  if (left.length > 0) return { left: { name: value.name, base, entries: left } };
  return base === null ? 'missing' : { text: base };
}

/** Two values that both claim the chosen variant, where neither names more dimensions and they differ: nobody can tell which counts. */
export function valuesInDoubt(value: VariantValue, index: VariantIndex, chosen: ReadonlyArray<string | null>): [VariantValueEntry, VariantValueEntry] | null {
  const mine = index.entries(value).filter(({ byDimension }) => byDimension.every((codes, d) => codes.length === 0 || (chosen[d] !== null && codes.includes(chosen[d]!))));
  const [first] = mine;
  const other = first && mine.find((e) => e !== first && e.weight === first.weight && variantKey(e.entry.text) !== variantKey(first.entry.text));
  return other ? [first.entry, other.entry] : null;
}

// ── every combination ──────────────────────────────────────────────────────

/** Every combination of the project's variants, one of each dimension: at most 25 times 25. */
export function variantCombinations(variants: ProjectVariants): string[][] {
  return variants.reduce<string[][]>((all, d) => all.flatMap((codes) => d.variants.map((v) => [...codes, v.code])), variants.length === 0 ? [] : [[]]);
}

/**
 * Combinations as people name them: a whole dimension that does not matter is left out (`DE`, not `DE · PRO` and
 * `DE · BASIC`); at most `most`, and how many more there are.
 */
export function nameCombinations(combinations: ReadonlyArray<readonly string[]>, variants: ProjectVariants, most = 5): { names: string[]; more: number } {
  let names = combinations.map((c) => c.join(' · '));
  if (variants.length === 2) {
    const [first, second] = [variants[0]!.variants.length, variants[1]!.variants.length];
    const by = (d: 0 | 1) => {
      const groups = new Map<string, string[]>();
      for (const c of combinations) groups.set(c[d]!, [...(groups.get(c[d]!) ?? []), c[1 - d]!]);
      return groups;
    };
    const [rows, columns] = [by(0), by(1)];
    if ([...columns.values()].every((g) => g.length === first)) names = [...columns.keys()];
    else if ([...rows.values()].some((g) => g.length === second)) names = [...rows].flatMap(([code, g]) => (g.length === second ? [code] : g.map((other) => `${code} · ${other}`)));
  }
  return { names: names.slice(0, most), more: Math.max(0, names.length - most) };
}
