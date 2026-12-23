/** RPL-3: how features and records stand in each transition step, and the mistakes that are found in a plan. */
import { describe, expect, test } from 'bun:test';
import {
  currentStep,
  daysBetween,
  featureThrough,
  moveDate,
  recordThrough,
  transitionFindings,
  type TransitionFeatureRule,
  type TransitionRecordRule,
  type TransitionStepLike,
} from '../transition.ts';

const uses = (list: Record<string, TransitionFeatureRule['use'] | TransitionFeatureRule>) =>
  new Map(Object.entries(list).map(([id, u]) => [id, typeof u === 'string' ? { use: u, groups: u === 'both' ? 'France' : null } : u] as const));
const rule = (owner: TransitionRecordRule['owner'], share: TransitionRecordRule['share'] = 'none', more: Partial<TransitionRecordRule> = {}): TransitionRecordRule => ({ owner, share, delay: null, conflict: null, ...more });
const step = (id: string, more: Partial<TransitionStepLike> = {}): TransitionStepLike => ({ id, plannedOn: null, doneOn: null, wayBack: 'Switch the link back.', features: new Map(), records: new Map(), ...more });
const SAID = { delay: 'within 5 minutes', conflict: 'the old system wins' };
const kinds = (list: ReturnType<typeof transitionFindings>) => list.map((f) => `${f.step}: ${f.kind}`);

describe('how things stand', () => {
  test('before anything is said the old system has everything; a step that says nothing is as the one before it', () => {
    const steps = [step('1'), step('2', { features: uses({ cart: 'both' }) }), step('3'), step('4', { features: uses({ cart: 'new', fax: 'off' }) })];
    expect(featureThrough(steps, 'cart').map((s) => [s.use, s.groups, s.own])).toEqual([['old', null, false], ['both', 'France', true], ['both', 'France', false], ['new', null, true]]);
    expect(featureThrough(steps, 'fax').map((s) => s.use)).toEqual(['old', 'old', 'old', 'off']);
    expect(recordThrough([step('1'), step('2', { records: new Map([['address', rule('new', 'copies', SAID)]]) }), step('3')], 'address')).toEqual([
      { owner: 'old', share: 'none', delay: null, conflict: null, own: false },
      { owner: 'new', share: 'copies', ...SAID, own: true },
      { owner: 'new', share: 'copies', ...SAID, own: false },
    ]);
    expect(featureThrough([], 'cart')).toEqual([]);
  });

  test('today is the last step with a real date, also when one before it has none', () => {
    expect(currentStep([step('1'), step('2')])).toBeNull();
    expect(currentStep([step('1', { doneOn: '2027-01-04' }), step('2')])?.id).toBe('1');
    expect(currentStep([step('1'), step('2', { doneOn: '2027-02-01' }), step('3')])?.id).toBe('2');
  });

  test('dates move by whole days, over the end of a month, a leap day and a change of the clock', () => {
    expect(moveDate('2027-01-31', 1)).toBe('2027-02-01');
    expect(moveDate('2028-02-28', 1)).toBe('2028-02-29');
    expect(moveDate('2027-03-27', 2)).toBe('2027-03-29');
    expect(moveDate('2027-01-01', -1)).toBe('2026-12-31');
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2);
    expect(daysBetween('2027-01-10', '2027-01-03')).toBe(-7);
  });
});

describe('what does not fit together', () => {
  const FEATURES = new Set(['cart', 'account', 'fax']);
  const ADDRESS = { id: 'address', features: ['account'] };

  test('the three mistakes: a record with two owners, a feature in the new system while the old one owns its records and gets no copy back, a step without a way back', () => {
    const steps = [
      step('1', { features: uses({ account: 'new' }) }),
      step('2', { records: new Map([['address', rule('both')]]) }),
      step('3', { records: new Map([['address', rule('new')]]), wayBack: null }),
    ];
    expect(transitionFindings(steps, [ADDRESS], FEATURES)).toEqual([
      { kind: 'no_copy_back', step: '1', record: 'address', feature: 'account', system: 'new' },
      { kind: 'two_owners', step: '2', record: 'address' },
      { kind: 'no_way_back', step: '3' },
    ]);
  });

  test('a copy back is enough, reading and copies to the new system are not; the same the other way round and for a feature in both', () => {
    const at = (use: TransitionFeatureRule['use'], owner: 'old' | 'new', share: TransitionRecordRule['share']) =>
      transitionFindings([step('1', { features: uses({ account: use }), records: new Map([['address', rule(owner, share, SAID)]]) })], [ADDRESS], FEATURES).map((f) => (f.kind === 'no_copy_back' ? `${f.kind} ${f.system}` : f.kind));
    for (const share of ['none', 'reads', 'copies'] as const) {
      expect(at('new', 'old', share)).toEqual(['no_copy_back new']);
      expect(at('both', 'old', share)).toEqual(['no_copy_back new']);
      expect(at('old', 'new', share)).toEqual(['no_copy_back old']);
      expect(at('both', 'new', share)).toEqual(['no_copy_back old']);
    }
    for (const share of ['copies_back', 'both_ways'] as const) for (const use of ['old', 'new', 'both'] as const) expect(at(use, 'old', share)).toEqual([]);
    expect(at('new', 'new', 'none')).toEqual([]);
    expect(at('off', 'old', 'none')).toEqual([]);
  });

  test('a finding is told where it begins, once, and again when it comes back', () => {
    const steps = [
      step('1', { records: new Map([['address', rule('both')]]) }),
      step('2'),
      step('3', { records: new Map([['address', rule('new')]]) }),
      step('4', { records: new Map([['address', rule('both')]]) }),
    ];
    expect(kinds(transitionFindings(steps, [{ id: 'address', features: [] }], FEATURES))).toEqual(['1: two_owners', '4: two_owners']);
  });

  test('copies say how late they may be, and what holds after a conflict when something is copied back', () => {
    const at = (r: TransitionRecordRule) => transitionFindings([step('1', { records: new Map([['address', r]]) })], [{ id: 'address', features: [] }], FEATURES);
    expect(at(rule('old', 'copies'))).toEqual([{ kind: 'copy_unclear', step: '1', record: 'address', missing: ['delay'] }]);
    expect(at(rule('old', 'both_ways', { delay: '  ' }))).toEqual([{ kind: 'copy_unclear', step: '1', record: 'address', missing: ['delay', 'conflict'] }]);
    expect(at(rule('old', 'copies_back', { delay: 'at once' }))).toEqual([{ kind: 'copy_unclear', step: '1', record: 'address', missing: ['conflict'] }]);
    expect(at(rule('old', 'both_ways', SAID))).toEqual([]);
    expect(at(rule('old', 'reads'))).toEqual([]);
  });

  test('a step planned before the one in front of it; one without a date is passed over', () => {
    const steps = [step('1', { plannedOn: '2027-03-01' }), step('2'), step('3', { plannedOn: '2027-02-01' }), step('4', { plannedOn: '2027-03-01' })];
    expect(transitionFindings(steps, [], FEATURES)).toEqual([{ kind: 'out_of_order', step: '3', before: '1' }]);
  });

  test('a record that names a feature which is no longer in the plan has nothing to say about it', () => {
    expect(transitionFindings([step('1', { features: uses({ gone: 'new' }) })], [{ id: 'address', features: ['gone'] }], FEATURES)).toEqual([]);
  });
});
