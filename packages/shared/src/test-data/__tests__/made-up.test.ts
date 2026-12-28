/** The rows that the plan of a set of made-up test data gives (OLD-8): the limits of its rules, ids that fit, the same rows again. */
import { describe, expect, test } from 'bun:test';
import { caseWords, dayOfIso, makeRows, PLAN_LIMITS, PlanFault, planProblems, yearsBetween, type MadeRows, type PlanCondition, type PlanRule, type TestDataPlan } from '../index.ts';

/** Rule 4,117 of the picture: policies, their customers and their payments. */
const POLICIES: TestDataPlan = {
  day: '2026-12-28',
  tables: [
    { name: 'customers', columns: [{ name: 'customer', type: 'id', shape: 'C-000' }, { name: 'name', type: 'name' }, { name: 'email', type: 'email' }, { name: 'date of birth', type: 'date', from: '1940-01-01', to: '2005-12-31', mayBeEmpty: true }] },
    { name: 'policies', columns: [{ name: 'policy', type: 'id', shape: 'P-000' }, { name: 'customer', type: 'link', table: 'customers' }, { name: 'unpaid since', type: 'date' }, { name: 'premium', type: 'decimal', from: 10, to: 300 }] },
    { name: 'payments', columns: [{ name: 'payment', type: 'id' }, { name: 'policy', type: 'link', table: 'policies' }, { name: 'amount', type: 'decimal' }], each: { table: 'policies', from: 1, to: 3 } },
  ],
  rules: [
    {
      text: 'A policy that was unpaid for more than 60 days ends, unless the customer is older than 80.',
      table: 'policies',
      when: [{ column: 'unpaid since', since: 'days', is: 'over', value: 60 }],
      then: 'ends',
      unless: [{ when: [{ table: 'customers', column: 'date of birth', since: 'years', is: 'over', value: 80 }], then: 'a person decides' }],
      otherwise: 'goes on',
    },
  ],
};
const said = (made: MadeRows) => made.cases.map(c => [...c.reads.map(r => r.value), c.expected]);

/** A table with one column of each kind that a rule can compare. */
const things = (rules: PlanRule[], day = '2026-12-28'): TestDataPlan => ({
  day,
  tables: [
    {
      name: 'things',
      columns: [
        { name: 'thing', type: 'id' },
        { name: 'pieces', type: 'whole' },
        { name: 'price', type: 'decimal' },
        { name: 'rate', type: 'decimal', decimals: 4 },
        { name: 'sent', type: 'date' },
        { name: 'colour', type: 'choice', values: ['red', 'green', 'blue'], mayBeEmpty: true },
        { name: 'note', type: 'text' },
      ],
    },
  ],
  rules,
});
const rule = (when: PlanCondition[], more: Partial<PlanRule> = {}): PlanRule => ({ text: 'A rule', table: 'things', when, then: 'yes', otherwise: 'no', ...more });

describe('the rows of a rule', () => {
  test('the rule of the picture: both limits from both sides, one far from them, and one without a date of birth', () => {
    expect(planProblems(POLICIES)).toEqual([]);
    const made = makeRows(POLICIES, '20261227');
    expect(said(made)).toEqual([
      ['61', '53', 'ends'],
      ['60', '53', 'goes on'],
      ['59', '53', 'goes on'],
      ['61', '81', 'a person decides'],
      ['61', '80', 'ends'],
      ['61', '79', 'ends'],
      ['0', '53', 'goes on'],
      ['61', null, null],
    ]);
    expect(made.cases.map(c => c.id)).toEqual(['P-001', 'P-002', 'P-003', 'P-004', 'P-005', 'P-006', 'P-007', 'P-008']);
    expect(made.cases.map(caseWords)).toEqual([
      'unpaid since just over 60',
      'unpaid since exactly 60',
      'unpaid since just under 60',
      'the exception: date of birth just over 80',
      'the exception: date of birth exactly 80',
      'the exception: date of birth just under 80',
      'an ordinary one',
      'the exception: date of birth is empty',
    ]);
    // 81 years old today, and 81 years old tomorrow
    const born = made.tables[0]!.rows.map(r => r[3]);
    expect([born[3], born[4], born[7]]).toEqual(['1945-12-28', '1945-12-29', '']);
  });

  test.each([
    ['over a whole number', { column: 'pieces', is: 'over', value: 5 }, [['6', 'yes'], ['5', 'no'], ['4', 'no']]],
    ['at least', { column: 'pieces', is: 'at_least', value: 5 }, [['6', 'yes'], ['5', 'yes'], ['4', 'no']]],
    ['at most', { column: 'pieces', is: 'at_most', value: 5 }, [['6', 'no'], ['5', 'yes'], ['4', 'yes']]],
    ['under', { column: 'pieces', is: 'under', value: 5 }, [['6', 'no'], ['5', 'no'], ['4', 'yes']]],
    ['exactly', { column: 'pieces', is: 'equal', value: 5 }, [['6', 'no'], ['5', 'yes'], ['4', 'no']]],
    ['anything but', { column: 'pieces', is: 'not_equal', value: 5 }, [['6', 'yes'], ['5', 'no'], ['4', 'yes']]],
    ['an amount of money, by a cent', { column: 'price', is: 'at_least', value: '49.90' }, [['49.91', 'yes'], ['49.90', 'yes'], ['49.89', 'no']]],
    ['below zero', { column: 'price', is: 'under', value: -10 }, [['-9.99', 'no'], ['-10.00', 'no'], ['-10.01', 'yes']]],
    ['a rate of four digits', { column: 'rate', is: 'over', value: 0.0725 }, [['0.0726', 'yes'], ['0.0725', 'no'], ['0.0724', 'no']]],
    ['a day', { column: 'sent', is: 'at_most', value: '2024-02-29' }, [['2024-03-01', 'no'], ['2024-02-29', 'yes'], ['2024-02-28', 'yes']]],
    ['days since a day', { column: 'sent', since: 'days', is: 'at_least', value: 14 }, [['15', 'yes'], ['14', 'yes'], ['13', 'no']]],
    ['years since a day', { column: 'sent', since: 'years', is: 'at_least', value: 18 }, [['19', 'yes'], ['18', 'yes'], ['17', 'no']]],
  ] as Array<[string, PlanCondition, string[][]]>)('meets it, on the limit and just misses it: %s', (_, condition, rows) => {
    const plan = things([rule([condition])]);
    expect(planProblems(plan)).toEqual([]);
    expect(said(makeRows(plan, 's')).slice(0, 3) as string[][]).toEqual(rows);
  });

  test('an age turns on the birthday, also of somebody born on 29 February', () => {
    const at = (day: string, is: 'over' | 'at_least', value: number) => {
      const plan = things([rule([{ column: 'sent', since: 'years', is, value }])], day);
      return makeRows(plan, 's').tables[0]!.rows.slice(0, 3).map(r => r[4]!);
    };
    expect(at('2026-12-28', 'at_least', 18)).toEqual(['2007-12-28', '2008-12-28', '2008-12-29']);
    for (const day of ['2024-02-29', '2023-02-28', '2023-03-01', '2024-03-01'])
      for (const value of [1, 18, 80]) expect(at(day, 'at_least', value).map(born => yearsBetween(dayOfIso(born)!, dayOfIso(day)!))).toEqual([value + 1, value, value - 1]);
  });

  test('two conditions, a range, words, and empty fields', () => {
    const both = makeRows(things([rule([{ column: 'pieces', is: 'at_least', value: 10 }, { column: 'pieces', is: 'at_most', value: 20 }])]), 's');
    expect(said(both).slice(0, 6)).toEqual([['11', 'yes'], ['10', 'yes'], ['9', 'no'], ['21', 'no'], ['20', 'yes'], ['19', 'yes']]);
    const red = makeRows(things([rule([{ column: 'colour', is: 'equal', value: 'red' }, { column: 'pieces', is: 'over', value: 0 }])]), 's');
    expect(said(red)).toEqual([['red', '1', 'yes'], ['green', '1', 'no'], ['red', '0', 'no'], ['red', '-1', 'no'], ['green', '500', 'no'], [null, '1', null]]);
    const empty = makeRows(things([rule([{ column: 'sent', is: 'empty' }])]), 's');
    expect(empty.cases.map(c => [c.side, c.expected])).toEqual([['empty', 'yes'], ['other', 'no'], ['ordinary', 'no']]);
    expect(empty.tables[0]!.rows[0]![4]).toBe('');
    const note = makeRows(things([rule([{ column: 'note', is: 'not_equal', value: 'urgent' }])]), 's');
    expect(said(note)).toEqual([['urgent', 'no'], ['not urgent', 'yes']]);
  });

  test('the first exception that holds counts, and one that is stricter than the rule', () => {
    const plan = things([
      rule([{ column: 'pieces', is: 'over', value: 60 }], {
        then: 'ends',
        unless: [
          { when: [{ column: 'pieces', is: 'over', value: 365 }], then: 'goes to the lawyer' },
          { when: [{ column: 'colour', is: 'equal', value: 'blue' }], then: 'a person decides' },
        ],
      }),
    ]);
    const rows = said(makeRows(plan, 's'));
    expect(rows).toContainEqual(['61', 'red', 'ends']);
    expect(rows).toContainEqual(['366', 'red', 'goes to the lawyer']);
    expect(rows).toContainEqual(['365', 'red', 'ends']);
    expect(rows).toContainEqual(['61', 'blue', 'a person decides']);
    expect(rows).toContainEqual(['61', null, null]);
  });

  test('a rule or an exception that can never hold is said, not made up', () => {
    const never = things([rule([{ column: 'pieces', is: 'over', value: 10 }, { column: 'pieces', is: 'under', value: 5 }])]);
    expect(planProblems(never)).toEqual([]);
    expect(() => makeRows(never, 's')).toThrow(PlanFault);
    const exception = things([rule([{ column: 'pieces', is: 'over', value: 10 }], { unless: [{ when: [{ column: 'pieces', is: 'under', value: 5 }], then: 'x' }] })]);
    try {
      makeRows(exception, 's');
      throw new Error('it was made');
    } catch (err) {
      expect((err as PlanFault).problem).toEqual({ at: 'rules[0].unless[0].when', why: 'never', name: 'A rule' });
    }
  });

  test('twenty rules: each limit has a row that meets the rule, one that just misses it, and one on it', () => {
    const comparisons = ['over', 'at_least', 'at_most', 'under'] as const;
    const rules = Array.from({ length: 20 }, (_, i): PlanRule => {
      const is = comparisons[i % 4]!;
      const condition: PlanCondition = i % 5 === 0 ? { column: 'sent', since: 'days', is, value: 10 + i } : i % 5 === 1 ? { column: 'price', is, value: `${i}.50` } : i % 5 === 2 ? { column: 'sent', since: 'years', is, value: i } : i % 5 === 3 ? { column: 'rate', is, value: `0.0${i}` } : { column: 'pieces', is, value: i * 100 };
      return { ...rule([condition]), text: `Rule ${i}` };
    });
    const plan = things(rules);
    expect(planProblems(plan)).toEqual([]);
    const { cases } = makeRows(plan, 'twenty');
    for (let i = 0; i < 20; i++) {
      const mine = cases.filter(c => c.rule === i);
      expect(mine.filter(c => c.side !== 'ordinary').map(c => c.side)).toEqual(['over', 'at', 'under']);
      expect(new Set(mine.filter(c => c.side !== 'ordinary').map(c => c.outcome))).toEqual(new Set(['then', 'otherwise']));
    }
    expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
  });
});

describe('the rows of all tables', () => {
  test('every id that a row names is there, and each policy has one to three payments', () => {
    const made = makeRows(POLICIES, 'x');
    for (const table of made.tables)
      for (const link of table.links) {
        const to = made.tables.find(t => t.name === link.table)!;
        const ids = new Set(to.rows.map(r => r[to.id]));
        expect(table.rows.every(r => ids.has(r[link.column]!))).toBe(true);
      }
    const [customers, policies, payments] = made.tables;
    expect(customers!.rows).toHaveLength(policies!.rows.length);
    for (const policy of policies!.rows) {
      const count = payments!.rows.filter(p => p[1] === policy[0]).length;
      expect(count).toBeGreaterThanOrEqual(1);
      expect(count).toBeLessThanOrEqual(3);
    }
    expect(payments!.rows[0]![0]).toBe('PAY-001');
  });

  test('the same seed gives the same rows, another one others; one more column changes no other', () => {
    expect(makeRows(POLICIES, '1')).toEqual(makeRows(structuredClone(POLICIES), '1'));
    expect(makeRows(POLICIES, '1').tables[0]!.rows[0]).not.toEqual(makeRows(POLICIES, '2').tables[0]!.rows[0]);
    const wider = structuredClone(POLICIES) as { tables: Array<{ columns: unknown[] }> } & TestDataPlan;
    wider.tables[1]!.columns.push({ name: 'city', type: 'city' });
    expect(makeRows(wider, '1').tables[1]!.rows.map(r => r.slice(0, 4))).toEqual(makeRows(POLICIES, '1').tables[1]!.rows);
  });

  test('more like one of them: the same values for the rule, other people, and nobody gets another id', () => {
    const before = makeRows(POLICIES, '1');
    const after = makeRows({ ...POLICIES, more: [{ table: 'policies', id: 'P-008', rows: 3 }] }, '1');
    expect(after.tables[1]!.rows.slice(0, 8)).toEqual(before.tables[1]!.rows);
    expect(after.cases.slice(8).map(c => [c.id, c.isMore, c.expected, c.side])).toEqual([['P-009', true, null, 'empty'], ['P-010', true, null, 'empty'], ['P-011', true, null, 'empty']]);
    const names = after.tables[0]!.rows.slice(7).map(r => r[2]);
    expect(new Set(names).size).toBe(4);
    expect(after.tables[2]!.rows.slice(0, before.tables[2]!.rows.length)).toEqual(before.tables[2]!.rows);
    expect(() => makeRows({ ...POLICIES, more: [{ table: 'policies', id: 'P-099', rows: 1 }] }, '1')).toThrow('unknown_row');
  });

  test('a table that no rule is about, one that links to itself, and a limit on the rows', () => {
    const plan: TestDataPlan = { day: '2026-12-28', tables: [{ name: 'people', columns: [{ name: 'id', type: 'id' }, { name: 'boss', type: 'link', table: 'people' }], rows: 4 }], rules: [] };
    expect(planProblems(plan)).toEqual([]);
    expect(makeRows(plan, 's').tables[0]!.rows).toEqual([['PEO-001', ''], ['PEO-002', ''], ['PEO-003', ''], ['PEO-004', '']]);
    const many: TestDataPlan = { ...plan, tables: [{ ...plan.tables[0]!, rows: PLAN_LIMITS.rows }, { name: 'cars', columns: [{ name: 'car', type: 'id' }, { name: 'of', type: 'link', table: 'people' }], each: { table: 'people', from: 1, to: 1 } }] };
    expect(() => makeRows(many, 's')).toThrow('too_many_rows');
  });

  test('made-up people belong to nobody', () => {
    const plan: TestDataPlan = { day: '2026-12-28', tables: [{ name: 'people', rows: 200, columns: [{ name: 'id', type: 'id' }, { name: 'name', type: 'name' }, { name: 'mail', type: 'email' }, { name: 'phone', type: 'phone' }, { name: 'iban', type: 'iban' }, { name: 'zip', type: 'postcode' }] }], rules: [] };
    const { rows } = makeRows(plan, 's').tables[0]!;
    for (const row of rows) {
      expect(row[2]).toMatch(/^[a-z]+\.[a-z]+\.\d+@example\.test$/);
      expect(row[3]).toMatch(/^\+49 30 23125\d{3}$/);
      // no bank has this code, and the check digits are right
      expect(row[4]).toMatch(/^DE\d\d00000000\d{10}$/);
      const digits = `${row[4]!.slice(4)}1314${row[4]!.slice(2, 4)}`;
      expect(BigInt(digits) % 97n).toBe(1n);
      expect(row[5]).toMatch(/^\d{5}$/);
    }
    expect(new Set(rows.map(r => r[2])).size).toBe(200);
  });
});
