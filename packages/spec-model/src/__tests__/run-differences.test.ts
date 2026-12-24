import { describe, expect, test } from 'bun:test';
import {
  compareDecimals,
  decimalText,
  groupDifferences,
  kindOfDifference,
  parseDecimal,
  patternKey,
  roundDecimal,
  ruleApplies,
  ruleFinder,
  ruleFor,
  sameValue,
  subtract,
  whenHolds,
  type Difference,
  type DifferencePattern,
  type DifferenceRule,
  type DifferenceWhen,
} from '../run-differences.ts';

const d = (text: string) => parseDecimal(text)!;
const row = (field: string, old: string | null, now: string | null, group: string | null = null): Difference => ({ field, old, new: now, group });
const rule = (r: Partial<DifferenceRule>): DifferenceRule => ({ field: 'Tax', when: { kind: 'any' }, groups: null, until: null, ...r });
const ruleHolds = (r: DifferenceRule, x: Difference, day: string) => ruleFinder([r], day)(x) === r;

describe('amounts are decimals', () => {
  test('0.1 and 0.2 are 0.3, and a large amount keeps every digit', () => {
    expect(decimalText(subtract(d('0.3'), d('0.1')))).toBe('0.2');
    expect(0.3 - 0.1).not.toBe(0.2);
    expect(decimalText(subtract(d('90071992547409931.05'), d('0.01')))).toBe('90071992547409931.04');
    expect(whenHolds({ kind: 'below', amount: '0.05' }, { old: '1.10', new: '1.15' })).toBe(false);
    // as floating point the difference of the two is 0.04999999999999982
    expect(1.15 - 1.1).toBeLessThan(0.05);
  });
  test('what is an amount', () => {
    for (const text of ['4.90', '-4.90', '+4', '0', '007', ' 12.5 ', '-0.00']) expect(parseDecimal(text)).not.toBeNull();
    for (const text of ['', '4,90', '1.234.567', '1,234.50', '4.', '.5', '1e3', '€4', '4 %', 'NaN', '12a', '1'.repeat(31), `0.${'1'.repeat(21)}`]) expect(parseDecimal(text)).toBeNull();
  });
  test('text and size', () => {
    expect(['4.90', '-0.50', '100', '0.00', '-0.00', '-12.340', '007.10'].map((t) => decimalText(d(t)))).toEqual(['4.9', '-0.5', '100', '0', '0', '-12.34', '7.1']);
    expect(compareDecimals(d('4.9'), d('4.90'))).toBe(0);
    expect(compareDecimals(d('-5'), d('4'))).toBe(-1);
    expect(compareDecimals(d('0.10'), d('0.09'))).toBe(1);
  });
  test('a half is rounded away from zero', () => {
    expect(['1.005', '1.004', '-1.005', '2.5', '0.999'].map((t) => decimalText(roundDecimal(d(t), 2)))).toEqual(['1.01', '1', '-1.01', '2.5', '1']);
    expect(['2.5', '3.5', '-2.5', '0.49'].map((t) => decimalText(roundDecimal(d(t), 0)))).toEqual(['3', '4', '-3', '0']);
  });
  test('the same value in another spelling', () => {
    expect(sameValue('4.90', '4.9')).toBe(true);
    expect(sameValue('-0.00', '0')).toBe(true);
    expect(sameValue('AT ', 'AT')).toBe(true);
    expect(sameValue('at', 'AT')).toBe(false);
    expect(sameValue(null, '')).toBe(false);
    expect(sameValue('4,90', '4.90')).toBe(false);
  });
});

describe('expected differences', () => {
  const holds = (when: DifferenceWhen, old: string | null, now: string | null) => whenHolds(when, { old, new: now });
  test('equal after rounding', () => {
    expect(holds({ kind: 'rounded', places: 1 }, '4.94', '4.9')).toBe(true);
    expect(holds({ kind: 'rounded', places: 1 }, '4.95', '4.9')).toBe(false);
    expect(holds({ kind: 'rounded', places: 0 }, '-1.5', '-2')).toBe(true);
    expect(holds({ kind: 'rounded', places: 2 }, '4.9', null)).toBe(false);
    expect(holds({ kind: 'rounded', places: 2 }, 'four', 'four')).toBe(false);
  });
  test('smaller than an amount, in both directions, and not the amount itself', () => {
    expect(holds({ kind: 'below', amount: '0.05' }, '10.00', '10.04')).toBe(true);
    expect(holds({ kind: 'below', amount: '0.05' }, '10.04', '10.00')).toBe(true);
    expect(holds({ kind: 'below', amount: '0.05' }, '10.00', '10.05')).toBe(false);
    expect(holds({ kind: 'below', amount: '0.05' }, null, '0.01')).toBe(false);
  });
  test('values from a list: either side may take every value, and an empty text stands for no value', () => {
    const when: DifferenceWhen = { kind: 'values', old: ['4.90', '5.90'], new: ['0'] };
    expect(holds(when, '4.9', '0.00')).toBe(true);
    expect(holds(when, '6.90', '0.00')).toBe(false);
    expect(holds(when, '4.90', '1')).toBe(false);
    expect(holds({ kind: 'values', old: null, new: ['open'] }, 'OPN', 'open')).toBe(true);
    expect(holds({ kind: 'values', old: null, new: [''] }, 'x', null)).toBe(true);
    expect(holds({ kind: 'values', old: null, new: [''] }, 'x', 'y')).toBe(false);
  });
  test('the field, the group and the last day', () => {
    const r = rule({ when: { kind: 'below', amount: '0.05' }, groups: ['AT', 'CH'], until: '2027-03-31' });
    expect(ruleHolds(r, row('Tax', '1.00', '1.01', 'AT'), '2027-03-31')).toBe(true);
    expect(ruleHolds(r, row('Tax', '1.00', '1.01', 'AT'), '2027-04-01')).toBe(false);
    expect(ruleHolds(r, row('Tax', '1.00', '1.01', 'DE'), '2027-03-01')).toBe(false);
    expect(ruleHolds(r, row('Tax', '1.00', '1.01'), '2027-03-01')).toBe(false);
    expect(ruleHolds(r, row('Total', '1.00', '1.01', 'AT'), '2027-03-01')).toBe(false);
    expect(ruleHolds(rule({ groups: null, when: { kind: 'below', amount: '1' } }), row('Tax', '1.00', '1.01'), '2027-03-01')).toBe(true);
    expect(ruleApplies({ until: null }, '9999-12-31')).toBe(true);
  });
});

describe('groups of what is left', () => {
  const shown = (rows: Difference[], known?: Map<string, DifferencePattern[]>, most?: number) => groupDifferences(rows, known, most).map((g) => [g.field, g.pattern, g.rows.length]);

  test('the example of the issue: shipping cost, old 4.90, new 0.00, 48 cases', () => {
    const rows = Array.from({ length: 48 }, (_, n) => row('Shipping cost', n % 2 ? '4.90' : '4.9', '0.00', 'AT'));
    expect(shown(rows)).toEqual([['Shipping cost', { kind: 'pair', old: '4.9', new: '0.00' }, 48]]);
  });
  test('the same amount more in every case is one group, whatever the values are', () => {
    const rows = Array.from({ length: 40 }, (_, n) => row('Total', `${100 + n}.10`, `${101 + n}.60`));
    expect(shown(rows)).toEqual([['Total', { kind: 'by', by: '1.5' }, 40]]);
    expect(shown(rows.map((r) => ({ ...r, old: r.new, new: r.old })))).toEqual([['Total', { kind: 'by', by: '-1.5' }, 40]]);
  });
  test('the values are named when they make up nearly all of an amount', () => {
    const rows = [...Array.from({ length: 48 }, () => row('Shipping cost', '4.90', '0.00')), row('Shipping cost', '9.90', '5.00')];
    expect(shown(rows)).toEqual([
      ['Shipping cost', { kind: 'pair', old: '4.90', new: '0.00' }, 48],
      ['Shipping cost', { kind: 'smaller' }, 1],
    ]);
  });
  test('what has nothing in common goes by its kind', () => {
    const rows = [...Array.from({ length: 30 }, (_, n) => row('Discount', `${n + 1}.00`, `${(n + 1) * 2 + (n % 7)}.00`)), row('Discount', '3', '0'), row('Discount', '7', '0'), row('Discount', 'none', '5')];
    expect(shown(rows)).toEqual([
      ['Discount', { kind: 'larger' }, 30],
      ['Discount', { kind: 'to_zero' }, 2],
      ['Discount', { kind: 'text' }, 1],
    ]);
  });
  test('one case has the pattern of its values', () => {
    expect(shown([row('Status', 'paid', 'open')])).toEqual([['Status', { kind: 'pair', old: 'paid', new: 'open' }, 1]]);
    expect(shown([row('Status', 'paid', null)])).toEqual([['Status', { kind: 'pair', old: 'paid', new: null }, 1]]);
  });
  test('fields never share a group, and the largest group of a field is first', () => {
    const rows = [...Array.from({ length: 5 }, () => row('A', '1', '2')), ...Array.from({ length: 9 }, () => row('A', '7', '3')), ...Array.from({ length: 5 }, () => row('B', '1', '2'))];
    expect(shown(rows)).toEqual([
      ['A', { kind: 'pair', old: '7', new: '3' }, 9],
      ['A', { kind: 'pair', old: '1', new: '2' }, 5],
      ['B', { kind: 'pair', old: '1', new: '2' }, 5],
    ]);
  });
  test('the next night the same difference finds its group, also when it is one case, and in another spelling', () => {
    const known = new Map<string, DifferencePattern[]>([['Shipping cost', [{ kind: 'pair', old: '4.90', new: '0.00' }]], ['Total', [{ kind: 'by', by: '1.5' }]]]);
    const rows = [row('Shipping cost', '4.9', '0'), row('Shipping cost', '5.90', '0'), row('Total', '7', '8.50'), row('Total', '8', '9.50'), row('Total', '8', '3')];
    const found = groupDifferences(rows, known);
    expect(found.map((g) => [g.field, g.key, g.rows])).toEqual([
      ['Shipping cost', patternKey({ kind: 'pair', old: '4.90', new: '0.00' }), [0]],
      ['Shipping cost', patternKey({ kind: 'pair', old: '5.90', new: '0' }), [1]],
      ['Total', patternKey({ kind: 'by', by: '1.5' }), [2, 3]],
      ['Total', patternKey({ kind: 'pair', old: '8', new: '3' }), [4]],
    ]);
  });
  test('a new kind of difference is not hidden behind a known one that is wide', () => {
    const known = new Map<string, DifferencePattern[]>([['Total', [{ kind: 'larger' }]]]);
    const rows = [...Array.from({ length: 20 }, (_, n) => row('Total', `${n + 1}`, `${n * 3 + 3}`)), ...Array.from({ length: 6 }, () => row('Total', '4.90', '9.90'))];
    expect(shown(rows, known)).toEqual([
      ['Total', { kind: 'larger' }, 20],
      ['Total', { kind: 'pair', old: '4.90', new: '9.90' }, 6],
    ]);
  });
  test('every row is in one group, also past the most new patterns', () => {
    const rows = Array.from({ length: 1_000 }, (_, n) => row('Status', `old ${n % 100}`, `new ${n % 100}`));
    const groups = groupDifferences(rows, undefined, 10);
    expect(groups).toHaveLength(11);
    expect(groups[0]).toMatchObject({ pattern: { kind: 'text' } });
    expect(groups.flatMap((g) => g.rows).sort((a, b) => a - b)).toEqual(rows.map((_, n) => n));
  });
  test('100,000 rows in less than two seconds', () => {
    const rows = Array.from({ length: 100_000 }, (_, n) => row(`Field ${n % 20}`, `${(n * 7) % 9_973}.${n % 90 + 10}`, `${(n * 13) % 9_967}.${n % 80 + 10}`, `G${n % 9}`));
    const from = performance.now();
    const groups = groupDifferences(rows);
    expect(performance.now() - from).toBeLessThan(2_000);
    expect(groups.reduce((sum, g) => sum + g.rows.length, 0)).toBe(100_000);
  });
  test('the kinds', () => {
    expect([row('x', '1', null), row('x', null, '1'), row('x', '1', '0.00'), row('x', '0', '1'), row('x', '1', '2'), row('x', '2', '1'), row('x', 'a', '1')].map(kindOfDifference)).toEqual(['emptied', 'filled', 'to_zero', 'from_zero', 'larger', 'smaller', 'text']);
  });
});

describe('the rule that is offered for a group', () => {
  const offered = (rows: Difference[]) => {
    const r = ruleFor(rows);
    // it holds for every row it was made for
    for (const x of rows) expect(ruleHolds({ field: x.field, until: null, ...r }, x, '2027-01-01')).toBe(true);
    return r;
  };
  test('the two values, for the groups they came with', () => {
    expect(offered([row('S', '4.90', '0.00', 'AT'), row('S', '4.9', '0', 'AT')])).toEqual({ when: { kind: 'values', old: ['4.9'], new: ['0'] }, groups: ['AT'] });
  });
  test('rounding, before a list of amounts', () => {
    expect(offered([row('T', '1.004', '1.00'), row('T', '2.996', '3.00')])).toEqual({ when: { kind: 'rounded', places: 2 }, groups: null });
  });
  test('an amount that all of them are below, when there are too many values for a list', () => {
    const rows = Array.from({ length: 30 }, (_, n) => row('T', `${n}.505`, `${n}.${n % 2 ? '49' : '52'}`, `G${n}`));
    expect(offered(rows)).toEqual({ when: { kind: 'below', amount: '0.016' }, groups: null });
  });
  test('words, and a value that is gone', () => {
    const rows = Array.from({ length: 30 }, (_, n) => row('Note', `text ${n}`, null, 'DE'));
    expect(offered(rows)).toEqual({ when: { kind: 'values', old: null, new: [''] }, groups: ['DE'] });
    expect(offered(Array.from({ length: 30 }, (_, n) => row('Note', `text ${n}`, `other ${n}`, 'DE')))).toEqual({ when: { kind: 'any' }, groups: ['DE'] });
  });
});

describe('many rules', () => {
  test('the first one that holds counts', () => {
    const [first, second, over] = [rule({ when: { kind: 'below', amount: '1' }, groups: ['AT'] }), rule({ when: { kind: 'below', amount: '2' } }), rule({ until: '2027-01-01' })];
    const find = ruleFinder([over, first, second], '2027-01-02');
    expect(find(row('Tax', '1', '1.5', 'AT'))).toBe(first);
    expect(find(row('Tax', '1', '1.5', 'DE'))).toBe(second);
    expect(find(row('Tax', '1', '4'))).toBeNull();
    expect(find(row('Total', '1', '1.5'))).toBeNull();
    expect(ruleFinder([over, first], '2027-01-01')(row('Tax', '1', '1.5', 'AT'))).toBe(over);
  });
  test('200 rules of one field and 100,000 differences that none of them covers', () => {
    const find = ruleFinder(Array.from({ length: 200 }, (_, n) => rule({ when: n % 2 ? { kind: 'below', amount: '0.05' } : { kind: 'rounded', places: n % 4 } })), '2027-01-01');
    const from = performance.now();
    let found = 0;
    for (let n = 0; n < 100_000; n++) if (find(row('Tax', `${n}.25`, `${n + 2}.75`))) found += 1;
    expect(found).toBe(0);
    // 3.6 seconds on the machine this was written on
    expect(performance.now() - from).toBeLessThan(30_000);
  }, 60_000);
});
