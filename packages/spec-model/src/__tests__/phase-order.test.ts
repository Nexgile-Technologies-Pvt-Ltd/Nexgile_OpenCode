/**
 * WI-2: the phase order of planning (phase-order.ts). An item is never in an earlier phase than an item it waits for.
 */
import { describe, expect, test } from 'bun:test';
import { phaseOrderProblems, phaseOrderProblemText, phaseRanks, type PhaseOrderItem, type PhaseOrderPhase } from '../phase-order.ts';

const PHASES: PhaseOrderPhase[] = [
  { id: 'p-launch', name: 'Launch', position: 3 },
  { id: 'p-found', name: 'Foundations', position: 1 },
  { id: 'p-core', name: 'Core', position: 2 },
];

const item = (key: string, phaseId: string | null, waitsFor: string[] = [], canceled = false): PhaseOrderItem => ({
  id: key.toLowerCase(),
  key,
  phaseId,
  waitsFor: waitsFor.map((k) => k.toLowerCase()),
  ...(canceled ? { canceled } : {}),
});

describe('phaseRanks', () => {
  test('orders by position, whatever the order given', () => {
    expect([...phaseRanks(PHASES).entries()]).toEqual([
      ['p-found', 0],
      ['p-core', 1],
      ['p-launch', 2],
    ]);
  });

  test('breaks a tie of positions by id', () => {
    const ranks = phaseRanks([
      { id: 'b', name: 'B', position: 1 },
      { id: 'a', name: 'A', position: 1 },
    ]);
    expect(ranks.get('a')).toBe(0);
    expect(ranks.get('b')).toBe(1);
  });

  test('no phases: an empty map', () => {
    expect(phaseRanks([]).size).toBe(0);
  });
});

describe('phaseOrderProblems', () => {
  test('a plan in order has no problems (the same phase or a later one)', () => {
    const items = [item('A-1', 'p-found'), item('A-2', 'p-found', ['A-1']), item('A-3', 'p-launch', ['A-1', 'A-2'])];
    expect(phaseOrderProblems(items, PHASES)).toEqual([]);
  });

  test('an item in an earlier phase than an item it waits for is a problem, named in words', () => {
    const items = [item('A-1', 'p-launch'), item('A-2', 'p-found', ['A-1'])];
    const problems = phaseOrderProblems(items, PHASES);
    expect(problems).toEqual([{ item: 'A-2', phase: 'Foundations', waitsFor: 'A-1', waitsForPhase: 'Launch' }]);
    expect(phaseOrderProblemText(problems[0]!)).toBe('A-2 (Foundations) waits for A-1 (Launch)');
  });

  test('items without a phase, unknown phases and missing dependencies are not ordered', () => {
    const items = [item('A-1', null), item('A-2', 'p-found', ['A-1', 'A-9']), item('A-3', 'p-gone', ['A-2']), item('A-4', 'p-found', ['A-3'])];
    expect(phaseOrderProblems(items, PHASES)).toEqual([]);
  });

  test('a canceled item takes no part, as the item that waits or the item waited for', () => {
    const items = [item('A-1', 'p-launch', [], true), item('A-2', 'p-found', ['A-1']), item('A-3', 'p-core', [], false), item('A-4', 'p-found', ['A-3'], true)];
    expect(phaseOrderProblems(items, PHASES)).toEqual([]);
  });

  test('changes are applied before the check: a new phase, out of a phase, a cancel', () => {
    const items = [item('A-1', 'p-found'), item('A-2', 'p-found', ['A-1']), item('A-3', 'p-launch'), item('A-4', 'p-found', ['A-3'])];
    expect(phaseOrderProblems(items, PHASES)).toEqual([{ item: 'A-4', phase: 'Foundations', waitsFor: 'A-3', waitsForPhase: 'Launch' }]);
    // moving A-1 later breaks A-2; taking A-3 out of its phase or canceling it mends A-4
    expect(phaseOrderProblems(items, PHASES, [{ itemId: 'a-1', phaseId: 'p-core' }, { itemId: 'a-3', phaseId: null }])).toEqual([
      { item: 'A-2', phase: 'Foundations', waitsFor: 'A-1', waitsForPhase: 'Core' },
    ]);
    expect(phaseOrderProblems(items, PHASES, [{ itemId: 'a-3', cancel: true }])).toEqual([]);
    // a change of an item that is not there is ignored
    expect(phaseOrderProblems(items, PHASES, [{ itemId: 'zz', phaseId: 'p-launch' }])).toHaveLength(1);
  });

  test('changes do not touch the items given', () => {
    const items = [item('A-1', 'p-found')];
    phaseOrderProblems(items, PHASES, [{ itemId: 'a-1', phaseId: 'p-launch' }, { itemId: 'a-1', cancel: true }]);
    expect(items[0]).toEqual(item('A-1', 'p-found'));
  });

  test('with only, just the dependencies touching those items, either side', () => {
    const items = [item('A-1', 'p-launch'), item('A-2', 'p-found', ['A-1']), item('A-3', 'p-core'), item('A-4', 'p-found', ['A-3'])];
    expect(phaseOrderProblems(items, PHASES, [], new Set(['a-2'])).map((p) => p.item)).toEqual(['A-2']);
    expect(phaseOrderProblems(items, PHASES, [], new Set(['a-3'])).map((p) => p.item)).toEqual(['A-4']);
    expect(phaseOrderProblems(items, PHASES, [], new Set())).toEqual([]);
    expect(phaseOrderProblems(items, PHASES).map((p) => p.item)).toEqual(['A-2', 'A-4']);
  });

  test('every broken dependency of an item is listed, in its waitsFor order', () => {
    const items = [item('A-1', 'p-launch'), item('A-2', 'p-core'), item('A-3', 'p-found', ['A-1', 'A-2'])];
    expect(phaseOrderProblems(items, PHASES).map(phaseOrderProblemText)).toEqual(['A-3 (Foundations) waits for A-1 (Launch)', 'A-3 (Foundations) waits for A-2 (Core)']);
  });
});
