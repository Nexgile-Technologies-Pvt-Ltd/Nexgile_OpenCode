/**
 * SCP-10: what is wrong with the marks of a document, for a project with variants: a variant that does not exist, a rule
 * that holds for no variant, a value nobody gave for a variant, and two values that both claim one. Two criteria that
 * contradict each other in one variant are found with the others (`analyze.ts`), which asks `VariantSpan` for the
 * variants a criterion holds for and its text in each. Pure and browser-safe.
 */
import { parseRequirementsMd, type ParsedRequirementsMd } from './ears.ts';
import { nameCombinations, VariantIndex, valueFor, valuesInDoubt, variantCombinations, holdsFor, variantKey, type ProjectVariants, type VariantMark, type VariantValue } from './variant-marks.ts';
import { around, hasVariantMarks, ownLines, placeholdersIn, unitName, ValueFinder, variantUnits, type DefinedValue } from './variant-view.ts';

export type VariantCheckCode = 'SPEC_VARIANT_UNKNOWN' | 'SPEC_VARIANT_NONE' | 'SPEC_VARIANT_VALUE' | 'SPEC_VARIANT_VALUES' | 'SPEC_VARIANT_NAME' | 'SPEC_VARIANT_UNREADABLE';

export interface VariantFinding {
  code: VariantCheckCode;
  severity: 'error' | 'warning';
  /** 0-based. */
  line: number;
  /** The text it is about, when it is a part of the line. */
  part?: string;
  /** The end of the i18n key (`specs.variants.checks.<key>`). */
  key: 'unknown' | 'none' | 'missing' | 'twice' | 'name' | 'mark' | 'value' | 'second';
  message: string;
  values: Record<string, string | number>;
  /** The rule's id, when it has one. */
  rule: string | null;
  /** The combinations a value is missing for (`missing`). */
  combinations?: string[][];
}

/** `DE, AT and 3 more`. */
function namesOf(combinations: ReadonlyArray<readonly string[]>, variants: ProjectVariants): string {
  const { names, more } = nameCombinations(combinations, variants);
  return `${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** The combinations of the project's variants, and which of them a mark or a value is about. */
export class VariantSpan {
  readonly index: VariantIndex;
  readonly combinations: string[][];
  private readonly chosen: Array<Array<string | null>>;

  constructor(readonly variants: ProjectVariants) {
    this.index = new VariantIndex(variants);
    this.combinations = variantCombinations(variants);
    this.chosen = this.combinations.map((c) => c.map(variantKey));
  }

  /** Every combination. */
  all(): number[] {
    return this.combinations.map((_, i) => i);
  }

  /** Those of `among` for which every mark holds, or may (a mark with a code nobody knows). */
  holding(marks: ReadonlyArray<VariantMark | undefined>, among: readonly number[] = this.all()): number[] {
    return among.filter((i) => marks.every((m) => holdsFor(m, this.index, this.chosen[i]!) !== 'no'));
  }

  /** The value in a combination, or null when nobody gave one. */
  value(value: VariantValue, combination: number): string | null {
    const now = valueFor(value, this.index, this.chosen[combination]!);
    return typeof now === 'object' && 'text' in now ? now.text : null;
  }

  /** Two values that both claim the combination, or null. */
  doubt(value: VariantValue, combination: number): ReturnType<typeof valuesInDoubt> {
    return valuesInDoubt(value, this.index, this.chosen[combination]!);
  }

  names(which: readonly number[]): string {
    return namesOf(which.map((i) => this.combinations[i]!), this.variants);
  }
}

export function variantFindings(markdown: string, kind: string, variants: ProjectVariants, parsed?: ParsedRequirementsMd): VariantFinding[] {
  if (variants.length === 0 || !hasVariantMarks(markdown)) return [];
  const span = new VariantSpan(variants);
  const units = variantUnits(markdown, kind, parsed);
  const finder = new ValueFinder(units);
  const lines = markdown.split(/\r?\n/);
  const out: VariantFinding[] = [];
  const unknownIn = (codes: readonly string[], line: number, rule: string | null) => {
    for (const code of new Set(codes)) {
      if (span.index.find(code)) continue;
      out.push({ code: 'SPEC_VARIANT_UNKNOWN', severity: 'error', line, part: code, key: 'unknown', message: `This project has no variant "${code}".`, values: { code }, rule });
    }
  };
  /** Where a value was missing already said so: once for each rule and value. */
  const said = new Set<string>();
  const missing = (found: DefinedValue, at: number, line: number, holding: readonly number[]) => {
    const without = holding.filter((i) => span.value(found.value, i) === null);
    const key = `${at} ${found.line}`;
    if (without.length === 0 || said.has(key)) return;
    said.add(key);
    const names = span.names(without);
    out.push({
      code: 'SPEC_VARIANT_VALUE',
      severity: 'error',
      line,
      key: 'missing',
      message: `"${found.value.name}" has no value for ${names}.`,
      values: { name: found.value.name, variants: names },
      rule: units[at]!.id,
      combinations: without.map((i) => span.combinations[i]!),
    });
  };

  units.forEach((unit, at) => {
    const rule = unit.id;
    if (unit.mark) {
      const { mark, line } = unit.mark;
      if (mark.kind === 'only' && mark.codes.length === 0) {
        out.push({ code: 'SPEC_VARIANT_UNREADABLE', severity: 'warning', line, key: 'mark', message: 'This line names no variant: write the codes after the colon, or take the line out.', values: {}, rule });
      }
      unknownIn(mark.codes, line, rule);
    }
    for (const line of unit.extraMarks) out.push({ code: 'SPEC_VARIANT_UNREADABLE', severity: 'warning', line, key: 'second', message: 'This rule says twice for whom it is, and only the first line counts.', values: {}, rule });

    const marks = [...around(units, at)].map((u) => u.mark?.mark);
    const holding = span.holding(marks);
    const outer = marks.slice(1).some(Boolean) ? span.holding(marks.slice(1)) : span.all();
    // what is around it holds for nobody already: that is said there
    if (holding.length === 0 && outer.length > 0) {
      const name = unitName(unit);
      out.push({ code: 'SPEC_VARIANT_NONE', severity: 'warning', line: unit.mark!.line, key: 'none', message: `"${name}" holds for no variant.`, values: { name }, rule });
    }

    const own = [...ownLines(units, at)];
    const names = new Set(own.flatMap((i) => placeholdersIn(lines[i]!)).map(variantKey));
    for (const { value, line } of unit.values) {
      if (value.name === '' || (value.base === null && value.entries.length === 0)) {
        out.push({ code: 'SPEC_VARIANT_UNREADABLE', severity: 'warning', line, key: 'value', message: 'This line gives no value: write it as _Value: Days to return: 14; DE: 30_.', values: {}, rule });
        continue;
      }
      unknownIn(value.entries.flatMap((e) => e.codes), line, rule);
      const doubt = new Map<string, NonNullable<ReturnType<VariantSpan['doubt']>>>();
      for (const i of holding) {
        const two = span.doubt(value, i);
        if (two) doubt.set(two.map((e) => value.entries.indexOf(e)).join(' '), two);
      }
      for (const [a, b] of doubt.values()) {
        out.push({
          code: 'SPEC_VARIANT_VALUES',
          severity: 'error',
          line,
          key: 'twice',
          message: `"${value.name}" has two values that can both count: ${a.codes.join(', ')} and ${b.codes.join(', ')}.`,
          values: { name: value.name, first: a.codes.join(', '), second: b.codes.join(', ') },
          rule,
        });
      }
      missing({ value, line, owner: at }, at, line, holding);
    }
    for (const i of own) {
      for (const written of placeholdersIn(lines[i]!)) {
        const found = finder.find(written, at);
        if (found) missing(found, at, i, holding);
        // a value of the rule that its text does not name, and a name that no value has: most likely the same
        else if (unit.values.some((v) => v.value.name !== '' && !names.has(variantKey(v.value.name)))) {
          out.push({ code: 'SPEC_VARIANT_NAME', severity: 'warning', line: i, part: `{${written}}`, key: 'name', message: `No value is called "${written}".`, values: { name: written }, rule });
        }
      }
    }
  });
  return out.sort((a, b) => a.line - b.line);
}

/** How a document stands for each variant. */
export interface VariantDocumentState {
  /** Its rules with a mark or a value. */
  rules: number;
  errors: number;
  /** By the variant's code as the project writes it. */
  byVariant: Map<string, { only: number; not: number; missing: number }>;
}

/** The rules of a document that differ, and for each variant which are only for some and it, which are not for it, and the values it lacks. */
export function variantDocumentState(markdown: string, kind: string, variants: ProjectVariants): VariantDocumentState {
  const byVariant = new Map(variants.flatMap((d) => d.variants).map((v) => [v.code, { only: 0, not: 0, missing: 0 }]));
  const state: VariantDocumentState = { rules: 0, errors: 0, byVariant };
  if (variants.length === 0 || !hasVariantMarks(markdown)) return state;
  const parsed = kind === 'requirements' ? parseRequirementsMd(markdown) : undefined;
  const span = new VariantSpan(variants);
  for (const unit of variantUnits(markdown, kind, parsed)) {
    if (!unit.mark && unit.values.length === 0) continue;
    state.rules++;
    if (!unit.mark) continue;
    const holding = new Set(span.holding([unit.mark.mark]).flatMap((i) => span.combinations[i]!));
    for (const [code, counts] of byVariant) {
      if (!holding.has(code)) counts.not++;
      else if (unit.mark.mark.kind === 'only') counts.only++;
    }
  }
  for (const finding of variantFindings(markdown, kind, variants, parsed)) {
    if (finding.severity === 'error') state.errors++;
    for (const code of new Set(finding.combinations?.flat())) byVariant.get(code)!.missing++;
  }
  return state;
}
