/**
 * SCP-10: the marks that say for which variants a rule holds, the text of one variant, and the checks.
 */
import { describe, expect, test } from 'bun:test';
import { analyzeRequirements } from '../analyze.ts';
import { runSpecChecks } from '../checks.ts';
import { parseRequirementsMd } from '../ears.ts';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { parseFeatureRules } from '../feature-rules.ts';
import { parseRequirements } from '../grammar/spec/requirements.ts';
import { variantDocumentState, variantFindings } from '../variant-checks.ts';
import {
  formatVariantMark,
  formatVariantValue,
  holdsFor,
  isVariantCode,
  nameCombinations,
  readVariantMark,
  readVariantValue,
  valueFor,
  variantCombinations,
  VariantIndex,
  type ProjectVariants,
} from '../variant-marks.ts';
import { featureRulesFor, hasVariantMarks, variantUnits, variantView, wordsFor } from '../variant-view.ts';

const COUNTRIES: ProjectVariants = [
  { name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }, { code: 'FR', name: 'France' }, { code: 'CH', name: 'Switzerland' }] },
];
const BOTH: ProjectVariants = [...COUNTRIES, { name: 'Edition', variants: [{ code: 'BASIC', name: 'Basic' }, { code: 'PRO', name: 'Professional' }] }];

const text = (markdown: string, code: string | string[], variants = COUNTRIES, kind = 'requirements') => variantView(markdown, kind, variants, [code].flat())!.markdown;

/** A requirements document with these criteria. */
const requirement = (criteria: string, head = '') => `# Requirements: Returns

### Requirement 1: Send back
${head}
**User Story:** As a customer, I want to send goods back, so that I get my money back

#### Acceptance Criteria

${criteria}
`;

describe('the two lines', () => {
  test('a mark says only for, or not for, in every language', () => {
    expect(readVariantMark('_Variants: DE, AT_')).toEqual({ kind: 'only', codes: ['DE', 'AT'] });
    expect(readVariantMark('   *Varianten: nicht CH*')).toEqual({ kind: 'not', codes: ['CH'] });
    expect(readVariantMark('- _Variantes : sauf DE + PRO._')).toEqual({ kind: 'not', codes: ['DE', 'PRO'] });
    expect(readVariantMark('_Variants: all_')).toEqual({ kind: 'not', codes: [] });
    expect(readVariantMark('_variants: de-CH_')).toEqual({ kind: 'only', codes: ['de-CH'] });
    expect(readVariantMark('_Variants: _')).toEqual({ kind: 'only', codes: [] });
    for (const line of ['Variants: DE', '_Requirements: 1.2_', '_Variants of the shop: DE_', '**Variants: DE**', '`_Variants: DE_`', 'See _Variants: DE_', '_Notes: DE_']) expect({ line, mark: readVariantMark(line) }).toEqual({ line, mark: undefined });
    // a code that begins like the word for "not" is a code
    expect(readVariantMark('_Variants: NOTTINGHAM_')).toEqual({ kind: 'only', codes: ['NOTTINGHAM'] });
  });

  test('a value has a name, one for all, and those that differ', () => {
    expect(readVariantValue('_Value: Days to return: 14; DE: 30; FR: 14 plus holidays_')).toEqual({ name: 'Days to return', base: '14', entries: [{ codes: ['DE'], text: '30' }, { codes: ['FR'], text: '14 plus holidays' }] });
    expect(readVariantValue('_Wert: Tage: DE, AT: 30; nur: 3_')).toEqual({ name: 'Tage', base: null, entries: [{ codes: ['DE', 'AT'], text: '30' }, { codes: ['nur'], text: '3' }] });
    expect(readVariantValue('_Valeur : Jours : 14 ; DE, PRO : 30_')).toEqual({ name: 'Jours', base: '14', entries: [{ codes: ['DE', 'PRO'], text: '30' }] });
    expect(readVariantValue('_Value: Days: all: 14; DE: 30_')).toEqual({ name: 'Days', base: '14', entries: [{ codes: ['DE'], text: '30' }] });
    // a time of day is a value, and so is one with a colon and more words before it
    expect(readVariantValue('_Value: Opens: 9:30; DE: 8:00_')).toEqual({ name: 'Opens', base: '9:30', entries: [{ codes: ['DE'], text: '8:00' }] });
    expect(readVariantValue('_Value: Opens: on workdays: 9; DE: 8_')).toEqual({ name: 'Opens', base: 'on workdays: 9', entries: [{ codes: ['DE'], text: '8' }] });
    // whoever wrote ";" into a value finds it there
    expect(readVariantValue('_Value: Greeting: Hello; you; DE: Hallo; du_')).toEqual({ name: 'Greeting', base: 'Hello; you', entries: [{ codes: ['DE'], text: 'Hallo; du' }] });
    expect(readVariantValue('_Value: Days_')).toEqual({ name: 'Days', base: null, entries: [] });
    expect(readVariantValue('_Value: Days: DE:_')).toEqual({ name: 'Days', base: null, entries: [{ codes: ['DE'], text: '' }] });
    expect(readVariantValue('Value: Days: 14')).toBeUndefined();
  });

  test('what is written is read back, in each language', () => {
    for (const language of SPEC_LANGUAGES) {
      for (const mark of [{ kind: 'only' as const, codes: ['DE', 'AT'] }, { kind: 'not' as const, codes: ['CH'] }, { kind: 'not' as const, codes: [] }]) expect(readVariantMark(formatVariantMark(mark, language))).toEqual(mark);
      for (const value of [
        { name: 'Days to return', base: '14', entries: [{ codes: ['DE', 'PRO'], text: '30' }] },
        { name: 'Öffnet um', base: null, entries: [{ codes: ['DE'], text: '9:30' }] },
        { name: 'Betrag 💶', base: '1.234,50 €', entries: [] },
      ])
        expect(readVariantValue(formatVariantValue(value, language))).toEqual(value);
    }
    expect(formatVariantValue({ name: 'Jours', base: '14', entries: [{ codes: ['DE'], text: '30' }] }, 'fr')).toBe('_Valeur : Jours : 14; DE : 30_');
    // what would end the line's emphasis, or the line, is taken off
    expect(formatVariantValue({ name: '_Days_', base: '14\n days*', entries: [] }, 'en')).toBe('_Value: Days: 14 days_');
  });

  test('a code is a word of letters and digits of any script, and none of the words of the marks', () => {
    for (const code of ['DE', 'de-CH', 'v2.1', '日本', 'Ελλάδα', 'A', '1']) expect({ code, ok: isVariantCode(code) }).toEqual({ code, ok: true });
    for (const code of ['', 'D E', 'DE,AT', 'DE:', 'DE;', '-DE', 'DE_', 'not', 'NICHT', 'sauf', 'all', 'Alle', 'x'.repeat(21), 'DE+']) expect({ code, ok: isVariantCode(code) }).toEqual({ code, ok: false });
  });
});

describe('for whom a rule holds', () => {
  const index = new VariantIndex(BOTH);
  const holds = (mark: string, ...codes: string[]) => holdsFor(readVariantMark(mark), index, index.chosen(codes)!);

  test('codes of one dimension are alternatives, codes of two must both be true', () => {
    expect(holds('_Variants: DE, AT_', 'at')).toBe('yes');
    expect(holds('_Variants: DE, AT_', 'FR')).toBe('no');
    expect(holds('_Variants: DE, AT, PRO_', 'DE', 'PRO')).toBe('yes');
    expect(holds('_Variants: DE, AT, PRO_', 'DE', 'BASIC')).toBe('no');
    // the edition is not chosen: what the mark says about it stays
    expect(holds('_Variants: DE, AT, PRO_', 'DE')).toEqual({ kind: 'only', codes: ['PRO'] });
    expect(holds('_Variants: DE, AT, PRO_', 'PRO')).toEqual({ kind: 'only', codes: ['DE', 'AT'] });
  });

  test('"not" leaves out every one it names', () => {
    expect(holds('_Variants: not DE, PRO_', 'DE', 'BASIC')).toBe('no');
    expect(holds('_Variants: not DE, PRO_', 'AT', 'PRO')).toBe('no');
    expect(holds('_Variants: not DE, PRO_', 'AT', 'BASIC')).toBe('yes');
    expect(holds('_Variants: not DE, PRO_', 'AT')).toEqual({ kind: 'not', codes: ['PRO'] });
    expect(holds('_Variants: all_', 'AT')).toBe('yes');
  });

  test('a code that no variant has never makes a rule disappear', () => {
    expect(holds('_Variants: DE, AU_', 'DE')).toBe('yes');
    expect(holds('_Variants: DE, AU_', 'AT')).toEqual({ kind: 'only', codes: ['DE', 'AU'] });
    expect(holds('_Variants: AU_', 'AT')).toEqual({ kind: 'only', codes: ['AU'] });
    expect(holds('_Variants: not AU_', 'AT')).toEqual({ kind: 'not', codes: ['AU'] });
    expect(holds('_Variants: _', 'AT')).toEqual({ kind: 'only', codes: [] });
  });

  test('the value that names more counts before the one that names less', () => {
    const value = readVariantValue('_Value: Days: 14; PRO: 20; DE: 30; DE, PRO: 60_')!;
    const of = (...codes: string[]) => valueFor(value, index, index.chosen(codes)!);
    expect(of('DE', 'PRO')).toEqual({ text: '60' });
    expect(of('DE', 'BASIC')).toEqual({ text: '30' });
    expect(of('AT', 'BASIC')).toEqual({ text: '14' });
    expect(of('AT', 'PRO')).toEqual({ text: '20' });
    expect(of('FR')).toEqual({ left: { name: 'Days', base: '14', entries: [{ codes: ['PRO'], text: '20' }] } });
    // for Germany alone: PRO's own 60 counts, so the 20 that PRO has elsewhere is not said beside it
    expect(of('DE')).toEqual({ left: { name: 'Days', base: '30', entries: [{ codes: ['PRO'], text: '60' }] } });
  });

  test('the text for one of two lists never gives a variant of the other two values', () => {
    const left = (line: string, code: string) => valueFor(readVariantValue(line)!, index, index.chosen([code])!);
    // an entry for several keeps those that have no value of their own there
    expect(left('_Value: Days: 14; PRO, BASIC: 20; DE, PRO: 60_', 'DE')).toEqual({ left: { name: 'Days', base: '14', entries: [{ codes: ['PRO'], text: '60' }, { codes: ['BASIC'], text: '20' }] } });
    expect(left('_Value: Days: 14; PRO: 20; DE, pro: 60_', 'DE')).toEqual({ left: { name: 'Days', base: '14', entries: [{ codes: ['pro'], text: '60' }] } });
    // nobody can tell which of these two counts: both stay, and the checks name them
    expect(left('_Value: Days: 14; PRO: 20; PRO: 30_', 'DE')).toEqual({ left: { name: 'Days', base: '14', entries: [{ codes: ['PRO'], text: '20' }, { codes: ['PRO'], text: '30' }] } });
  });

  test('two of one dimension, or a code nobody has, are no choice', () => {
    expect(index.chosen(['DE', 'AT'])).toBeUndefined();
    expect(index.chosen(['XX'])).toBeUndefined();
    expect(index.chosen(['de', 'DE'])).toEqual(['de', null]);
    expect(variantView('_Variants: DE_', 'requirements', COUNTRIES, ['XX'])).toBeNull();
  });

  test('combinations are named without what does not matter', () => {
    const all = variantCombinations(BOTH);
    expect(all).toHaveLength(8);
    expect(nameCombinations(all.filter((c) => c[0] === 'DE'), BOTH)).toEqual({ names: ['DE'], more: 0 });
    expect(nameCombinations(all.filter((c) => c[1] === 'PRO'), BOTH)).toEqual({ names: ['PRO'], more: 0 });
    expect(nameCombinations(all.filter((c) => c[0] === 'DE' || (c[0] === 'AT' && c[1] === 'PRO')), BOTH)).toEqual({ names: ['DE', 'AT · PRO'], more: 0 });
    expect(nameCombinations(variantCombinations(COUNTRIES), COUNTRIES, 3)).toEqual({ names: ['DE', 'AT', 'FR'], more: 1 });
    expect(variantCombinations([])).toEqual([]);
  });
});

describe('reading a document', () => {
  const doc = requirement(
    `1. WHEN a customer sends goods back within {Days to return} days THEN THE shop SHALL refund them

   _Value: Days to return: 14; DE: 30_

2. WHEN a parcel is lost THEN THE shop SHALL pay
   _Variants: not DE_
3. THE shop SHALL answer`,
    '\n_Variants: DE, AT_\n',
  );

  test('both parsers keep the marks out of the text, and one of them says what they are', () => {
    const plain = requirement(`1. WHEN a customer sends goods back within {Days to return} days THEN THE shop SHALL refund them

2. WHEN a parcel is lost THEN THE shop SHALL pay
3. THE shop SHALL answer`);
    const texts = (md: string) => [parseRequirementsMd(md).requirements[0]!.criteria.map((c) => [c.id, c.text]), parseRequirements(md).criteria.map((c) => [c.id, c.text])];
    expect(texts(doc)).toEqual(texts(plain));
    const [r] = parseRequirementsMd(doc).requirements;
    expect(r!.variants).toEqual({ kind: 'only', codes: ['DE', 'AT'] });
    expect(r!.notes).toEqual([]);
    expect(r!.criteria.map((c) => [c.variants?.codes, c.values?.map((v) => v.name)])).toEqual([[undefined, ['Days to return']], [['DE'], undefined], [undefined, undefined]]);
    // and the reader of the marks finds them at the same rules
    const units = variantUnits(doc, 'requirements');
    expect(units.filter((u) => u.mark || u.values.length > 0).map((u) => [u.id, u.mark?.mark.codes, u.values.map((v) => v.value.name)])).toEqual([['1', ['DE', 'AT'], []], ['1.1', undefined, ['Days to return']], ['1.2', ['DE'], []]]);
  });

  test('typed after a line break (Shift and Enter), the lines are read, and the break goes with them', () => {
    const typed = requirement('1. THE shop SHALL refund within {Days} days\\\n   _Variants: DE_\\\n   _Value: Days: 14; DE: 30_\n2. THE shop SHALL answer');
    expect(parseRequirementsMd(typed).requirements[0]!.criteria.map((c) => [c.text, c.variants?.codes])).toEqual([['THE shop SHALL refund within {Days} days', ['DE']], ['THE shop SHALL answer', undefined]]);
    expect(parseRequirements(typed).criteria.map((c) => c.text)).toEqual(['THE shop SHALL refund within {Days} days', 'THE shop SHALL answer']);
    expect(text(typed, 'DE')).toBe(requirement('1. THE shop SHALL refund within 30 days\n2. THE shop SHALL answer'));
    expect(text(typed, 'AT')).toBe(requirement('2. THE shop SHALL answer'));
    // more of the paragraph follows: its break stays; and two signs are one that somebody wrote
    expect(text('One\\\n_Variants: DE_\\\nmore\n', 'DE', COUNTRIES, 'design')).toBe('One\\\nmore\n');
    expect(text('One\\\n_Value: Days: 14; DE: 30_\n', 'DE', COUNTRIES, 'design')).toBe('One\n\nDays: 30\n');
    expect(text('C:\\\\\n_Variants: DE_\n', 'DE', COUNTRIES, 'design')).toBe('C:\\\\\n');
  });

  test('a mark is not a rule of a feature document, and does not change the rule above it', () => {
    const feature = '## Requirements\n\n- REQ-RET-001: Refunds within {Days} days.\n  _Variants: DE_\n  _Value: Days: 14; DE: 30_\n- REQ-RET-002: A receipt.\n';
    expect(parseFeatureRules(feature).map((r) => [r.ref, r.text])).toEqual([['REQ-RET-001', 'Refunds within {Days} days.'], ['REQ-RET-002', 'A receipt.']]);
    expect(variantUnits(feature, 'feature').map((u) => [u.id, u.mark?.mark.codes])).toEqual([[null, undefined], ['REQ-RET-001', ['DE']], ['REQ-RET-002', undefined]]);
    const typed = feature.replace('days.\n', 'days.\\\n').replace('DE_\n', 'DE_\\\n');
    expect(parseFeatureRules(typed).map((r) => r.text)).toEqual(parseFeatureRules(feature).map((r) => r.text));
    expect(text(typed, 'AT', COUNTRIES, 'feature')).toBe('## Requirements\n\n- REQ-RET-002: A receipt.\n');
  });
});

describe('a requirement without a heading for its criteria', () => {
  const doc = (list: string) => `# Requirements\n\n## Requirement 1: Returns\n\n${list}\n\n## Requirement 2: Pay\n\n1. THE shop SHALL take cards\n`;
  const owners = (md: string) => variantUnits(md, 'requirements').filter((u) => u.mark || u.values.length > 0).map((u) => u.text.slice(0, 12));
  const ofRequirement = (md: string) => parseRequirementsMd(md).requirements[0]!.variants?.codes;

  test('a mark in a list item, or right below it, is the item\'s and never takes the requirement away', () => {
    for (const between of ['\n   ', '\n\n   ', '\n']) {
      const md = doc(`1. THE shop SHALL refund within {Days} days${between}_Value: Days: 14; DE: 30_\n2. THE shop SHALL collect it${between}_Variants: not AT_\n3. THE shop SHALL send a receipt`);
      expect([between, owners(md)]).toEqual([between, ['THE shop SHA', 'THE shop SHA']]);
      expect(ofRequirement(md)).toBeUndefined();
      const lines = (markdown: string) => markdown.split(/\n+/);
      expect(lines(text(md, 'AT'))).toEqual(lines(doc('1. THE shop SHALL refund within 14 days\n3. THE shop SHALL send a receipt')));
    }
  });

  test('below its notes, after an empty line, it is the requirement\'s', () => {
    for (const notes of ['- a note\n- and another', '- a note\n\nA sentence.', 'A sentence.']) {
      const md = doc(`${notes}\n\n_Variants: DE_`);
      expect([notes, owners(md), ofRequirement(md)]).toEqual([notes, ['Requirement '], ['DE']]);
      expect(text(md, 'AT')).not.toContain('Returns');
    }
  });
});

describe('the text of one variant', () => {
  test('one text for four countries: 100 rules, 10 of them different', () => {
    const different = new Map<number, [mark: string, words: string]>([
      [7, ['_Variants: DE_', '']],
      [18, ['_Variants: not CH_', '']],
      [23, ['_Value: Days: 14; DE: 30; FR: 14 plus holidays_', ' within {Days} days']],
      [31, ['_Variants: AT, CH_', '']],
      [44, ['_Value: Tax: 19 %; AT: 20 %; FR: 20 %; CH: 8.1 %_', ' with {Tax} tax']],
      [52, ['_Variants: FR_', '']],
      [60, ['_Value: Signature: DE: none; AT: none; FR: by hand; CH: by hand_', '']],
      [75, ['_Variants: not DE, AT_', '']],
      [88, ['_Variants: CH_', '']],
      [99, ['_Value: Hours: 9 to 17; CH: 8:00 to 18:00_', ' open {Hours}']],
    ]);
    const doc = `# Returns\n\n## Behaviour and rules\n\n${Array.from({ length: 100 }, (_, i) => {
      const [mark, words] = different.get(i + 1) ?? [null, ''];
      return `- REQ-RET-${String(i + 1).padStart(3, '0')}: Rule number ${i + 1} holds${words}.\n${mark ? `  ${mark}\n` : ''}`;
    }).join('')}`;
    const rules = (code: string) => new Map(parseFeatureRules(text(doc, code, COUNTRIES, 'feature')).flatMap((r) => (r.ref ? [[Number(r.ref.slice(-3)), r.text] as const] : [])));
    const views = Object.fromEntries(['DE', 'AT', 'FR', 'CH'].map((code) => [code, rules(code)]));
    const missing = Object.fromEntries(Object.entries(views).map(([code, all]) => [code, Array.from({ length: 100 }, (_, i) => i + 1).filter((n) => !all.has(n) && n !== 101)]));
    expect(missing).toEqual({ DE: [31, 52, 75, 88], AT: [7, 52, 75, 88], FR: [7, 31, 88], CH: [7, 18, 52] });
    expect(['DE', 'AT', 'FR', 'CH'].map((code) => views[code]!.get(23))).toEqual(['Rule number 23 holds within 30 days.', 'Rule number 23 holds within 14 days.', 'Rule number 23 holds within 14 plus holidays days.', 'Rule number 23 holds within 14 days.']);
    expect(['DE', 'AT', 'FR', 'CH'].map((code) => views[code]!.get(44))).toEqual(['19 %', '20 %', '20 %', '8.1 %'].map((tax) => `Rule number 44 holds with ${tax} tax.`));
    expect(views.CH!.get(99)).toBe('Rule number 99 holds open 8:00 to 18:00.');
    expect(['DE', 'CH'].map((code) => /Signature: .*/.exec(text(doc, code, COUNTRIES, 'feature'))![0])).toEqual(['Signature: none', 'Signature: by hand']);
    // the 90 that are the same are the same for each, and no mark is left
    for (const [code, all] of Object.entries(views)) {
      for (let n = 1; n <= 100; n++) if (!different.has(n)) expect({ code, n, text: all.get(n) }).toEqual({ code, n, text: `Rule number ${n} holds.` });
      expect(hasVariantMarks(text(doc, code, COUNTRIES, 'feature'))).toBe(false);
    }
    // a common rule changed once is changed for all four
    const changed = doc.replace('Rule number 40 holds.', 'Rule number 40 holds from 1 January.');
    for (const code of ['DE', 'AT', 'FR', 'CH']) expect(parseFeatureRules(text(changed, code, COUNTRIES, 'feature')).find((r) => r.ref === 'REQ-RET-040')!.text).toBe('Rule number 40 holds from 1 January.');
  });

  test('a document without marks, and a document for all, are the ones that are written', () => {
    const plain = requirement('1. THE shop SHALL answer\r\n2. THE shop SHALL {wait}  \n');
    expect(variantView(plain, 'requirements', COUNTRIES, ['DE'])).toEqual({ markdown: plain, left: 0, leftIds: [], missing: [], unknown: [] });
    const marked = requirement('1. THE shop SHALL answer\n   _Variants: DE_');
    expect(variantView(marked, 'requirements', COUNTRIES, [])!.markdown).toBe(marked);
  });

  test('criteria keep their numbers; for a reader outside, a new list begins after a gap', () => {
    const doc = requirement('1. THE shop SHALL a\n2. THE shop SHALL b\n   _Variants: DE_\n3. THE shop SHALL c\n4. THE shop SHALL d\n5. THE shop SHALL e\n   _Variants: DE_\n6. THE shop SHALL f');
    const at = text(doc, 'AT');
    expect(parseRequirementsMd(at).requirements[0]!.criteria.map((c) => c.id)).toEqual(['1.1', '1.3', '1.4', '1.6']);
    expect(at).toContain('1. THE shop SHALL a\n3. THE shop SHALL c\n4. THE shop SHALL d\n6. THE shop SHALL f\n');
    const outside = variantView(doc, 'requirements', COUNTRIES, ['AT'], { forOthers: true })!.markdown;
    expect(outside).toContain('1. THE shop SHALL a\n3) THE shop SHALL c\n4) THE shop SHALL d\n6. THE shop SHALL f\n');
    expect(parseRequirementsMd(outside).requirements[0]!.criteria.map((c) => c.id)).toEqual(['1.1', '1.3', '1.4', '1.6']);
    // nothing left out: nothing is changed
    expect(variantView(doc, 'requirements', COUNTRIES, ['DE'], { forOthers: true })!.markdown).toBe(requirement('1. THE shop SHALL a\n2. THE shop SHALL b\n3. THE shop SHALL c\n4. THE shop SHALL d\n5. THE shop SHALL e\n6. THE shop SHALL f'));
  });

  test('a whole requirement goes with all that is in it, and the next one stays', () => {
    const doc = `${requirement('1. THE shop SHALL a\n   - and more\n', '\n_Variants: DE_\n')}\n### Requirement 2: Pay\n\n#### Acceptance Criteria\n\n1. THE shop SHALL b\n`;
    const view = variantView(doc, 'requirements', COUNTRIES, ['AT'])!;
    expect(view.markdown).toBe('# Requirements: Returns\n\n### Requirement 2: Pay\n\n#### Acceptance Criteria\n\n1. THE shop SHALL b\n');
    expect(view.left).toBe(1);
    expect(text(doc, 'DE')).toBe(doc.replace('_Variants: DE_\n\n', ''));
  });

  test('a missing value says so in the text, with the variant, in the language of the document', () => {
    const doc = requirement('1. WHEN goods come back within {days  TO return} days THEN THE shop SHALL pay\n\n   _Value: Days to return: DE: 30_');
    const view = variantView(doc, 'requirements', BOTH, ['AT', 'PRO'], { language: 'de' })!;
    expect(view.markdown).toContain('within [Days to return: kein Wert für AT · PRO] days');
    expect(view.missing).toEqual([{ rule: '1.1', name: 'Days to return' }]);
    expect(text(doc, 'DE')).toContain('within 30 days');
    // a place nobody filled in is no value either
    expect(text(doc.replace('DE: 30_', 'DE: 30; AT:_'), 'AT')).toContain('[Days to return: no value for AT]');
  });

  test('a value that the text does not name stands under its rule; one of another rule is found by its name', () => {
    const doc = requirement('1. THE shop SHALL take goods back\n   _Value: Days to return: 14; DE: 30_\n2. WHEN {Days to return} days are over THEN THE shop SHALL refuse\n3. THE shop SHALL answer\n   _Value: Hours: 5_');
    // the first value is named by the second rule, so it is not said again under the first
    expect(text(doc, 'DE')).toContain('1. THE shop SHALL take goods back\n2. WHEN 30 days are over THEN THE shop SHALL refuse\n3. THE shop SHALL answer\n\n   Hours: 5\n');
    // two rules with a value of the same name: each its own, and none for a third
    const two = requirement('1. THE shop SHALL a {N}\n   _Value: N: 1; DE: 2_\n2. THE shop SHALL b {N}\n   _Value: N: 3_\n3. THE shop SHALL c {N}');
    expect(text(two, 'DE')).toContain('1. THE shop SHALL a 2\n2. THE shop SHALL b 3\n3. THE shop SHALL c {N}');
  });

  test('one of two dimensions chosen: what the other one decides stays marked', () => {
    const doc = requirement('1. THE shop SHALL a\n   _Variants: DE, PRO_\n2. THE shop SHALL b within {Days} days\n   _Value: Days: 14; DE: 30; DE, PRO: 60; PRO: 20_\n3. THE shop SHALL c\n   _Variants: not PRO_');
    expect(text(doc, 'DE', BOTH)).toContain('1. THE shop SHALL a\n   _Variants: PRO_\n2. THE shop SHALL b within {Days} days\n   _Value: Days: 30; PRO: 60_\n3. THE shop SHALL c\n   _Variants: not PRO_');
    expect(text(doc, ['AT', 'PRO'], BOTH)).toContain('2. THE shop SHALL b within 20 days');
    expect(text(doc, ['AT', 'PRO'], BOTH)).not.toContain('THE shop SHALL c');
    // the line that stays ends the rule when the one after it went, with the break that was between them
    expect(text('THE shop SHALL refund within {Days} days\\\n_Variants: DE, PRO_\\\n_Value: Days: 14; DE: 30_\n', 'DE', BOTH, 'design')).toBe('THE shop SHALL refund within 30 days\\\n_Variants: PRO_\n');
  });

  test('code, front matter and pictures of other text stay as they are', () => {
    const doc = '---\nlanguage: en\n---\n\n## Rules\n\n```\n_Variants: DE_\n{Days}\n```\n\n- One {Days}\n  _Value: Days: 14_\n\nThe end `{id}`.';
    expect(text(doc, 'AT', COUNTRIES, 'feature')).toBe('---\nlanguage: en\n---\n\n## Rules\n\n```\n_Variants: DE_\n{Days}\n```\n\n- One 14\n\nThe end `{id}`.');
  });

  test('a mark under a paragraph, a heading, a nested item and below a list', () => {
    const doc = '# Design\n\nFor all.\n\n_Variants: AT_\n\n## Tax\n\n_Variants: DE_\n\nOnly in Germany.\n\n### More\n\n- also\n\n## Lists\n\n- a\n  - b\n    _Variants: DE_\n  - c\n- d\n\n_Variants: not DE_\n\nEnd.\n';
    expect(text(doc, 'DE', COUNTRIES, 'design')).toBe('# Design\n\n## Tax\n\nOnly in Germany.\n\n### More\n\n- also\n\n## Lists\n\n- a\n  - b\n  - c\n\nEnd.\n');
    expect(text(doc, 'AT', COUNTRIES, 'design')).toBe('# Design\n\nFor all.\n\n## Lists\n\n- a\n  - c\n- d\n\nEnd.\n');
  });
});

test('the rules of a feature one by one: for one variant, or each with what its marks say', () => {
  const feature = `# Returns

## Requirements

- REQ-RET-001: Goods come back within {Days to return} days.
  _Value: Days to return: 14; DE: 30_
- REQ-RET-002: The label is free.
  _Variants: not CH_
- REQ-RET-003: The shop pays back at once.

## Behaviour and rules

_Variants: CH_

- REQ-RET-004: After {Days to return} days nothing is paid back.
`;
  const said = (codes: string[]) => featureRulesFor(feature, COUNTRIES, codes).map((r) => [r.ref, r.text, r.marks]);
  expect(said(['DE'])).toEqual([
    ['REQ-RET-001', 'Goods come back within 30 days.', null],
    ['REQ-RET-002', 'The label is free.', null],
    ['REQ-RET-003', 'The shop pays back at once.', null],
  ]);
  expect(said(['CH']).map(([ref, text]) => [ref, text])).toEqual([
    ['REQ-RET-001', 'Goods come back within 14 days.'],
    ['REQ-RET-003', 'The shop pays back at once.'],
    ['REQ-RET-004', 'After 14 days nothing is paid back.'],
  ]);
  expect(said([])).toEqual([
    ['REQ-RET-001', 'Goods come back within {Days to return} days.', 'Value: Days to return: 14; DE: 30'],
    ['REQ-RET-002', 'The label is free.', 'Variants: not CH'],
    ['REQ-RET-003', 'The shop pays back at once.', null],
    ['REQ-RET-004', 'After {Days to return} days nothing is paid back.', 'Value: Days to return: 14; DE: 30. Variants: CH'],
  ]);
  // a requirement in full depth: its criteria are the rules, with its values and marks
  const deep = '# Returns\n\n## Requirements\n\n_Value: Days to return: 14; DE: 30_\n\n### REQ-RET-001: Goods come back\n\n#### Acceptance Criteria\n\n1. WHEN goods come back within {Days to return} days, THEN the shop SHALL take them.\n2. The label is free.\n';
  expect(featureRulesFor(deep, COUNTRIES, ['DE']).map((r) => [r.ref, r.text])).toEqual([
    ['AC-RET-001.1', 'WHEN goods come back within 30 days, THEN the shop SHALL take them.'],
    ['AC-RET-001.2', 'The label is free.'],
  ]);
  // a document without marks is read as it is
  expect(featureRulesFor('# A\n\n## Requirements\n\n- One rule.\n', COUNTRIES, ['DE'])).toEqual([{ ref: null, text: 'One rule.', marks: null }]);
});

describe('the checks', () => {
  const found = (criteria: string, variants: ProjectVariants = COUNTRIES, head = '') => variantFindings(requirement(criteria, head), 'requirements', variants).map((f) => [f.code, f.severity, f.rule, f.message]);

  test('a value missing for a variant is an error, and only for those the rule holds for', () => {
    expect(found('1. THE shop SHALL wait {Days} days\n   _Value: Days: DE: 30; AT: 14_')).toEqual([['SPEC_VARIANT_VALUE', 'error', '1.1', '"Days" has no value for FR, CH.']]);
    expect(found('1. THE shop SHALL wait {Days} days\n   _Value: Days: DE: 30; AT: 14_\n   _Variants: DE, AT_')).toEqual([]);
    expect(found('1. THE shop SHALL wait {Days} days\n   _Value: Days: 5_')).toEqual([]);
    // a rule for more variants than the one that has the value
    expect(found('1. THE shop SHALL wait {Days} days\n   _Value: Days: DE: 30_\n   _Variants: DE_\n2. THE shop SHALL call after {Days} days')).toEqual([['SPEC_VARIANT_VALUE', 'error', '1.2', '"Days" has no value for AT, FR, CH.']]);
    expect(found('1. THE shop SHALL wait {Days} days\n   _Value: Days: DE: 30; AT, PRO: 9_', BOTH)[0]![3]).toBe('"Days" has no value for AT · BASIC, FR, CH.');
  });

  test('a rule for no variant, a variant that does not exist, a value twice, and a name with a typing error', () => {
    expect(found('1. THE shop SHALL wait\n   _Variants: not DE, AT, FR, CH_')).toEqual([['SPEC_VARIANT_NONE', 'warning', '1.1', '"1.1" holds for no variant.']]);
    expect(found('1. THE shop SHALL wait\n   _Variants: AT_', COUNTRIES, '\n_Variants: DE_\n')).toEqual([['SPEC_VARIANT_NONE', 'warning', '1.1', '"1.1" holds for no variant.']]);
    expect(found('1. THE shop SHALL wait\n   _Variants: DE, AU_')).toEqual([['SPEC_VARIANT_UNKNOWN', 'error', '1.1', 'This project has no variant "AU".']]);
    expect(found('1. THE shop SHALL wait {D}\n   _Value: D: 1; DE: 2; de: 3_')).toEqual([['SPEC_VARIANT_VALUES', 'error', '1.1', '"D" has two values that can both count: DE and de.']]);
    expect(found('1. THE shop SHALL wait {D}\n   _Value: D: 1; DE: 2; PRO: 3_', BOTH)).toEqual([['SPEC_VARIANT_VALUES', 'error', '1.1', '"D" has two values that can both count: DE and PRO.']]);
    expect(found('1. THE shop SHALL wait {D}\n   _Value: D: 1; DE: 2; PRO: 3; DE, PRO: 4_', BOTH)).toEqual([]);
    expect(found('1. THE shop SHALL wait {D}\n   _Value: D: 1; DE: 2; PRO: 3_\n   _Variants: BASIC_', BOTH)).toEqual([]);
    expect(found('1. THE shop SHALL wait {Dais}\n   _Value: Days: 1_')).toEqual([['SPEC_VARIANT_NAME', 'warning', '1.1', 'No value is called "Dais".']]);
    expect(found('1. THE shop SHALL open /orders/{id}')).toEqual([]);
    expect(found('1. THE shop SHALL wait\n   _Variants: _\n   _Value: Days_\n   _Variants: DE_').map((f) => f[0])).toEqual(['SPEC_VARIANT_UNREADABLE', 'SPEC_VARIANT_UNREADABLE', 'SPEC_VARIANT_UNREADABLE']);
  });

  const contradictions = (criteria: string, variants?: ProjectVariants) =>
    analyzeRequirements(requirement(criteria), { variants })
      .findings.filter((f) => f.category === 'inconsistency')
      .map((f) => f.message);

  test('two rules contradict each other only in a variant where both hold', () => {
    const pair = (first: string, second: string) => `1. WHEN a customer asks for a refund THEN THE shop SHALL pay it within 5 days\n${first}2. WHEN a customer asks for a refund THEN THE shop SHALL pay it within 9 days\n${second}`;
    expect(contradictions(pair('', ''), COUNTRIES)).toEqual(['Criteria 1.1 and 1.2 give different limits for the same behaviour.']);
    expect(contradictions(pair('   _Variants: DE_\n', '   _Variants: AT, CH_\n'), COUNTRIES)).toEqual([]);
    expect(contradictions(pair('   _Variants: DE, AT_\n', '   _Variants: AT, CH_\n'), COUNTRIES)).toEqual(['Criteria 1.1 and 1.2 give different limits for the same behaviour (in AT).']);
    expect(contradictions(pair('   _Variants: not FR_\n', ''), COUNTRIES)).toEqual(['Criteria 1.1 and 1.2 give different limits for the same behaviour (in DE, AT, CH).']);
    // nobody knows the variants: the text is compared as it stands
    expect(contradictions(pair('   _Variants: DE_\n', '   _Variants: AT_\n'))).toHaveLength(1);
  });

  test('and with the values each has there', () => {
    const rules = (value: string) => `1. WHEN a customer asks for a refund THEN THE shop SHALL pay it within {Days} days\n   _Value: Days: ${value}_\n2. WHEN a customer asks for a refund THEN THE shop SHALL pay it within 14 days`;
    expect(contradictions(rules('14; DE: 30'), COUNTRIES)).toEqual(['Criteria 1.1 and 1.2 give different limits for the same behaviour (in DE).', 'Criteria 1.1 and 1.2 say the same thing (in AT, FR, CH).']);
    expect(contradictions(rules('30'), COUNTRIES)).toEqual(['Criteria 1.1 and 1.2 give different limits for the same behaviour.']);
    // a criterion is never compared with itself in another variant
    expect(contradictions('1. WHEN a customer asks for a refund THEN THE shop SHALL pay it within {Days} days\n   _Value: Days: 14; DE: 30_', COUNTRIES)).toEqual([]);
  });

  test('the Checks tab shows them for a project with variants, and nothing for one without', () => {
    const file = { kind: 'requirements' as const, markdown: requirement('1. WHEN goods come back THEN THE shop SHALL wait {Days} days\n   _Variants: DE, AU_\n   _Value: Days: AT: 14_') };
    const marks = (variants?: ProjectVariants) => runSpecChecks([file], { ...(variants ? { variants } : {}) }).findings.filter((f) => f.source === 'variants');
    expect(marks()).toEqual([]);
    expect(marks([])).toEqual([]);
    expect(marks(COUNTRIES).map((f) => [f.line, f.code])).toEqual([[11, 'SPEC_VARIANT_VALUE'], [10, 'SPEC_VARIANT_UNKNOWN']].toSorted((a, b) => (a[0] as number) - (b[0] as number)));
    expect(marks(COUNTRIES).find((f) => f.code === 'SPEC_VARIANT_UNKNOWN')).toMatchObject({ line: 10, column: 19, length: 2, severity: 'error', messageKey: 'specs.variants.checks.unknown', values: { code: 'AU' }, criterionId: '1.1' });
    expect(marks(COUNTRIES).find((f) => f.code === 'SPEC_VARIANT_VALUE')).toMatchObject({ severity: 'error', messageKey: 'specs.variants.checks.missing', values: { name: 'Days', variants: 'DE, FR, CH' } });
  });

  test('50 variants and 1,000 criteria are checked in a moment', () => {
    const many: ProjectVariants = [0, 1].map((d) => ({ name: `D${d}`, variants: Array.from({ length: 25 }, (_, i) => ({ code: `${d ? 'E' : 'C'}${i}`, name: `V${i}` })) }));
    const criteria = Array.from({ length: 1000 }, (_, i) => `${i + 1}. WHEN event ${i} happens THEN THE shop SHALL do thing ${i} within {T} days\n   _Value: T: 1; C${i % 25}: 2; C3, E${i % 25}: 3_\n   _Variants: not C${(i * 7) % 25}_`).join('\n');
    const started = performance.now();
    runSpecChecks([{ kind: 'requirements', markdown: requirement(criteria) }], { variants: many });
    expect(performance.now() - started).toBeLessThan(8_000);
  }, 30_000);
});

describe('how a document stands for each variant', () => {
  const variants = [
    { name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }] },
    { name: 'Edition', variants: [{ code: 'PRO', name: 'Professional' }, { code: 'BASIC', name: 'Basic' }] },
  ];
  const markdown = `### Requirement 1: Returns

#### Acceptance Criteria

1. THE shop SHALL refund in {Days} days
   _Value: Days: DE: 30; AT, PRO: 14_
2. THE shop SHALL print a label
   _Variants: DE, PRO_
3. THE shop SHALL answer
   _Variants: not AT_
4. THE shop SHALL wait
`;

  test('counts what is only for some, what is not for it, and what it lacks', () => {
    const state = variantDocumentState(markdown, 'requirements', variants);
    expect(state.rules).toBe(3);
    expect(state.errors).toBe(1);
    expect(Object.fromEntries(state.byVariant)).toEqual({
      DE: { only: 1, not: 0, missing: 0 },
      AT: { only: 0, not: 2, missing: 1 },
      PRO: { only: 1, not: 0, missing: 0 },
      BASIC: { only: 0, not: 1, missing: 1 },
    });
  });

  test('says nothing of a project without variants, or a document without marks', () => {
    expect(variantDocumentState(markdown, 'requirements', []).rules).toBe(0);
    expect(variantDocumentState('1. THE shop SHALL wait\n', 'requirements', variants)).toMatchObject({ rules: 0, errors: 0 });
  });
});

test('words about a rule read as the rule does in the text of the variant', () => {
  const markdown = '# Returns\n\n## Requirements\n\n- A parcel comes back within {Days to return} days for {Fee}\n  _Value: Days to return: 30; AT: 14_\n  _Value: Fee: DE: 5 EUR_\n- A label is printed\n';
  const words = '{days to return} days, {Fee}, {Color}';
  const read = (codes: string[], line = 4) => wordsFor(words, markdown, line, 'feature', BOTH, codes);
  expect(read(['DE'])).toBe('30 days, 5 EUR, {Color}');
  expect(read(['AT', 'PRO'])).toBe('14 days, [Fee: no value for AT · PRO], {Color}');
  // each of them as the document itself says it
  for (const codes of [['DE'], ['AT'], ['AT', 'PRO']]) expect(text(markdown, codes, BOTH, 'feature')).toContain(`within ${read(codes).replace(', ', ' for ').replace(', {Color}', '')}\n`);
  // the only value of this name in the document holds at every rule; where no rule begins, and for nobody's code, nothing changes
  expect(read(['DE'], 7)).toBe('30 days, 5 EUR, {Color}');
  expect([read(['DE'], 1), read(['XX']), read(['DE', 'AT'])]).toEqual([words, words, words]);
});
