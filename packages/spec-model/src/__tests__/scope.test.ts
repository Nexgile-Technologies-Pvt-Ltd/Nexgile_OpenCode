/** SCP-11: the cut line of the Scope board, worked out by hand. */
import { describe, expect, it } from 'bun:test';
import { runSpecChecks } from '../checks.ts';
import { DEFAULT_SCOPE_SETTINGS, effortDays, isNotNow, needsLoop, notNowIds, requirementIdOf, scopeCut, scopeMoves, scopeSums, tasksLeftOut, type RequirementImportance, type ScopedTask, type ScopeItem } from '../scope.ts';

const item = (key: string, importance: RequirementImportance | null, value: number | null, days: number | null, needs: string[] = []): ScopeItem => ({ key, importance, value, days, needs });

/**
 * Thirty requirements and 40 days. By hand, days in brackets, value for a day after the slash:
 *
 * must:   R4 (1)/3, R2 (2)/2, R1 (3)/1.67, R7 (4)/1 with R20 (2), which it needs, R8 (1)/1 (less value than R7),
 *         R3 (8)/0.63, R5 (5)/0.4 = 26. R6 has no effort.
 * should: R9 (2)/2.5 = 28, R16 (2)/2 = 30, R10 (3)/1.33 with R25 (1), "not now", which it needs = 34, R12 (5)/1 = 39,
 *         R11 (3)/1 does not fit: 42. The line is here, one day is left. Of the rest only R15 (1), which has no value,
 *         would still fit. R14 has no effort.
 */
const THIRTY: ScopeItem[] = [
  item('R1', 'must', 5, 3),
  item('R2', 'must', 4, 2),
  item('R3', 'must', 5, 8),
  item('R4', 'must', 3, 1),
  item('R5', 'must', 2, 5),
  item('R6', 'must', 5, null, ['R22']),
  item('R7', 'must', 4, 4, ['R20']),
  item('R8', 'must', 1, 1),
  item('R9', 'should', 5, 2),
  item('R10', 'should', 4, 3, ['R25']),
  item('R11', 'should', 3, 3),
  item('R12', 'should', 5, 5, ['R9']),
  item('R13', 'should', 2, 8),
  item('R14', 'should', 3, null),
  item('R15', 'should', null, 1),
  item('R16', 'should', 4, 2),
  item('R17', 'should', 1, 3),
  item('R18', 'could', 5, 2),
  item('R19', 'could', 4, 1, ['R27']),
  item('R20', 'could', 1, 2),
  item('R21', 'could', 3, 3),
  item('R22', 'could', 2, 2),
  item('R23', 'could', 2, 5),
  item('R24', 'could', null, 2),
  item('R25', 'not_now', 2, 1),
  item('R26', 'not_now', 5, 1),
  item('R27', 'not_now', 1, 3),
  item('R28', 'not_now', null, null),
  item('R29', null, 3, 2),
  item('R30', null, null, null),
];

describe('thirty requirements and 40 days', () => {
  const cut = scopeCut(THIRTY, 40);
  const of = (state: string) => cut.rows.filter((r) => r.state === state).map((r) => r.key);

  it('draws the line where it is by hand, with what a requirement needs before it', () => {
    expect(cut.rows.filter((r) => r.state === 'in').map((r) => `${r.key} ${r.days} ${r.total}`)).toEqual([
      'R4 1 1',
      'R2 2 3',
      'R1 3 6',
      'R20 2 8',
      'R7 4 12',
      'R8 1 13',
      'R3 8 21',
      'R5 5 26',
      'R9 2 28',
      'R16 2 30',
      'R25 1 31',
      'R10 3 34',
      'R12 5 39',
    ]);
    expect({ used: cut.used, left: cut.left }).toEqual({ used: 39, left: 1 });
    expect(of('also')).toEqual(['R15']);
    // R27, not now, would come back with R19, which does not fit
    expect(of('out')).toEqual(['R11', 'R17', 'R13', 'R27', 'R19', 'R18', 'R21', 'R22', 'R23', 'R24']);
  });

  it('says why one stands before its turn', () => {
    const early = cut.rows.filter((r) => r.neededBy).map(({ key, neededBy, returns, state }) => ({ key, neededBy, returns, state }));
    expect(early).toEqual([
      { key: 'R20', neededBy: 'R7', returns: false, state: 'in' },
      { key: 'R25', neededBy: 'R10', returns: true, state: 'in' },
      { key: 'R27', neededBy: 'R19', returns: true, state: 'out' },
    ]);
  });

  it('lists those without effort, and those nobody sorted, apart and never counts them as nothing', () => {
    expect(cut.withoutEffort).toEqual(['R6', 'R14']);
    expect(cut.unsorted).toEqual(['R29', 'R30']);
    expect(cut.rows.some((r) => ['R6', 'R14', 'R28', 'R29', 'R30'].includes(r.key))).toBe(false);
    // nobody knows whether R6 fits, and it needs one that does not
    expect(cut.atRisk).toEqual([{ key: 'R6', needs: 'R22', state: 'out' }]);
  });

  it('moves what does not fit to "not now", and brings back what is needed', () => {
    const moves = scopeMoves(THIRTY, cut, false);
    expect(moves.filter((m) => m.to !== 'not_now')).toEqual([{ key: 'R25', from: 'not_now', to: 'should' }]);
    expect(moves.filter((m) => m.to === 'not_now').map((m) => m.key).sort()).toEqual(['R11', 'R13', 'R15', 'R17', 'R18', 'R19', 'R21', 'R22', 'R23', 'R24'].sort());
    expect(scopeMoves(THIRTY, cut, true).map((m) => m.key)).not.toContain('R15');
    // taken once, the proposal has nothing left to say
    const taken = new Map(moves.map((m) => [m.key, m.to]));
    const after = THIRTY.map((i) => ({ ...i, importance: taken.get(i.key) ?? i.importance }));
    expect(scopeMoves(after, scopeCut(after, 40), false)).toEqual([]);
    expect(scopeCut(after, 40).used).toBe(39);
  });

  it('gives the sums of the columns and the share of "must"', () => {
    const sums = scopeSums(THIRTY);
    expect(sums.days).toEqual({ must: 24, should: 27, could: 17, not_now: 5 });
    expect(sums.planned).toBe(68);
    expect(sums.mustShare).toBeCloseTo(35.29, 2);
  });
});

describe('the cut', () => {
  it('keeps nothing less important while something more important is left out', () => {
    const cut = scopeCut([item('a', 'must', 5, 8), item('b', 'must', 4, 9), item('c', 'could', 5, 1)], 10);
    expect(cut.rows.map((r) => [r.key, r.state])).toEqual([
      ['a', 'in'],
      ['c', 'also'],
      ['b', 'out'],
    ]);
    expect(cut.left).toBe(2);
  });

  it('takes a requirement only with everything it needs, and theirs', () => {
    const chain = [item('a', 'must', 5, 1, ['b']), item('b', null, null, 4, ['c']), item('c', 'not_now', null, 5), item('d', 'must', 1, 2)];
    expect(scopeCut(chain, 10).rows.map((r) => `${r.key} ${r.state} ${r.total}`)).toEqual(['c in 5', 'b in 9', 'a in 10', 'd out 12']);
    // one day less: `a` does not fit, and neither does anything only it needs
    expect(scopeCut(chain, 9).rows.map((r) => `${r.key} ${r.state}`)).toEqual(['d also', 'c out', 'b out', 'a out']);
    expect(scopeCut(chain, 9).unsorted).toEqual(['b']);
    expect(scopeMoves(chain, scopeCut(chain, 9), true)).toEqual([{ key: 'a', from: 'must', to: 'not_now' }]);
    expect(scopeMoves(chain, scopeCut(chain, 10), false)).toEqual([
      { key: 'c', from: 'not_now', to: 'must' },
      { key: 'b', from: null, to: 'must' },
      { key: 'd', from: 'must', to: 'not_now' },
    ]);
  });

  it('takes one that two need once, for the first of them', () => {
    const cut = scopeCut([item('a', 'must', 5, 2, ['x']), item('b', 'should', 5, 2, ['x']), item('x', 'could', 1, 3)], 7);
    expect(cut.rows.map((r) => `${r.key} ${r.neededBy} ${r.total}`)).toEqual(['x a 3', 'a null 5', 'b null 7']);
  });

  it('names a needed one without effort, and brings it back', () => {
    const items = [item('a', 'must', 5, 2, ['x']), item('x', 'not_now', null, null, ['y']), item('y', null, null, 1)];
    const cut = scopeCut(items, 5);
    expect(cut.uncounted).toEqual([{ key: 'x', neededBy: 'a', state: 'in', returns: true }]);
    expect(cut.rows.map((r) => `${r.key} ${r.state} ${r.total}`)).toEqual(['y in 1', 'a in 3']);
    expect(cut.unsorted).toEqual([]);
    expect(scopeMoves(items, cut, false)).toEqual([
      { key: 'y', from: null, to: 'must' },
      { key: 'x', from: 'not_now', to: 'must' },
    ]);
    // one that is only needed by something that would still fit stays unless that is taken
    const below = [item('big', 'must', 5, 9), item('huge', 'must', 4, 9), item('a', 'should', 5, 1, ['x']), item('x', 'not_now', null, null)];
    expect(scopeCut(below, 10).uncounted).toEqual([{ key: 'x', neededBy: 'a', state: 'also', returns: true }]);
    expect(scopeMoves(below, scopeCut(below, 10), false).map((m) => m.key)).toEqual(['a', 'huge']);
    expect(scopeMoves(below, scopeCut(below, 10), true)).toEqual([
      { key: 'huge', from: 'must', to: 'not_now' },
      { key: 'x', from: 'not_now', to: 'should' },
    ]);
  });

  it('leaves one without effort where it is', () => {
    const items = [item('a', 'must', 5, null), item('b', 'must', 4, 9)];
    expect(scopeMoves(items, scopeCut(items, 3), false)).toEqual([{ key: 'b', from: 'must', to: 'not_now' }]);
  });

  it('counts hundredths of a day without rounding errors, and fits exactly', () => {
    const tenth = Array.from({ length: 30 }, (_, i) => item(`t${i}`, 'must', 3, 0.1));
    const cut = scopeCut(tenth, 3);
    expect(cut.rows.every((r) => r.state === 'in')).toBe(true);
    expect({ used: cut.used, left: cut.left }).toEqual({ used: 3, left: 0 });
    expect(scopeSums(tenth).planned).toBe(3);
  });

  it('orders equal value for a day by value, then by effort, then by the text', () => {
    const cut = scopeCut([item('small', 'must', 1, 1), item('none', 'must', null, 1), item('big', 'must', 5, 5), item('big2', 'must', 5, 5), item('later', 'must', null, 0.5)], null);
    expect(cut.rows.map((r) => r.key)).toEqual(['big', 'big2', 'small', 'later', 'none']);
  });

  it('has no line without a capacity, and nothing above it with none', () => {
    const items = [item('a', 'must', 5, 2), item('b', 'could', 1, 100)];
    expect(scopeCut(items, null)).toMatchObject({ used: 102, left: null });
    expect(scopeCut(items, null).rows.every((r) => r.state === 'in')).toBe(true);
    expect(scopeCut(items, 0)).toMatchObject({ used: 0, left: 0 });
    expect(scopeCut([], 10)).toEqual({ rows: [], used: 0, left: 10, withoutEffort: [], unsorted: [], uncounted: [], atRisk: [] });
  });

  it('ends on a loop and leaves out what it does not know', () => {
    const cut = scopeCut([item('a', 'must', 5, 1, ['b', 'gone']), item('b', 'must', 4, 1, ['a'])], 10);
    expect(cut.rows.map((r) => r.key)).toEqual(['b', 'a']);
    expect(cut.used).toBe(2);
  });
});

describe('effort and needs', () => {
  it('reads days before a size, and nothing as nothing', () => {
    expect(effortDays({ size: 'M', days: null }, DEFAULT_SCOPE_SETTINGS)).toBe(3);
    expect(effortDays({ size: 'M', days: 4.5 }, DEFAULT_SCOPE_SETTINGS)).toBe(4.5);
    expect(effortDays({ size: null, days: null }, DEFAULT_SCOPE_SETTINGS)).toBeNull();
    expect(effortDays({ size: 'L', days: null }, { days: { S: 1, M: 2, L: 10 } })).toBe(10);
  });

  it('has no share of "must" while nothing has an effort', () => {
    expect(scopeSums([{ importance: 'must', days: null }])).toEqual({ days: { must: 0, should: 0, could: 0, not_now: 0 }, planned: 0, mustShare: null });
    expect(scopeSums([{ importance: 'must', days: 3 }, { importance: 'not_now', days: 9 }]).mustShare).toBe(100);
  });

  it('finds the loop a new need would close', () => {
    const needs = new Map([
      ['a', ['b']],
      ['b', ['c', 'd']],
    ]);
    expect(needsLoop(needs, 'c', 'a')).toEqual(['a', 'b', 'c']);
    expect(needsLoop(needs, 'a', 'c')).toBeNull();
    expect(needsLoop(needs, 'a', 'a')).toEqual(['a']);
  });
});

describe('what is "not now" for tasks and work items', () => {
  it('requirementIdOf: the requirement of a criterion, in both styles of IDs', () => {
    expect(['3.2', '3', ' 12.10 ', 'AC-CHK-003.1', 'REQ-CHK-003', 'req-chk-003', 'E1', 'billing:2.3', '1.2.3'].map(requirementIdOf)).toEqual(['3', '3', '12', 'REQ-CHK-003', 'REQ-CHK-003', 'REQ-CHK-003', 'E1', 'billing:2.3', '1.2.3']);
  });

  it('isNotNow: only when everything named is left out, in this spec', () => {
    const left = new Set(['3', 'REQ-CHK-004']);
    expect(isNotNow(left, ['3.1', '3.2'], 'cart')).toBe(true);
    expect(isNotNow(left, ['cart:3.1', 'AC-CHK-004.2'], 'cart')).toBe(true);
    // one of them is still wanted
    expect(isNotNow(left, ['3.1', '2.1'], 'cart')).toBe(false);
    // the 3.1 of another spec is another requirement
    expect(isNotNow(left, ['billing:3.1'], 'cart')).toBe(false);
    expect(isNotNow(left, ['30.1', '13'], 'cart')).toBe(false);
    expect(isNotNow(left, [], 'cart')).toBe(false);
    expect(isNotNow(new Set(), ['3.1'], 'cart')).toBe(false);
  });

  const task = (id: string, parentId: string | null, requirements: string[] = [], hasItem = false): ScopedTask => ({ id, parentId, requirements, hasItem });
  const left = (tasks: ScopedTask[], ids = ['3']) => [...tasksLeftOut(tasks, new Set(ids), 'cart')].sort();

  it('tasksLeftOut: the lines that are only for what is left out', () => {
    expect(left([task('1', null, ['1.1']), task('2', null, ['3.1', '3.2']), task('3', null, ['3.1', '2.1']), task('4', null)])).toEqual(['2']);
    // an item that is there already stays with its line
    expect(left([task('2', null, ['3.1'], true)])).toEqual([]);
    expect(left([task('2', null, ['3.1'])], [])).toEqual([]);
  });

  it('tasksLeftOut: a heading task goes when everything under it goes, and stays for one that is made', () => {
    expect(left([task('1', null), task('1.1', '1', ['3.1']), task('1.2', '1', ['3.2'])])).toEqual(['1', '1.1', '1.2']);
    expect(left([task('1', null), task('1.1', '1', ['3.1']), task('1.2', '1', ['2.2'])])).toEqual(['1.1']);
    expect(left([task('1', null), task('1.1', '1', ['3.1']), task('1.2', '1')])).toEqual(['1.1']);
    // the parent is for what is left out, and one under it is not: it stays, as the other's parent
    expect(left([task('1', null, ['3.1']), task('1.1', '1', ['2.1']), task('1.2', '1', ['3.2'])])).toEqual(['1.2']);
    // three levels
    expect(left([task('1', null), task('1.1', '1'), task('1.1.1', '1.1', ['3.1']), task('2', null, ['1.1'])])).toEqual(['1', '1.1', '1.1.1']);
    expect(left([task('1', null), task('1.1', '1', ['3.1'], true)])).toEqual([]);
  });
});

describe('the requirements that are "not now"', () => {
  const row = (anchor: string, importance: 'must' | 'not_now' | null) => ({ anchor, importance });
  it('are named as the document writes them', () => {
    expect([...notNowIds([row('1', 'must'), row('2', 'not_now'), row('REQ-PAY-003', 'not_now'), row('4', null)])]).toEqual(['2', 'REQ-PAY-003']);
    expect(notNowIds([]).size).toBe(0);
  });
  it('one that stands twice counts only when both are', () => {
    expect([...notNowIds([row('2', 'not_now'), row('2~2', 'must')])]).toEqual([]);
    expect([...notNowIds([row('2', null), row('2~2', 'not_now')])]).toEqual([]);
    expect([...notNowIds([row('2~1', 'not_now'), row('2~2', 'not_now')])]).toEqual(['2']);
  });
});

describe('the checks and what is "not now"', () => {
  const requirements = ['# Requirements Document', '', '## Requirements', '', '### Requirement 1: Pay', '', '#### Acceptance Criteria', '', '1. WHEN a customer pays THEN THE system SHALL send a receipt', '', '### Requirement 2: Points', '', '#### Acceptance Criteria', '', '1. WHEN a customer pays THEN THE system SHALL add points', '2. WHEN points end THEN THE system SHALL say so', ''].join('\n');
  const tasks = ['# Implementation Plan', '', '- [ ] 1. Receipts', '  - _Requirements: 1.1_', ''].join('\n');
  const files = [{ kind: 'requirements' as const, markdown: requirements }, { kind: 'tasks' as const, markdown: tasks }];

  it('SPEC104 says nothing of a requirement that is left out, and it is not counted', () => {
    const all = runSpecChecks(files, { name: 'cart' });
    expect(all.findings.filter((f) => f.code === 'SPEC104')).toHaveLength(2);
    expect(all.traceability!.criteria.map((c) => c.notNow)).toEqual([undefined, undefined, undefined]);
    const cut = runSpecChecks(files, { name: 'cart', notNow: ['2'] });
    expect(cut.findings.filter((f) => f.code === 'SPEC104')).toEqual([]);
    expect(cut.diagnostics.filter((d) => d.code === 'SPEC104')).toEqual([]);
    expect(cut.traceability!.criteria.map((c) => c.notNow)).toEqual([undefined, true, true]);
    expect(cut.traceability!.covered).toBe(1);
    // everything else is said as before
    expect(cut.findings).toEqual(all.findings.filter((f) => f.code !== 'SPEC104'));
    // a requirement that nothing covers and is wanted is still reported
    expect(runSpecChecks(files, { name: 'cart', notNow: ['1'] }).findings.filter((f) => f.code === 'SPEC104')).toHaveLength(2);
  });
});
