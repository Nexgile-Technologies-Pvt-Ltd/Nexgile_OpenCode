/** What is wrong with a plan of made-up test data, by its place (OLD-8), and the days that its rows are counted by. */
import { describe, expect, test } from 'bun:test';
import { calendarDay, dayNumber, dayOfIso, FIRST_DAY, isoOf, LAST_DAY, numberText, PLAN_LIMITS, planProblems, unitsOf, yearsBefore, yearsBetween, type PlanColumn, type TestDataPlan } from '../index.ts';

const plan = (over: Partial<TestDataPlan> = {}): TestDataPlan => ({
  day: '2026-12-28',
  tables: [
    { name: 'orders', columns: [{ name: 'order', type: 'id' }, { name: 'pieces', type: 'whole' }, { name: 'state', type: 'choice', values: ['open', 'paid'] }, { name: 'customer', type: 'link', table: 'customers' }] },
    { name: 'customers', columns: [{ name: 'customer', type: 'id' }, { name: 'born', type: 'date' }] },
  ],
  rules: [{ text: 'r', table: 'orders', when: [{ column: 'pieces', is: 'over', value: 5 }], then: 'a', otherwise: 'b' }],
  ...over,
});
const first = (p: TestDataPlan) => {
  const [problem] = planProblems(p);
  return problem ? `${problem.at}: ${problem.why}${problem.name === undefined ? '' : ` ${problem.name}`}` : null;
};
const withColumn = (column: PlanColumn) => plan({ tables: [{ name: 'orders', columns: [...plan().tables[0]!.columns, column] }, plan().tables[1]!] });
const withRule = (when: TestDataPlan['rules'][number]['when'], table = 'orders') => plan({ rules: [{ text: 'r', table, when, then: 'a', otherwise: 'b' }] });

describe('a plan', () => {
  test('that fits has no problem', () => expect(planProblems(plan())).toEqual([]));

  test.each([
    ['no day', plan({ day: '2026-02-30' }), 'day: day 2026-02-30'],
    ['no table', plan({ tables: [], rules: [] }), 'tables: no_table'],
    ['a table without an id', plan({ tables: [{ name: 't', columns: [{ name: 'a', type: 'text' }] }], rules: [] }), 'tables[0].columns: no_id t'],
    ['a table with two', plan({ tables: [{ name: 't', columns: [{ name: 'a', type: 'id' }, { name: 'b', type: 'id' }] }], rules: [] }), 'tables[0].columns: two_ids t'],
    ['two tables of one name', plan({ tables: [...plan().tables, { name: 'ORDERS', columns: [{ name: 'a', type: 'id' }] }] }), 'tables[2].name: name_twice ORDERS'],
    ['two columns of one name', withColumn({ name: 'Pieces', type: 'text' }), 'tables[0].columns[4].name: name_twice Pieces'],
    ['a name with a line break', withColumn({ name: 'a\nb', type: 'text' }), 'tables[0].columns[4].name: name a\nb'],
    ['a link to nothing', withColumn({ name: 'shop', type: 'link', table: 'shops' }), 'tables[0].columns[4].table: unknown_table shops'],
    ['a choice without values', withColumn({ name: 'kind', type: 'choice' }), 'tables[0].columns[4].values: no_values kind'],
    ['a range from its end', withColumn({ name: 'n', type: 'whole', from: 5, to: 1 }), 'tables[0].columns[4]: range n'],
    ['more digits than the column has', withColumn({ name: 'n', type: 'decimal', from: '1.234' }), 'tables[0].columns[4].from: value 1.234'],
    ['an unknown table of a rule', withRule([{ column: 'pieces', is: 'over', value: 1 }], 'cars'), 'rules[0].table: unknown_table cars'],
    ['a rule without a condition', withRule([]), 'rules[0].when: no_condition'],
    ['an unknown column', withRule([{ column: 'weight', is: 'over', value: 1 }]), 'rules[0].when[0].column: unknown_column weight'],
    ['a column of a table that is not linked', withRule([{ table: 'orders', column: 'pieces', is: 'over', value: 1 }], 'customers'), 'rules[0].when[0].table: not_linked orders'],
    ['more or less of a choice', withRule([{ column: 'state', is: 'over', value: 'open' }]), 'rules[0].when[0].is: comparison state'],
    ['a choice that is none', withRule([{ column: 'state', is: 'equal', value: 'lost' }]), 'rules[0].when[0].value: value lost'],
    ['a word for a number', withRule([{ column: 'pieces', is: 'over', value: 'many' }]), 'rules[0].when[0].value: value many'],
    ['no value', withRule([{ column: 'pieces', is: 'over' }]), 'rules[0].when[0].value: value '],
    ['days since a number', withRule([{ column: 'pieces', since: 'days', is: 'over', value: 1 }]), 'rules[0].when[0].since: comparison pieces'],
    ['an id that is compared', withRule([{ column: 'order', is: 'equal', value: 'x' }]), 'rules[0].when[0].column: comparison order'],
    ['too many rules', plan({ rules: Array.from({ length: PLAN_LIMITS.rules + 1 }, () => plan().rules[0]!) }), 'rules: too_many'],
    ['rows for each of a table that it does not link to', plan({ tables: [plan().tables[0]!, { ...plan().tables[1]!, each: { table: 'orders', from: 1, to: 2 } }] }), 'tables[1].each.table: not_linked orders'],
  ] as Array<[string, TestDataPlan, string]>)('says where it is wrong: %s', (_, p, said) => expect(first(p)).toBe(said));

  test('tables that link to each other in a circle', () => {
    const link = (name: string, to: string) => ({ name, columns: [{ name: 'id', type: 'id' as const }, { name: 'of', type: 'link' as const, table: to }] });
    expect(first(plan({ tables: [link('a', 'b'), link('b', 'c'), link('c', 'a')], rules: [] }))).toBe('tables: circle a');
    expect(first(plan({ tables: [link('a', 'a')], rules: [] }))).toBeNull();
  });
});

describe('days and numbers', () => {
  test('a day is the same after it was a number, from the year 1 to 9999', () => {
    expect([isoOf(FIRST_DAY), isoOf(LAST_DAY), isoOf(0)]).toEqual(['0001-01-01', '9999-12-31', '1970-01-01']);
    for (let n = FIRST_DAY; n <= LAST_DAY; n += 997) expect(dayNumber(calendarDay(n))).toBe(n);
    for (const iso of ['1899-12-31', '1900-02-28', '1900-03-01', '2000-02-29', '2024-02-29', '2100-02-28', '2100-03-01']) {
      expect(isoOf(dayOfIso(iso)!)).toBe(iso);
      expect(dayOfIso(iso)! * 86_400_000).toBe(Date.parse(`${iso}T00:00:00Z`));
    }
    expect(['1900-02-29', '2100-02-29', '2023-02-29', '2026-13-01', '2026-00-10', '0000-01-01', '26-01-01', ''].map(dayOfIso)).toEqual(Array(8).fill(null));
  });

  test('full years, with leap days', () => {
    const years = (a: string, b: string) => yearsBetween(dayOfIso(a)!, dayOfIso(b)!);
    expect([years('2004-02-29', '2022-02-28'), years('2004-02-29', '2022-03-01'), years('1945-12-28', '2026-12-28'), years('1945-12-29', '2026-12-28')]).toEqual([17, 18, 81, 80]);
    expect(isoOf(yearsBefore(dayOfIso('2024-02-29')!, 1))).toBe('2023-02-28');
    expect(isoOf(yearsBefore(dayOfIso('2024-02-29')!, 3_000))).toBe('0001-01-01');
  });

  test('numbers stay exact', () => {
    expect([unitsOf('49.90', 2), unitsOf(0.1 + 0.2, 1), unitsOf('0.30', 1), unitsOf('−5', 0), unitsOf(1e21, 0), unitsOf('1,5', 2), unitsOf('', 0), unitsOf(undefined, 0)]).toEqual([4990, 3, 3, -5, null, null, null, null]);
    expect([numberText(4990, 2), numberText(-5, 2), numberText(0, 2), numberText(-1250, 2), numberText(7, 0)]).toEqual(['49.90', '-0.05', '0.00', '-12.50', '7']);
  });
});
