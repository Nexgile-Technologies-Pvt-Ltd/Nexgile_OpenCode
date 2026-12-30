/**
 * SCP-10: the rules of a document with the variants they hold for, and the text of one variant. The text is worked out
 * from the common one each time and is never kept: whoever changes a common rule has changed every variant's text.
 *
 * What a mark (`variant-marks.ts`) belongs to:
 * - in a requirements document, to the criterion above it, or to the requirement when it stands before its criteria and
 *   not in a list item there;
 * - anywhere else, to the list item it is in or stands below, to the paragraph above it, or to the heading when nothing
 *   is between them: the whole section.
 *
 * A rule inside another (a criterion of a requirement, an item of a section) holds only where the outer one does.
 * Pure and browser-safe.
 */
import { LINE_BREAK, VARIANT_WORDS, VariantIndex, formatVariantMark, formatVariantValue, holdsFor, isVariantLine, markText, readVariantMark, readVariantValue, valueFor, variantKey, type Holds, type ProjectVariants, type VariantMark, type VariantSelection, type VariantValue } from './variant-marks.ts';
import { parseRequirementsMd, type ParsedRequirementsMd } from './ears.ts';
import type { SpecLanguage } from './ears-languages.ts';
import { parseFeatureRules, plainRuleText, splitRuleRef, statementsOf } from './feature-rules.ts';
import { parseBugfix } from './grammar/spec/requirements.ts';

/** A rule, an item, a paragraph or a section of a document, with its marks. Lines are 0-based. */
export interface VariantUnit {
  kind: 'heading' | 'item' | 'paragraph';
  /** Its number or id (`3.2`, `REQ-BIL-014`), or null for a part without one. */
  id: string | null;
  /** Its first words as they read. */
  text: string;
  line: number;
  /** The line after its last, with what is inside it. */
  endLine: number;
  /** A place in the list of units; null: nothing is around it. */
  parent: number | null;
  mark: { mark: VariantMark; line: number } | null;
  /** More than one line of the same rule says for whom it is: only the first counts. */
  extraMarks: number[];
  values: Array<{ value: VariantValue; line: number }>;
  /** Its lines of code, whose braces and marks say nothing. */
  code: number[];
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?![ \t]).)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])[ \t]+(?![ \t])(?:\[[^\]]\][ \t]+(?![ \t]))?(.*)$/;
const PLACEHOLDER = /\{([^{}\n]{1,200})\}/g;

const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;
const blank = (line: string | undefined): boolean => line === undefined || line.trim() === '';

/** The lines where a rule with an id of its own begins, and that id. */
function idsByLine(markdown: string, kind: string, parsed: ParsedRequirementsMd | undefined): { ids: Map<number, string>; requirements: Map<number, number> } {
  const ids = new Map<number, string>();
  /** A requirement's line, and the line of its first criterion (after everything: none yet). */
  const requirements = new Map<number, number>();
  if (kind === 'requirements') {
    for (const r of (parsed ?? parseRequirementsMd(markdown)).requirements) {
      ids.set(r.line, r.id);
      requirements.set(r.line, r.criteria[0]?.line ?? Number.POSITIVE_INFINITY);
      for (const c of r.criteria) ids.set(c.line, c.id);
    }
  } else if (kind === 'bugfix') for (const c of parseBugfix(markdown).criteria) ids.set(c.line - 1, c.id);
  else if (kind === 'feature') {
    const rules = parseFeatureRules(markdown);
    rules.forEach((r, i) => {
      if (r.ref) ids.set(r.line, r.ref);
      if (r.kind === 'requirement') requirements.set(r.line, rules[i + 1]?.of === i ? rules[i + 1]!.line : Number.POSITIVE_INFINITY);
    });
  }
  return { ids, requirements };
}

/** A rule's first line as it reads: without its id, and without the sign of a line break. */
const wordsOf = (source: string): string => plainRuleText(splitRuleRef(source.replace(LINE_BREAK, '$1')).rest);

/** Whether a text has any mark at all: most documents have none, and then nothing here is worked out. */
export function hasVariantMarks(markdown: string): boolean {
  return /^[ \t]*(?:[-*+][ \t]+)?[_*](?:vari|val|wert)/im.test(markdown) && markdown.split(/\r?\n/).some(isVariantLine);
}

/** The parts of a document that can have marks, in its order. `parsed`: the requirements document, when it was read already. */
export function variantUnits(markdown: string, kind: string, parsed?: ParsedRequirementsMd): VariantUnit[] {
  const lines = markdown.replace(/\r?\n$/, '').split(/\r?\n/);
  const { ids, requirements } = idsByLine(markdown, kind, parsed);
  const units: VariantUnit[] = [];
  const headings: Array<{ level: number; at: number }> = [];
  /** The open list: its items from the outermost to the innermost. */
  let items: Array<{ indent: number; at: number }> = [];
  let paragraph: number | null = null;
  let sawBlank = false;
  let fence: string | null = null;
  /** The requirement whose criteria have not begun. */
  let before: { at: number; until: number } | null = null;

  const add = (unit: Pick<VariantUnit, 'kind' | 'line' | 'text' | 'parent'>, source: string): number => {
    const id = ids.get(unit.line) ?? (kind === 'requirements' || kind === 'bugfix' ? null : splitRuleRef(source.trim()).ref);
    units.push({ ...unit, id, endLine: lines.length, mark: null, extraMarks: [], values: [], code: [] });
    return units.length - 1;
  };
  const section = () => headings.at(-1)?.at ?? null;

  let i = 0;
  if (/^\ufeff?---[ \t]*$/.test(lines[0] ?? '')) {
    const end = lines.findIndex((l, n) => n > 0 && /^---[ \t]*$/.test(l));
    if (end > 0) i = end + 1;
  }
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (fence !== null || f) units.at(-1)?.code.push(i);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
      continue;
    }
    if (f) {
      fence = f[1]!;
      // code between two rules belongs to the one above it when it is indented
      if (indentOf(line) < 2) items = [];
      paragraph = null;
      sawBlank = false;
      continue;
    }
    if (blank(line)) {
      sawBlank = true;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      while (headings.length > 0 && headings.at(-1)!.level >= level) headings.pop();
      const at = add({ kind: 'heading', line: i, text: plainRuleText(heading[2]!), parent: section() }, heading[2]!);
      headings.push({ level, at });
      items = [];
      paragraph = null;
      sawBlank = false;
      const until = requirements.get(i);
      if (until !== undefined) before = { at, until };
      else if (before && units[before.at]!.parent === units[at]!.parent) before = null;
      continue;
    }
    if (isVariantLine(line)) {
      const indent = indentOf(line);
      const inside = items.filter((item) => item.indent < indent).at(-1) ?? items[0];
      // below a list of notes, after a blank line and not indented: the requirement's
      const ofRequirement = before !== null && i < before.until && !(inside && (inside.indent < indent || !sawBlank));
      const owner = ofRequirement ? before!.at : (inside?.at ?? paragraph ?? section());
      if (owner === null) continue;
      const mark = readVariantMark(line);
      if (mark) {
        if (units[owner]!.mark) units[owner]!.extraMarks.push(i);
        else units[owner]!.mark = { mark, line: i };
      } else units[owner]!.values.push({ value: readVariantValue(line)!, line: i });
      continue;
    }
    const item = ITEM.exec(line);
    if (item && !/^\s{0,3}(?:[-*_][ \t]*){3,}$/.test(line)) {
      const indent = indentOf(line);
      items = items.filter((open) => open.indent < indent);
      const at = add({ kind: 'item', line: i, text: wordsOf(item[3]!), parent: items.at(-1)?.at ?? section() }, item[3]!);
      items.push({ indent, at });
      paragraph = null;
      sawBlank = false;
      continue;
    }
    if (items.length > 0 && (!sawBlank || indentOf(line) >= 2)) {
      // the item goes on; a requirement's item never takes back what a blank line ended
      sawBlank = false;
      continue;
    }
    items = [];
    if (paragraph === null || sawBlank) paragraph = add({ kind: 'paragraph', line: i, text: wordsOf(line.trim()), parent: section() }, line);
    sawBlank = false;
  }

  // each part ends where the next one begins that is not inside it
  const open: number[] = [];
  units.forEach((unit, at) => {
    while (open.length > 0 && !within(units, at, open.at(-1)!)) units[open.pop()!]!.endLine = unit.line;
    open.push(at);
  });
  return units;
}

/** Whether `at` is inside `outer`. */
function within(units: readonly VariantUnit[], at: number, outer: number): boolean {
  for (let p = units[at]!.parent; p !== null; p = units[p]!.parent) if (p === outer) return true;
  return false;
}

/** The unit and what is around it, from the inside out. */
export function* around(units: readonly VariantUnit[], at: number): Generator<VariantUnit> {
  for (let p: number | null = at; p !== null; p = units[p]!.parent) yield units[p]!;
}

/** What a rule is called: its id, or its first words. */
export const unitName = (unit: VariantUnit): string => unit.id ?? (unit.text.length > 60 ? `${unit.text.slice(0, 59).trimEnd()}…` : unit.text);

/**
 * The Markdown with these lines at a rule in place of the ones it has. Everything else stays byte for byte: the lines
 * go where the old ones were, or after the rule's own words.
 */
export function withVariantLines(markdown: string, units: readonly VariantUnit[], at: number, lines: { mark: VariantMark | null; values: readonly VariantValue[] }, language: SpecLanguage): string {
  const unit = units[at]!;
  const source = markdown.split(/(?<=\n)/);
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const mark = lines.mark && (lines.mark.kind === 'only' || lines.mark.codes.length > 0) ? [formatVariantMark(lines.mark, language)] : [];
  const texts = [...mark, ...lines.values.map((v) => formatVariantValue(v, language))];
  const old = [...(unit.mark ? [unit.mark.line] : []), ...unit.extraMarks, ...unit.values.map((v) => v.line)].sort((a, b) => a - b);
  if (old.length > 0) {
    const [first] = old;
    const start = /^\s*(?:[-*+]\s+)?/.exec(source[first!]!)![0];
    // written loose or tight as it is
    const loose = first! > 0 && blank(source[first! - 1]) && unit.kind !== 'heading';
    const gone = new Set(old.flatMap((i) => (blank(source[i + 1]) && i + 1 < source.length && i !== old.at(-1) ? [i, i + 1] : [i])));
    const out = source.flatMap((line, i) => (i === first ? texts.map((text) => `${start}${text}`).join(loose || unit.kind === 'heading' ? `${eol}${eol}` : eol) + (texts.length > 0 ? (/\r?\n$/.exec(line)?.[0] ?? '') : '') : gone.has(i) ? [] : [line]));
    return out.join('');
  }
  if (texts.length === 0) return markdown;
  const own = [...ownLines(units, at)].filter((i) => !blank(source[i]));
  const last = own.at(-1) ?? unit.line;
  const item = unit.kind === 'item' ? /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]/.exec(source[unit.line]!)![0].replace(/[^\s]/g, ' ') : '';
  const text = unit.kind === 'heading' ? `${eol}${texts.join(`${eol}${eol}`)}${eol}` : texts.map((t) => `${item}${t}`).join(eol) + eol;
  const ended = /\n$/.test(source[last]!);
  source[last] = ended ? `${source[last]}${text}` : `${source[last]}${eol}${text.replace(/\r?\n$/, '')}`;
  return source.join('');
}

// ── values in the text ──────────────────────────────────────────────────────

export interface DefinedValue {
  value: VariantValue;
  line: number;
  /** The rule it stands at. */
  owner: number;
}

/**
 * Finds what `{Days to return}` stands for at a rule: a value of the rule itself, of what is around it, or else the only
 * one of this name in the document.
 */
export class ValueFinder {
  private readonly byOwner = new Map<number, Map<string, DefinedValue>>();
  private readonly byName = new Map<string, DefinedValue | null>();

  constructor(private readonly units: readonly VariantUnit[]) {
    units.forEach((unit, owner) => {
      for (const { value, line } of unit.values) {
        const key = variantKey(value.name);
        if (key === '') continue;
        const mine = this.byOwner.get(owner) ?? new Map<string, DefinedValue>();
        if (!mine.has(key)) mine.set(key, { value, line, owner });
        this.byOwner.set(owner, mine);
        this.byName.set(key, this.byName.has(key) ? null : { value, line, owner });
      }
    });
  }

  find(name: string, at: number): DefinedValue | undefined {
    const key = variantKey(name);
    for (let p: number | null = at; p !== null; p = this.units[p]!.parent) {
      const own = this.byOwner.get(p)?.get(key);
      if (own) return own;
    }
    return this.byName.get(key) ?? undefined;
  }
}

/** The names in braces in a line of a text. */
export const placeholdersIn = (line: string): string[] => [...line.matchAll(PLACEHOLDER)].map((m) => m[1]!);

/** The lines of a unit's own text: without its marks, its code and what is inside it. */
export function* ownLines(units: readonly VariantUnit[], at: number): Generator<number> {
  const unit = units[at]!;
  const next = units[at + 1]?.line ?? Number.POSITIVE_INFINITY;
  const marks = new Set([...(unit.mark ? [unit.mark.line] : []), ...unit.extraMarks, ...unit.values.map((v) => v.line), ...unit.code]);
  for (let i = unit.line; i < Math.min(unit.endLine, next); i++) if (!marks.has(i)) yield i;
}

// ── the text of one variant ─────────────────────────────────────────────────

export interface VariantView {
  markdown: string;
  /** Rules, items, paragraphs and sections that do not hold for the variant and were left out. */
  left: number;
  /** The numbers and ids of the rules among them, and of those inside them. */
  leftIds: string[];
  /** Values the text needs and nobody gave: the text says so in their place. */
  missing: Array<{ rule: string; name: string }>;
  /** Codes that no variant of the project has: what they mark stays in the text, with its mark. */
  unknown: string[];
}

export interface VariantViewOptions {
  /** The language the document is written in. */
  language?: SpecLanguage;
  /**
   * The text is for a reader outside the app: where a numbered item was left out, the list goes on with its own number
   * (`1.`, `3)`), which every Markdown reader shows. The app and its files keep written numbers in any case.
   */
  forOthers?: boolean;
}

/** Where values are missing, `[Days to return: no value for AT]`. */
const missingText = (name: string, selection: readonly string[], language: SpecLanguage): string => `[${name}${language === 'fr' ? ' :' : ':'} ${VARIANT_WORDS[language].noValue} ${selection.join(' · ')}]`;

/**
 * Words that name the values of a rule (`{Days to return}`), as `variantView` writes them for one variant. `line`: the first
 * line of the rule in the document; words stay as they are where it says nothing of a value, or no rule begins.
 */
export function wordsFor(words: string, markdown: string, line: number, kind: string, variants: ProjectVariants, selection: VariantSelection, language: SpecLanguage = 'en'): string {
  const index = new VariantIndex(variants);
  const chosen = index.chosen(selection);
  const units = variantUnits(markdown, kind);
  const at = units.findIndex((u) => u.line === line);
  if (!chosen || at < 0) return words;
  const finder = new ValueFinder(units);
  return words.replace(PLACEHOLDER, (whole, name: string) => {
    const found = finder.find(name, at);
    if (!found) return whole;
    const value = valueFor(found.value, index, chosen);
    if (value === 'missing') return missingText(found.value.name, index.inOrder(selection), language);
    return 'text' in value ? value.text : whole;
  });
}

/**
 * The document as it reads for one variant: `selection` names one code of a dimension, or of both. What does not hold
 * for it is gone, `{Days to return}` is its value, and a value no text asks for stands under its rule
 * (`Days to return: 30`). Where a dimension is not chosen, its marks stay. Null when the selection names no variant, or
 * two of one dimension. The document itself comes back when it has no mark or nothing is chosen.
 */
export function variantView(markdown: string, kind: string, variants: ProjectVariants, selection: VariantSelection, options: VariantViewOptions = {}): VariantView | null {
  const index = new VariantIndex(variants);
  const chosen = index.chosen(selection);
  if (!chosen) return null;
  if (selection.length === 0 || !hasVariantMarks(markdown)) return { markdown, left: 0, leftIds: [], missing: [], unknown: [] };
  const language = options.language ?? 'en';
  const codes = index.inOrder(selection);
  const units = variantUnits(markdown, kind);
  const finder = new ValueFinder(units);
  const lines = markdown.split(/(?<=\n)/);
  const ending = (i: number) => /\\?\r?\n$/.exec(lines[i]!)?.[0] ?? '';
  const missing = new Map<string, { rule: string; name: string }>();
  const unknown = new Set<string>();

  const holds: Holds[] = units.map((u) => holdsFor(u.mark?.mark, index, chosen));
  const gone: boolean[] = [];
  units.forEach((u, at) => gone.push(holds[at] === 'no' || (u.parent !== null && gone[u.parent]!)));
  const drop = new Set<number>();
  /** Takes lines out, and one of the two gaps around them. */
  const cut = (from: number, to: number) => {
    let end = to;
    while (end > from + 1 && blank(lines[end - 1])) end--;
    let after = end;
    while (after < lines.length && blank(lines[after])) after++;
    let prev = from - 1;
    while (prev >= 0 && drop.has(prev)) prev--;
    const keepGap = prev >= 0 && !blank(lines[prev]);
    for (let i = from; i < (keepGap ? end : Math.max(end, after)); i++) drop.add(i);
  };

  /** A line break in front of a mark is one no more when nothing of its paragraph follows. */
  const endBreak = (from: number) => {
    let at = from;
    while (at >= 0 && drop.has(at)) at--;
    if (at < 0 || !LINE_BREAK.test(lines[at]!)) return;
    let next = at + 1;
    while (next < lines.length && drop.has(next)) next++;
    const after = lines[next]?.split('\n', 1)[0];
    if (blank(after) || [ITEM, HEADING, FENCE].some((begin) => begin.test(after!))) lines[at] = lines[at]!.replace(LINE_BREAK, '$1');
  };

  let left = 0;
  const used = new Set<number>();
  units.forEach((unit, at) => {
    if (gone[at]) {
      if (unit.parent === null || !gone[unit.parent]) {
        cut(unit.line, unit.endLine);
        left++;
      }
      return;
    }
    for (const i of ownLines(units, at)) {
      if (!lines[i]!.includes('{')) continue;
      lines[i] = lines[i]!.replace(PLACEHOLDER, (whole, name: string) => {
        const found = finder.find(name, at);
        if (!found) return whole;
        used.add(found.line);
        const value = valueFor(found.value, index, chosen);
        if (value === 'missing') {
          missing.set(`${unitName(unit)}\n${variantKey(name)}`, { rule: unitName(unit), name: found.value.name });
          return missingText(found.value.name, codes, language);
        }
        // it still differs in the dimension nobody chose: its line stays, and says for whom
        return 'text' in value ? value.text : whole;
      });
    }
  });

  units.forEach((unit, at) => {
    if (gone[at]) return;
    const said = holds[at]!;
    if (unit.mark) {
      const { line } = unit.mark;
      if (said === 'yes') cut(line, line + 1);
      else if (said !== 'no') {
        for (const code of said.codes) if (!index.find(code)) unknown.add(code);
        lines[line] = markLine(lines[line]!, formatVariantMark(said, language)) + ending(line);
      }
    }
    for (const { value, line } of unit.values) {
      for (const code of value.entries.flatMap((e) => e.codes)) if (!index.find(code)) unknown.add(code);
      const now = valueFor(value, index, chosen);
      if (now !== 'missing' && 'left' in now) lines[line] = markLine(lines[line]!, formatVariantValue(now.left, language)) + ending(line);
      else if (used.has(line)) cut(line, line + 1);
      else {
        if (now === 'missing') missing.set(`${unitName(unit)}\n${variantKey(value.name)}`, { rule: unitName(unit), name: value.name });
        const text = now === 'missing' ? missingText(value.name, codes, language) : `${value.name}${language === 'fr' ? ' :' : ':'} ${now.text}`;
        // a paragraph of its own, not more words of the rule
        lines[line] = `${line > 0 && !blank(lines[line - 1]) ? '\n' : ''}${markLine(lines[line]!, text)}${ending(line)}`;
      }
    }
  });

  units.forEach((unit, at) => {
    if (gone[at]) return;
    for (const { line } of [...(unit.mark ? [unit.mark] : []), ...unit.values]) endBreak(line - 1);
  });
  if (options.forOthers) keepNumbers(units, gone, lines);
  // what ends the text stays as it was
  let text = lines.filter((_, i) => !drop.has(i)).join('');
  if (/\n$/.test(markdown)) text = `${text.replace(/(?<!\n|\r(?=\n))(?:\r?\n)+$/, '')}${/(?<!\n|\r(?=\n))(?:\r?\n)+$/.exec(markdown)![0]}`;
  else text = text.replace(/(?<!\n|\r(?=\n))(?:\r?\n)+$/, '');
  return { markdown: text, left, leftIds: units.flatMap((u, at) => (gone[at] && u.id !== null ? [u.id] : [])), missing: [...missing.values()], unknown: index.inOrder([...unknown]) };
}

/** Another text on a mark's line, with its indent and its list marker. */
const markLine = (line: string, text: string): string => `${/^\s*(?:[-*+]\s+)?/.exec(line)![0]}${text}`;

/**
 * After an item of a numbered list was left out, the next ones get the other sign behind their number: a Markdown
 * reader begins a new list there, with the number that is written, so `3.` is not shown as 2.
 */
function keepNumbers(units: readonly VariantUnit[], gone: readonly boolean[], lines: string[]): void {
  const lists = new Map<string, { last: number; other: boolean; missed: boolean }>();
  units.forEach((unit, at) => {
    if (unit.kind !== 'item') return;
    const m = /^(\s*)(\d{1,9})([.)])/.exec(lines[unit.line]!);
    const key = `${unit.parent}`;
    const list = lists.get(key);
    if (!m) return void lists.delete(key);
    const n = Number(m[2]);
    const goesOn = list && n === list.last + 1;
    const now = { last: n, other: goesOn === true && list!.other, missed: goesOn === true && list!.missed };
    if (gone[at]) now.missed = goesOn === true;
    else if (now.missed) {
      now.other = !now.other;
      now.missed = false;
    }
    lists.set(key, now);
    if (!gone[at] && now.other) lines[unit.line] = `${m[1]}${m[2]}${m[3] === '.' ? ')' : '.'}${lines[unit.line]!.slice(m[0].length)}`;
  });
}

/**
 * The rules of a feature document for whoever reads them one by one, without the document around them. With `selection`: those
 * that hold for this variant, with its values. Without: each with what the lines of marks say, for whom it is and what
 * stands for its `{Days to return}`, because the rule alone names a value and does not say it.
 */
export function featureRulesFor(markdown: string, variants: ProjectVariants, selection: VariantSelection, language: SpecLanguage = 'en'): Array<{ ref: string | null; text: string; marks: string | null }> {
  const view = selection.length === 0 ? null : variantView(markdown, 'feature', variants, selection, { language });
  const text = view?.markdown ?? markdown;
  const units = hasVariantMarks(text) ? variantUnits(text, 'feature') : [];
  const finder = new ValueFinder(units);
  return statementsOf(parseFeatureRules(text)).map(({ ref, text: words, line }) => {
    const at = units.findIndex((u) => u.line === line);
    if (at < 0) return { ref, text: words, marks: null };
    const values = new Set([...units[at]!.values.map((v) => v.value), ...placeholdersIn(words).flatMap((name) => finder.find(name, at)?.value ?? [])]);
    const marks = [...around(units, at)].flatMap((u) => (u.mark ? [u.mark.mark] : []));
    const said = [...[...values].map((v) => formatVariantValue(v, language)), ...marks.map((m) => formatVariantMark(m, language))].map(markText);
    return { ref, text: words, marks: said.length === 0 ? null : said.join('. ') };
  });
}
