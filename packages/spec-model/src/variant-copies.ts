/**
 * SCP-10: a document that was copied for one variant (a country, a customer) compared with the common text, and what the
 * common text has to say so that the copy is not needed any more: the text of the variant is then what the copy says, and
 * the text of every other variant stays as it is.
 *
 * - The same rule in both: nothing to write.
 * - A number or an amount in it differs: a value (`{Days}` with `_Value: Days: 14; DE: 30_`).
 * - It says something else: the common rule is not for the variant, and the copy's rule is added only for it.
 * - Only the common text has it: it is not for the variant. Only the copy has it: it is added only for the variant.
 * - What no mark can say (a title, a user story, a drawing) is named, and a person or the agent settles it.
 *
 * It compares words, not meaning: a correction that reached one text only looks like a difference between the variants
 * here. So each difference is looked at and then suggested on its own. Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';
import { plainRuleText, splitRuleRef } from './feature-rules.ts';
import { compareRules } from './rule-comparison.ts';
import { holdsFor, markText, VARIANT_LIMITS, VariantIndex, valueFor, variantKey, type ProjectVariants, type VariantMark, type VariantValue } from './variant-marks.ts';
import { ownLines, placeholdersIn, unitName, ValueFinder, variantUnits, variantView, withVariantLines, type VariantUnit } from './variant-view.ts';

/** `value`, `wording`, `missing` (the copy lacks it) and `added` are written by marks; `also`: another variant's rule is this one's too; `other`: no mark can say it. */
export const COPY_DIFFERENCE_KINDS = ['value', 'wording', 'missing', 'added', 'also', 'other'] as const;
export type CopyDifferenceKind = (typeof COPY_DIFFERENCE_KINDS)[number];

/** Words of a rule that become the name of a value: the `nth` (from 0) of the `of` places where `old` stands in the rule's text. */
export interface CopyTextChange {
  old: string;
  nth: number;
  of: number;
  text: string;
}

export interface CopyEdit {
  /** Its place in the units of the common text. */
  at: number;
  mark: VariantMark | null;
  values: VariantValue[];
  texts: CopyTextChange[];
}

export interface CopyValue {
  name: string;
  /** For the others; null: the value was there, without one. */
  base: string | null;
  copy: string;
}

export interface CopyDifference {
  /** The same for the same two texts, wherever they stand. */
  id: string;
  kind: CopyDifferenceKind;
  /** What the rule is called in the common text and in the copy: its number, or its first words. */
  rule: string | null;
  copyRule: string | null;
  base: string | null;
  copy: string | null;
  /** What differs word for word; empty where the rule reads otherwise. */
  values: CopyValue[];
  edits: CopyEdit[];
  /** A new part of the common text, before this line of it (0-based). */
  addition: { before: number; markdown: string } | null;
}

export interface CopyComparison {
  /** Rules, items, paragraphs and sections that are in both and say the same. */
  same: number;
  differences: CopyDifference[];
}

export interface CopyOptions {
  language?: SpecLanguage;
  /** Names for the values of a difference, by its id, in their order. None at all: the copy's wording becomes a rule of its own. */
  names?: ReadonlyMap<string, readonly string[]>;
}

/** Longer rules are compared as a whole. */
const TOKENS_MAX = 600;
/** Different places in one rule that values can hold; more read as another wording. */
const VALUES_IN_RULE = 3;
const VALUE_WORDS = 6;
/** More different words than this share, and the rule says something else. */
const VALUE_SHARE = 0.5;

const tidy = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').trim();
const keyOf = (text: string): string => variantKey(text).replace(/(?<![\s.;,])[\s.;,]+$/, '');

/** A short sign of some texts (FNV-1a), the same in the browser and on the server. */
function signOf(...texts: string[]): string {
  let h = 0x811c9dc5;
  for (const ch of texts.join('\u0000')) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h.toString(36).padStart(7, '0');
}

/** A number, an amount or a time: what differs between variants without the rule being another one. */
const NUMBER = /\p{N}|[€$£¥%]|(?<!\p{L})(?:EUR|USD|CHF|GBP|JPY|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|deux|trois|quatre|cinq|sept|huit|neuf|dix|onze|douze)(?!\p{L})/u;
/** What belongs to a number: `14 days` is a value rather than `14`, so that another variant can have `14 days plus holidays`. */
const CURRENCY = /^(?:[€$£¥]|EUR|USD|CHF|GBP|JPY|[A-Z]{3})$/u;
const UNIT = /^(?:[%€$£¥]|EUR|USD|CHF|GBP|JPY|[Kk]?[gmW]|[kcm]m|m[gls]|[KMGT]B|percent|Prozent|pour|(?:second|minute|hour|day|week|month|quarter|year|time|euro|dollar|attempt|tr(?:y|ie))s?|(?:Sekunde|Minute|Stunde|Woche)n?|(?:Tag|Monat|Jahr)(?:en?)?|Euro|Versuche?|Mal|(?:seconde|minute|heure|jour|semaine|an|année|fois|essai|euro)s?|mois|工作日|自然日|星期|个月|分钟|小时|美元|欧元|[天日周月年秒元分次件人倍])$/u;
const WORD = /[\p{L}\p{N}]/u;
/** Chinese and Japanese have no spaces: a number is a word of its own there, and so is a unit and each other character. */
const HAN = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}]';
const HAN_CHARACTER = new RegExp(`^${HAN}$`, 'u');
const HAN_UNIT = '工作日|自然日|星期|个月|分钟|小时|美元|欧元';
const LETTERS = `(?:(?!${HAN})[\\p{L}\\p{M}\\p{N}])+`;
const TOKEN = new RegExp(`\\{[^{}\\n]{1,200}\\}|${HAN_UNIT}|${HAN}|${LETTERS}(?:[.,:'’/-]${LETTERS})*|[^\\s]`, 'gu');
/** Signs of Markdown and of the marks: a text with one of them is no value. */
const NOT_IN_VALUE = /[*_`~[\](){}<>|\\;]/;

/** One word of a rule as it reads for the variant; `value`: it stands for `{name}` in the common text. */
interface Token {
  text: string;
  value: { name: string; owner: number; value: VariantValue } | null;
  /** Where it is in the text of its own line; the words of a value have the place of its name. */
  line: number;
  from: number;
  to: number;
}

const plainTokens = (text: string, line: number): Token[] => [...text.matchAll(TOKEN)].map((m) => ({ text: m[0], value: null, line, from: m.index, to: m.index + m[0].length }));

interface Side {
  markdown: string;
  lines: string[];
  units: VariantUnit[];
  /** The document's title, when only this one of the two has one: what is below it is then compared as if nothing were above it. */
  title: number | null;
  /** What each says, word by word, with the values of the variant. */
  texts: string[];
  /** The same as a person reads it. */
  shown: string[];
  /** Its code: drawings, examples. */
  code: string[];
  children: Map<number | null, number[]>;
}

/** The headings that are inside no other one, with their level. */
const topHeadings = (markdown: string, units: readonly VariantUnit[]): Array<{ at: number; level: number }> => {
  const lines = markdown.split(/\r?\n/);
  return units.flatMap((u, at) => (u.kind === 'heading' && u.parent === null ? [{ at, level: /#+/.exec(lines[u.line]!)![0].length }] : []));
};

/**
 * The title of a document whose counterpart has none: an imported feature begins with its name, one that was written in
 * the app begins with its first section. Taken for a section, it would stand between each rule and the same one there.
 */
function onlyTitle(markdown: string, units: readonly VariantUnit[], other: string, others: readonly VariantUnit[]): number | null {
  const [title, second] = topHeadings(markdown, units);
  if (!title || second || units[title.at]!.mark || !units.some((u) => u.parent === title.at && u.kind === 'heading')) return null;
  const there = topHeadings(other, others);
  const [first] = there;
  // an empty copy: nothing of the document is for the variant, which one mark at the title says
  if (!first) return null;
  // one section that has all the others in it is a title too
  const both = there.length === 1 && first.level <= title.level && others.some((u) => u.parent === first.at && u.kind === 'heading');
  return both || there.some(({ at }) => keyOf(others[at]!.text) === keyOf(units[title.at]!.text)) ? null : title.at;
}

function sideOf(markdown: string, read: VariantUnit[], title: number | null, wordsOf: (line: string, at: number) => readonly Token[]): Side {
  const lines = markdown.split(/\r?\n/);
  const units = title === null ? read : read.map((u) => (u.parent === title ? { ...u, parent: null } : u));
  const children = new Map<number | null, number[]>();
  units.forEach((u, at) => at !== title && children.set(u.parent, [...(children.get(u.parent) ?? []), at]));
  return {
    markdown,
    lines,
    units,
    title,
    children,
    texts: units.map((_, at) => joined(ownText(units, at, lines).flatMap((l) => wordsOf(l.text, at)))),
    shown: units.map((_, at) => plainRuleText(tidy(ownText(units, at, lines).map((l) => filled(l.text, wordsOf(l.text, at))).join(' ')))),
    code: units.map((u) => tidy(u.code.map((i) => lines[i]!).join(' '))),
  };
}

const joined = (tokens: readonly Pick<Token, 'text'>[]): string => tidy(tokens.map((t) => t.text).join(' '));

/** A line with its values in place of their names. */
function filled(line: string, tokens: readonly Token[]): string {
  let text = '';
  let at = 0;
  for (const t of tokens) {
    if (!t.value || t.from < at) continue;
    const { value } = t.value;
    text += line.slice(at, t.from) + (t.text === NO_VALUE ? line.slice(t.from, t.to) : tokens.filter((x) => x.from === t.from && x.value?.value === value).map((x) => x.text).join(' '));
    at = t.to;
  }
  return text + line.slice(at);
}

/** The text of a rule, line by line, without its marker, its number and its id. */
function ownText(units: readonly VariantUnit[], at: number, lines: readonly string[]): Array<{ line: number; from: number; text: string }> {
  const unit = units[at]!;
  return [...ownLines(units, at)].map((line) => {
    const whole = lines[line]!;
    if (line !== unit.line) return { line, from: /^\s*/.exec(whole)![0].length, text: whole.trim() };
    const marker = /^\s*(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?/.exec(whole)![0].length;
    const { rest } = splitRuleRef(whole.slice(marker).trimEnd());
    // `Requirement 3: Returns`, `2.1 Returns`: the place is not the title
    const place = unit.kind !== 'heading' ? null : /^\d+$/.test(unit.id ?? '') ? /^\D*\d+[ \t]*[.:)–-]?[ \t]*/u : /^\d+(?:\.\d+)*[.)]?[ \t]+/;
    const text = place ? rest.replace(place, '') : rest;
    return { line, from: whole.trimEnd().length - text.length, text };
  });
}

/** The places of the common subsequence of two lists of words. */
function sharedWords(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const width = b.length + 1;
  const length = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) length[i * width + j] = a[i] === b[j] ? length[(i + 1) * width + j + 1]! + 1 : Math.max(length[(i + 1) * width + j]!, length[i * width + j + 1]!);
  const out: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out.push([i++, j++]);
    else if (length[(i + 1) * width + j]! >= length[i * width + j + 1]!) i++;
    else j++;
  }
  return out;
}

interface Hunk {
  from: number;
  to: number;
  copyFrom: number;
  copyTo: number;
}

/** In place of a value that nobody gave for the variant. */
const NO_VALUE = '\u0001';

/** Two characters of Chinese are about one word. */
const wordCount = (tokens: readonly string[]): number => {
  const words = tokens.filter((t) => WORD.test(t));
  const characters = words.filter((t) => HAN_CHARACTER.test(t)).length;
  return words.length - characters + Math.ceil(characters / 2);
};
const wordsIn = (tokens: readonly { text: string }[]): number => wordCount(tokens.map((t) => t.text));

class Copies {
  private readonly index: VariantIndex;
  private readonly chosen: ReadonlyArray<string | null>;
  private readonly finder: ValueFinder;
  private readonly base: Side;
  private readonly copy: Side;
  /** Whether each rule of the common text is for the variant today. */
  private readonly holds: boolean[];
  private readonly partner = new Map<number, number>();
  private readonly taken = new Set<number>();
  private readonly ids = new Map<string, number>();
  private readonly names = new Set<string>();
  /** Values that a difference before gave the variant already: `{Days}` stands in more than one rule. */
  private readonly given = new Map<VariantValue, string>();
  /** The next number of each numbered list. */
  private readonly next = new Map<number | null, number>();
  /** The rules that read otherwise, to be written as one more rule each. */
  private readonly wordings: Array<() => void> = [];
  readonly out: CopyComparison = { same: 0, differences: [] };

  constructor(
    base: string,
    copy: string,
    private readonly kind: string,
    variants: ProjectVariants,
    private readonly code: string,
    private readonly options: CopyOptions,
  ) {
    this.index = new VariantIndex(variants);
    this.chosen = this.index.chosen([code])!;
    this.code = this.index.inOrder([code])[0]!;
    const units = variantUnits(base, kind);
    this.finder = new ValueFinder(units);
    for (const unit of units) for (const { value } of unit.values) this.names.add(variantKey(value.name));
    // what is written for the variant in the copy itself is read as it is for it
    const own = variantView(copy, kind, variants, [code], { language: options.language ?? 'en' })!.markdown;
    const theirs = variantUnits(own, kind);
    this.base = sideOf(base, units, onlyTitle(base, units, own, theirs), (line, at) => this.tokens(line, 0, at));
    this.copy = sideOf(own, theirs, onlyTitle(own, theirs, base, units), (line) => plainTokens(line, 0));
    this.holds = [];
    units.forEach((u) => this.holds.push(holdsFor(u.mark?.mark, this.index, this.chosen) !== 'no' && (u.parent === null || this.holds[u.parent]!)));
  }

  /** The words of a line of the common text as they are for the variant. */
  private tokens(line: string, number: number, at: number): Token[] {
    return [...line.matchAll(TOKEN)].flatMap((m): Token[] => {
      const place = { line: number, from: m.index, to: m.index + m[0].length };
      const name = placeholdersIn(m[0])[0];
      const found = name === undefined ? undefined : this.finder.find(name, at);
      if (!found) return [{ ...place, text: m[0], value: null }];
      const value = { name: found.value.name, owner: found.owner, value: found.value };
      // nobody gave one, or it differs in the other dimension: only the copy can say it
      const now = valueFor(found.value, this.index, this.chosen);
      const text = this.given.get(found.value) ?? (now !== 'missing' && 'text' in now ? now.text : NO_VALUE);
      return (text.match(TOKEN) ?? [NO_VALUE]).map((t) => ({ ...place, text: t, value }));
    });
  }

  compare(): CopyComparison {
    this.children(null, null);
    this.moved();
    for (const at of this.base.units.keys()) {
      if (!this.holds[at] || at === this.base.title) continue;
      const other = this.partner.get(at);
      const { parent } = this.base.units[at]!;
      // what is inside a part that is not for the variant is not for it either
      if (other === undefined) {
        if (parent === null || this.partner.has(parent)) this.missing(at);
      } else this.pair(at, other);
    }
    for (const at of this.copy.units.keys()) {
      const { parent } = this.copy.units[at]!;
      if (!this.taken.has(at) && at !== this.copy.title && (parent === null || this.taken.has(parent))) this.added(at);
    }
    // most of them only say the same in other words and are not taken: the next number is for what is new
    for (const write of this.wordings) write();
    // in the order of their numbers, which is the one they are written in
    const isLate = (d: CopyDifference) => d.kind === 'wording';
    return { ...this.out, differences: [...this.out.differences.filter((d) => !isLate(d)), ...this.out.differences.filter(isLate)] };
  }

  // ── which is which ──

  private readonly join = (at: number, other: number) => {
    this.partner.set(at, other);
    this.taken.add(other);
  };

  /** Pairs what is inside two parts that are one, section by section. */
  private children(at: number | null, other: number | null): void {
    const mine = (this.base.children.get(at) ?? []).filter((i) => this.holds[i]);
    const theirs = this.copy.children.get(other) ?? [];
    for (const heading of [true, false]) {
      const is = (u: VariantUnit) => (u.kind === 'heading') === heading;
      const a = mine.filter((i) => is(this.base.units[i]!));
      const b = theirs.filter((i) => is(this.copy.units[i]!));
      const free = () => [a.filter((i) => !this.partner.has(i)), b.filter((i) => !this.taken.has(i))] as const;
      // an id that is no place in the document stays with its rule
      const ids = Map.groupBy(b, (i) => this.stableId(this.copy, i));
      for (const i of a) {
        const id = this.stableId(this.base, i);
        const same = id === null ? undefined : ids.get(id);
        if (same?.length === 1 && !this.taken.has(same[0]!)) this.join(i, same[0]!);
      }
      const texts = Map.groupBy(free()[1], (i) => keyOf(this.copy.texts[i]!));
      for (const i of free()[0]) {
        const found = texts.get(keyOf(this.base.texts[i]!))?.find((j) => !this.taken.has(j));
        if (found !== undefined) this.join(i, found);
      }
      const [x, y] = free();
      // a section is what is in it, not only its title
      const said = (side: Side, i: number) => ({ code: [], text: heading ? this.inside(side, i) : side.texts[i]! });
      for (const pair of compareRules(x.map((i) => said(this.base, i)), y.map((i) => said(this.copy, i)))) {
        if (pair.first === null || pair.second === null || this.partner.has(x[pair.first]!) || this.taken.has(y[pair.second]!)) continue;
        this.join(x[pair.first]!, y[pair.second]!);
      }
    }
    for (const i of mine) if (this.partner.has(i)) this.children(i, this.partner.get(i)!);
  }

  private stableId(side: Side, at: number): string | null {
    const { id } = side.units[at]!;
    return id === null || /^\d/.test(id) || this.kind === 'requirements' || this.kind === 'bugfix' ? null : id;
  }

  private inside(side: Side, at: number): string {
    const texts: string[] = [];
    for (let i = at; i < side.units.length && (i === at || side.units[i]!.line < side.units[at]!.endLine); i++) if (side !== this.base || this.holds[i]) texts.push(side.texts[i]!);
    return texts.join(' ').slice(0, 4_000);
  }

  /** A rule that stands in another section of the copy is the same rule. */
  private moved(): void {
    const free = Map.groupBy(
      [...this.copy.units.keys()].filter((i) => !this.taken.has(i) && this.copy.units[i]!.kind !== 'heading'),
      (i) => keyOf(this.copy.texts[i]!),
    );
    this.base.units.forEach((u, i) => {
      if (!this.holds[i] || this.partner.has(i) || u.kind === 'heading') return;
      const found = free.get(keyOf(this.base.texts[i]!))?.find((j) => !this.taken.has(j) && this.copy.units[j]!.kind === u.kind && this.bare(this.copy, j) && this.bare(this.base, i));
      if (found !== undefined) this.join(i, found);
    });
  }

  private readonly bare = (side: Side, at: number): boolean => !side.children.has(at);

  // ── what differs ──

  private add(kind: CopyDifferenceKind, at: number | null, other: number | null, more: Partial<Pick<CopyDifference, 'values' | 'edits' | 'addition' | 'base' | 'copy' | 'id'>> = {}): void {
    const base = at === null ? null : this.base.shown[at]!;
    const copy = other === null ? null : this.copy.shown[other]!;
    this.out.differences.push({
      id: more.id ?? this.id(base, copy),
      kind,
      rule: at === null ? null : unitName(this.base.units[at]!),
      copyRule: other === null ? null : unitName(this.copy.units[other]!),
      base,
      copy,
      values: [],
      edits: [],
      addition: null,
      ...more,
    });
  }

  private id(base: string | null, copy: string | null): string {
    const sign = signOf(this.code, base ?? '\u0002', copy ?? '\u0002');
    const times = this.ids.get(sign) ?? 0;
    this.ids.set(sign, times + 1);
    return times === 0 ? sign : `${sign}-${times + 1}`;
  }

  private linesOf(at: number): Pick<CopyEdit, 'at' | 'mark' | 'values' | 'texts'> {
    const { mark, values } = this.base.units[at]!;
    return { at, mark: mark?.mark ?? null, values: values.map((v) => v.value), texts: [] };
  }

  /** The mark of a rule that is not for the variant any more; null when it was for nobody else. */
  private without(mark: VariantMark | null): VariantMark | null {
    if (mark?.kind !== 'only') return { kind: 'not', codes: this.index.inOrder([...(mark?.codes ?? []), this.code]) };
    const codes = mark.codes.filter((c) => variantKey(c) !== variantKey(this.code));
    const { dimension } = this.index.find(this.code)!;
    // `DE, PRO` without DE would be for every PRO
    return codes.some((c) => this.index.find(c)?.dimension === dimension) ? { kind: 'only', codes } : null;
  }

  /** Whether a mark can stand at the rule: not at what a requirement says before its criteria, which is the requirement's. */
  private markable(at: number): boolean {
    const { units } = this.base;
    if (this.kind !== 'requirements') return true;
    for (let p = units[at]!.parent; p !== null; p = units[p]!.parent) if (units[p]!.id !== null) return units[at]!.kind === 'item' && units[at]!.id !== null;
    return true;
  }

  private missing(at: number): void {
    const edit = this.linesOf(at);
    const mark = this.markable(at) ? this.without(edit.mark) : null;
    if (mark) this.add('missing', at, null, { edits: [{ ...edit, mark }] });
    else this.add('other', at, null);
  }

  private pair(at: number, other: number): void {
    const [base, copy] = [this.base.texts[at]!, this.copy.texts[other]!];
    if (this.base.code[at] !== this.copy.code[other]) return this.add('other', at, other, { base: tidy(`${this.base.shown[at]} ${this.base.code[at]}`), copy: tidy(`${this.copy.shown[other]} ${this.copy.code[other]}`) });
    const kind = this.base.units[at]!.kind;
    // the words may have a value that a rule before gave
    const now = joined(ownText(this.base.units, at, this.base.lines).flatMap((l) => this.tokens(l.text, 0, at)));
    if (keyOf(now) === keyOf(copy)) {
      this.out.same++;
      return;
    }
    const id = this.id(base, copy);
    const names = this.options.names?.get(id);
    const values = names?.length === 0 ? null : this.valuesOf(at, other, names);
    if (values) return this.add('value', at, other, { id, ...values });
    const mark = this.markable(at) && kind !== 'heading' && !this.copy.children.has(other) && !this.base.children.has(at) ? this.without(this.linesOf(at).mark) : null;
    const place = this.out.differences.length;
    this.add('other', at, other, { id });
    if (!mark) return;
    this.wordings.push(() => {
      const addition = this.addition(other, at);
      if (addition) this.out.differences[place] = { ...this.out.differences[place]!, kind: 'wording', edits: [{ ...this.linesOf(at), mark }], addition };
    });
  }

  private added(other: number): void {
    const copy = this.copy.texts[other]!;
    // another variant's rule reads the same: it is this one's too
    if (this.copy.units[other]!.kind !== 'heading' && !this.copy.children.has(other)) {
      const at = this.base.units.findIndex((u, i) => !this.holds[i] && u.mark !== null && (u.parent === null || this.holds[u.parent]!) && u.kind !== 'heading' && !this.partner.has(i) && keyOf(this.base.texts[i]!) === keyOf(copy));
      const mark = at < 0 ? null : this.with(this.base.units[at]!.mark!.mark);
      if (mark) {
        this.partner.set(at, other);
        return this.add('also', at, other, { edits: [{ ...this.linesOf(at), mark: mark.kind === 'not' && mark.codes.length === 0 ? null : mark }] });
      }
    }
    const addition = this.addition(other);
    if (!addition) return this.add('other', null, other);
    // sections of one name with other rules in them are not the same difference
    const { line, endLine } = this.copy.units[other]!;
    const inside = this.copy.children.has(other) ? this.copy.lines.slice(line, endLine).join('\n').trim() : null;
    this.add('added', null, other, { addition, ...(inside === null ? {} : { id: this.id(null, inside) }) });
  }

  private with(mark: VariantMark): VariantMark | null {
    if (mark.kind === 'not') return { kind: 'not', codes: mark.codes.filter((c) => variantKey(c) !== variantKey(this.code)) };
    // `AT, PRO`: for DE it would have to say "DE, PRO" besides
    const same = mark.codes.every((c) => this.index.find(c)?.dimension === this.index.find(this.code)!.dimension);
    return same ? { kind: 'only', codes: this.index.inOrder([...mark.codes, this.code]) } : null;
  }

  // ── values ──

  /** The rule's differences as values: null when it reads otherwise, or more than numbers differ and nobody named them. */
  private valuesOf(at: number, other: number, names: readonly string[] | undefined): Pick<CopyDifference, 'values' | 'edits'> | null {
    const { units, lines } = this.base;
    const own = ownText(units, at, lines);
    const a = own.flatMap((l) => this.tokens(l.text, l.line, at));
    const b = ownText(this.copy.units, other, this.copy.lines).flatMap((l) => plainTokens(l.text, l.line));
    if (a.length > TOKENS_MAX || b.length > TOKENS_MAX) return null;
    const hunks = hunksOf(a, b);
    const share = hunks.reduce((n, h) => n + wordsIn(a.slice(h.from, h.to)), 0) / Math.max(1, wordsIn(a));
    if (hunks.length === 0 || hunks.length > VALUES_IN_RULE || share > VALUE_SHARE) return null;

    const edits = new Map<number, CopyEdit>();
    const editOf = (i: number) => edits.get(i) ?? edits.set(i, this.linesOf(i)).get(i)!;
    const values: CopyValue[] = [];
    const given = new Map<VariantValue, string>();
    const fresh = new Set<string>();
    for (const [n, h] of hunks.entries()) {
      const mine = a.slice(h.from, h.to);
      const theirs = b.slice(h.copyFrom, h.copyTo);
      const line = theirs[0]?.line;
      if (mine.length === 0 || line === undefined || theirs.some((t) => t.line !== line)) return null;
      const said = tidy(this.copyLine(other, line).slice(theirs[0]!.from, theirs.at(-1)!.to));
      if (!isValue(said)) return null;
      const { value } = mine[0]!;
      if (value) {
        // the whole value and nothing else
        if (mine.some((t) => t.value?.value !== value.value)) return null;
        const edit = editOf(value.owner);
        const place = edit.values.indexOf(value.value);
        if (place < 0) return null;
        edit.values[place] = this.giving(value.value, said);
        given.set(value.value, said);
        values.push({ name: value.name, base: value.value.base, copy: said });
        continue;
      }
      if (mine.some((t) => t.value !== null || t.line !== mine[0]!.line)) return null;
      const text = own.find((l) => l.line === mine[0]!.line)!.text;
      const old = text.slice(mine[0]!.from, mine.at(-1)!.to);
      if (!isValue(old)) return null;
      const named = names?.[n];
      if (named === undefined && !(NUMBER.test(old) && NUMBER.test(said))) return null;
      const edit = editOf(at);
      const proposed = tidy(named ?? nameFor(a, h));
      const same = this.sameValue(proposed, at, tidy(old), said, edit.values.filter((v) => fresh.has(variantKey(v.name))));
      const name = same ?? this.freeName(proposed, fresh);
      if (same === null) {
        fresh.add(variantKey(name));
        edit.values.push({ name, base: tidy(old), entries: [{ codes: [this.code], text: said }] });
      }
      edit.texts.push({ old, ...placesOf(own, mine[0]!.line, old, mine[0]!.from), text: `{${name}}` });
      values.push({ name, base: tidy(old), copy: said });
    }
    for (const [value, text] of given) this.given.set(value, text);
    for (const name of fresh) this.names.add(name);
    return { values, edits: [...edits.values()] };
  }

  private copyLine(at: number, line: number): string {
    return ownText(this.copy.units, at, this.copy.lines).find((l) => l.line === line)!.text;
  }

  /** The value with one for the variant: in the entry that is for it alone, or in one of its own. */
  private giving(value: VariantValue, text: string): VariantValue {
    const mine = variantKey(this.code);
    const entries = value.entries.flatMap((e) => {
      if (!e.codes.some((c) => variantKey(c) === mine) || e.codes.some((c) => this.index.find(c)?.dimension !== this.index.find(this.code)!.dimension)) return [e];
      const others = e.codes.filter((c) => variantKey(c) !== mine);
      return others.length === 0 ? [] : [{ ...e, codes: others }];
    });
    return value.base !== null && keyOf(value.base) === keyOf(text) && entries.length > 0 ? { ...value, entries } : { ...value, entries: [...entries, { codes: [this.code], text }] };
  }

  /**
   * The value with this name when it says the same for everybody and for the variant: one the rule just got, as for a limit
   * and the message that names it, or one the document has. Then its name stands in this place too. One that has another
   * text for a third variant would change this rule for that one.
   */
  private sameValue(name: string, at: number, base: string, text: string, made: readonly VariantValue[]): string | null {
    const value = made.find((v) => variantKey(v.name) === variantKey(name)) ?? this.finder.find(name, at)?.value;
    if (!value || value.base === null || keyOf(value.base) !== keyOf(base) || value.entries.length !== 1) return null;
    const { codes, text: said } = value.entries[0]!;
    return codes.length === 1 && variantKey(codes[0]!) === variantKey(this.code) && keyOf(said) === keyOf(text) ? value.name : null;
  }

  private freeName(name: string, fresh: ReadonlySet<string>): string {
    const taken = (n: string) => this.names.has(variantKey(n)) || fresh.has(variantKey(n));
    let free = name;
    for (let n = 2; taken(free); n++) free = `${name} ${n}`;
    return free;
  }

  // ── parts that are added ──

  /** What to add for a part of the copy; `beside`: the common rule that it stands in for. */
  private addition(other: number, beside: number | null = null): CopyDifference['addition'] {
    const { units, lines } = this.copy;
    const unit = units[other]!;
    const parentThere = unit.parent;
    const parent = parentThere === null ? null : ([...this.partner].find(([, j]) => j === parentThere)?.[0] ?? null);
    if (parentThere !== null && parent === null) return null;
    // an item inside another one, and what a requirement says before its criteria, have no place of their own
    if (parent !== null && this.base.units[parent]!.kind === 'item') return null;
    if (this.kind === 'requirements' && unit.kind !== 'heading' && unit.id === null && this.ofRequirement(units, other)) return null;
    let own = lines.slice(unit.line, unit.endLine);
    while (own.length > 0 && own.at(-1)!.trim() === '') own.pop();
    const siblings = (this.base.children.get(parent) ?? []).filter((i) => (this.base.units[i]!.kind === 'heading') === (unit.kind === 'heading') && (unit.kind === 'heading' || this.base.units[i]!.kind === unit.kind));
    const last = siblings.at(-1);
    if (unit.kind === 'item') {
      const marker = /^(\s*)(?:([-*+])|\d{1,9}([.)]))([ \t]+)/;
      const mine = marker.exec(own[0]!)!;
      const like = last === undefined ? mine : marker.exec(this.base.lines[this.base.units[last]!.line]!)!;
      const sign = like[2] ?? `${this.nextNumber(parent, siblings)}${like[3]}`;
      const lead = `${like[1]}${sign} `;
      const before = mine[0].length;
      own = own.map((l, i) => (i === 0 ? `${lead}${l.slice(before)}` : l.trim() === '' ? '' : `${' '.repeat(lead.length)}${l.slice(Math.min(before, /^\s*/.exec(l)![0].length))}`));
    } else if (this.kind === 'requirements' && unit.kind === 'heading' && unit.id !== null) own[0] = own[0]!.replace(/\d+/, String(this.nextNumber(parent, siblings.filter((i) => this.base.units[i]!.id !== null))));
    // an id is another rule's in this project
    if (this.kind !== 'requirements' && this.kind !== 'bugfix') {
      for (let i = other; i < units.length && units[i]!.line < unit.endLine; i++) {
        const l = units[i]!.line - unit.line;
        const m = /^(\s*(?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?)(.*)$/s.exec(own[l]!)!;
        own[l] = `${m[1]}${splitRuleRef(m[2]!).rest}`;
      }
    }
    const text = `${own.join('\n')}\n`;
    const inText = variantUnits(text, unit.kind === 'heading' ? this.kind : 'other');
    const markdown = withVariantLines(text, inText, 0, { mark: { kind: 'only', codes: [this.code] }, values: inText[0]!.values.map((v) => v.value) }, this.options.language ?? 'en');
    return { before: this.placeOf(other, parent, siblings, beside), markdown };
  }

  private ofRequirement(units: readonly VariantUnit[], at: number): boolean {
    for (let p = units[at]!.parent; p !== null; p = units[p]!.parent) if (units[p]!.id !== null) return true;
    return false;
  }

  private nextNumber(parent: number | null, siblings: readonly number[]): number {
    const written = siblings.map((i) => Number(/\d+/.exec(this.base.lines[this.base.units[i]!.line]!)?.[0] ?? 0));
    const next = this.next.get(parent) ?? Math.max(0, ...written) + 1;
    this.next.set(parent, next + 1);
    return next;
  }

  /** Items go to the end of their list, so that no number changes; paragraphs and sections stay in the copy's order. */
  private placeOf(other: number, parent: number | null, siblings: readonly number[], beside: number | null): number {
    const { units } = this.base;
    const { kind } = this.copy.units[other]!;
    if (siblings.length > 0 && (kind === 'item' || (this.kind === 'requirements' && kind === 'heading'))) return units[siblings.at(-1)!]!.endLine;
    if (beside !== null) return units[beside]!.endLine;
    const there = this.copy.children.get(this.copy.units[other]!.parent)!;
    const partners = new Map([...this.partner].map(([i, j]) => [j, i]));
    for (const before of there.slice(0, there.indexOf(other)).reverse()) {
      const at = partners.get(before);
      if (at !== undefined && units[at]!.parent === parent) return units[at]!.endLine;
    }
    // right below the heading, its mark and its values; or at the top, below the title
    const first = this.base.children.get(parent)?.[0];
    if (first !== undefined) return units[first]!.line;
    return parent === null ? this.base.lines.length : units[parent]!.endLine;
  }
}

/** Where the words differ, each with at least one word on both sides, and whole values of the common text. */
function hunksOf(a: readonly Token[], b: readonly { text: string }[]): Hunk[] {
  const out: Hunk[] = [];
  let from = 0;
  let copyFrom = 0;
  for (const [i, j] of [...sharedWords(a.map((t) => t.text), b.map((t) => t.text)), [a.length, b.length] as const]) {
    if (i > from || j > copyFrom) out.push({ from, to: i, copyFrom, copyTo: j });
    from = i + 1;
    copyFrom = j + 1;
  }
  for (const h of out) {
    const back = () => {
      h.from--;
      h.copyFrom--;
    };
    // `14 days` and `14 days plus holidays`: the number is a part of what differs
    if (h.from === h.to || h.copyFrom === h.copyTo) {
      const near = [1, 2, 3].find((n) => h.from - n >= 0 && h.copyFrom - n >= 0 && NUMBER.test(a[h.from - n]!.text));
      for (let n = near ?? 1; n > 0 && h.from > 0 && h.copyFrom > 0; n--) back();
    }
    // the same unit on both sides
    const plain = (t: Token | undefined) => (t && t.value === null ? t.text : '');
    if (h.from > 0 && h.copyFrom > 0 && /^\p{N}/u.test(plain(a[h.from])) && CURRENCY.test(plain(a[h.from - 1]))) back();
    if (h.to < a.length && h.copyTo < b.length && NUMBER.test(plain(a[h.to - 1])) && UNIT.test(plain(a[h.to]))) {
      h.to++;
      h.copyTo++;
    }
    const value = a[h.from]?.value?.value;
    if (value) while (h.from > 0 && h.copyFrom > 0 && a[h.from - 1]!.value?.value === value) back();
    const last = a[h.to - 1]?.value?.value;
    if (last)
      while (h.to < a.length && h.copyTo < b.length && a[h.to]!.value?.value === last) {
        h.to++;
        h.copyTo++;
      }
  }
  // two that grew into each other are one
  return out.reduce<Hunk[]>((all, h) => {
    const last = all.at(-1);
    if (last && h.from < last.to) Object.assign(last, { to: Math.max(last.to, h.to), copyTo: Math.max(last.copyTo, h.copyTo) });
    else all.push(h);
    return all;
  }, []);
}

const isValue = (text: string): boolean => text !== '' && !NOT_IN_VALUE.test(text) && !/:\s/.test(text) && markText(text) === text && wordCount(text.match(TOKEN) ?? []) <= VALUE_WORDS && WORD.test(text);

/** Whether a text can name a value: it stands in braces in the text, and before a colon in the value's line. */
export const isValueName = (text: string): boolean => WORD.test(text) && [...text].length <= VARIANT_LIMITS.valueNameChars && !NOT_IN_VALUE.test(text) && !text.includes(':') && markText(text) === text;

/** Which of the places of the words in the rule this one is. */
function placesOf(own: ReadonlyArray<{ line: number; text: string }>, line: number, old: string, from: number): Pick<CopyTextChange, 'nth' | 'of'> {
  let nth = 0;
  let of = 0;
  for (const l of own) {
    for (let i = l.text.indexOf(old); i >= 0; i = l.text.indexOf(old, i + 1)) {
      if (l.line === line && i === from) nth = of;
      of++;
    }
  }
  return { nth, of };
}

const SMALL = new Set('the for from per and with after before within least most than that this his her its not der die das den dem des für von vom und oder mit nach vor innerhalb mindestens höchstens als les des une pour par avec après avant dans moins plus que'.split(' '));

/** A name when nobody gives one: the first word with a meaning in the value or right after it (`14 days` is `Days`). */
function nameFor(tokens: readonly Token[], h: Hunk): string {
  for (const t of tokens.slice(h.from, h.to + 3)) {
    if (t.value !== null || /^[.,;:!?]$/.test(t.text)) break;
    if (/^\p{L}[\p{L}\p{M}-]{2,}$/u.test(t.text) && !SMALL.has(t.text.toLowerCase()) && !NUMBER.test(t.text)) return t.text[0]!.toUpperCase() + t.text.slice(1);
  }
  return 'Value';
}

/**
 * Compares the document of one variant with the common text. `code` is a variant of the project; the answer has every
 * difference with what to write for it. Null for a code that the project does not have.
 */
export function compareCopies(base: string, copy: string, kind: string, variants: ProjectVariants, code: string, options: CopyOptions = {}): CopyComparison | null {
  if (!new VariantIndex(variants).find(code)) return null;
  return new Copies(base, copy, kind, variants, code, options).compare();
}
