/** RPL-1: how a plan's items follow both sides, and when a decision needs another look (`reconcile.ts`). */
import { describe, expect, test } from 'bun:test'
import type { ParityDecision } from '@nexgile/platform-client'
import { reconcile, type ItemRow, type Judged, type ReconcileInput, type SideFeature, type SideNow, type TargetRow } from '../reconcile.ts'

const at = new Date('2026-12-01T10:00:00Z')
const later = new Date('2026-12-05T10:00:00Z')

const feature = (id: string, title: string, rules: Record<string, string> = {}, depth = 1): SideFeature => {
  const list = Object.entries(rules).map(([rule, text]) => ({ id: rule, ref: null, text, digest: text.toLowerCase() }))
  return { id, title, depth, digest: list.map((r) => r.digest).sort().join('|') || `text of ${title}`, rules: list }
}
const side = (...features: SideFeature[]): SideNow => ({ features, elsewhere: new Set() })

/** A plan in memory: what the rows are after each comparison. */
class Plan {
  items = new Map<string, ItemRow>()
  targets = new Map<string, TargetRow>()
  history: Array<{ itemId: string; kind: string; why: string[] }> = []
  n = 0
  sync(old: SideNow | null, now: SideNow | null, o: Partial<ReconcileInput> = {}) {
    const out = reconcile({ items: [...this.items.values()], targets: [...this.targets.values()], old, new: now, later: this.n > 0, at, newId: () => `n${++this.n}`, ...o })
    for (const id of out.deleteTargets) this.targets.delete(id)
    for (const id of out.deleteItems) {
      this.items.delete(id)
      for (const t of [...this.targets.values()]) if (t.itemId === id) this.targets.delete(t.id)
    }
    for (const i of [...out.insertItems, ...out.updateItems]) this.items.set(i.id, structuredClone(i))
    for (const t of [...out.insertTargets, ...out.updateTargets]) this.targets.set(t.id, structuredClone(t))
    for (const e of out.events) this.history.push(e)
    return out
  }
  old(id: string): ItemRow {
    const found = [...this.items.values()].find((i) => i.oldName !== null && (i.oldRuleId === id || (i.level === 'feature' && i.oldFeatureId === id)))
    if (!found) throw new Error(`no item for ${id}`)
    return found
  }
  added(id: string): ItemRow | undefined {
    return [...this.items.values()].find((i) => i.state === 'added' && this.of(i).some((t) => t.ruleId === id || (t.ruleId === null && t.featureId === id)))
  }
  of(i: ItemRow): TargetRow[] {
    return [...this.targets.values()].filter((t) => t.itemId === i.id)
  }
  pair(oldId: string, ...ids: string[]) {
    const item = this.old(oldId)
    for (const t of this.of(item)) this.targets.delete(t.id)
    for (const id of ids) this.targets.set(`t-${id}-${++this.n}`, { id: `t-${id}-${this.n}`, itemId: item.id, featureId: item.level === 'feature' ? id : null, ruleId: item.level === 'rule' ? id : null, name: '', ref: null, text: null, digest: null, gone: null, goneAt: null })
  }
  decide(oldId: string, decision: ParityDecision, agreed = decision === 'dropped') {
    const i = this.old(oldId)
    const judged: Judged = { old: { digest: i.oldDigest, gone: i.oldGone !== null, ref: i.oldRef, text: i.oldText }, new: this.of(i).map((t) => ({ id: t.id, digest: t.digest, gone: t.gone !== null, name: t.name, ref: t.ref, text: t.text })) }
    Object.assign(i, { decision, agreed, judged, state: 'open', lookAgain: [], lookAgainAt: null })
  }
  states() {
    return Object.fromEntries([...this.items.values()].filter((i) => i.oldName !== null).map((i) => [i.oldRuleId ?? i.oldFeatureId, i.state]))
  }
}

const OLD = side(feature('o1', 'Orders', { r1: 'At most 5 items', r2: 'A discount of 10 %' }), feature('o2', 'Returns', { r3: 'Within 14 days' }, 2))
const NEW = side(feature('n1', 'Order', { q1: 'At most 7 items', q2: 'A discount of 10 %', q3: 'A note for the driver' }), feature('n2', 'Gift cards', { q4: 'Valid for 3 years' }))

describe('the first comparison', () => {
  test('one item for each feature and rule of the old side, in tree order, and what is on the new side only', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    expect(plan.states()).toEqual({ o1: 'open', o2: 'open', r1: 'open', r2: 'open', r3: 'open' })
    expect([plan.old('o1').position, plan.old('o2').position, plan.old('o2').depth]).toEqual([0, 1, 2])
    expect(plan.old('r3').parentId).toBe(plan.old('o2').id)
    for (const id of ['n1', 'n2', 'q1', 'q2', 'q3', 'q4']) expect(plan.added(id)?.state).toBe('added')
    expect(plan.added('q4')?.parentId).toBe(plan.added('n2')!.id)
    expect([...plan.items.values()].some((i) => i.late)).toBe(false)
  })

  test('comparing again changes nothing', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    expect(plan.sync(OLD, NEW)).toEqual({ insertItems: [], updateItems: [], deleteItems: [], insertTargets: [], updateTargets: [], deleteTargets: [], events: [] })
  })

  test('two empty sides, and more than the most items: the rest is left out', () => {
    expect(new Plan().sync(side(), side()).insertItems).toEqual([])
    const plan = new Plan()
    plan.sync(OLD, NEW, { max: 4 })
    expect(plan.items.size).toBe(4)
    // the first ones in the order of the tree
    expect(plan.states()).toEqual({ o1: 'open', r1: 'open', r2: 'open', o2: 'open' })
  })
})

describe('pairs', () => {
  test('what is paired is not added; the other rules of the new feature are listed below the old one', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.pair('o1', 'n1')
    plan.pair('r1', 'q1')
    plan.sync(OLD, NEW)
    expect(plan.added('n1')).toBeUndefined()
    expect(plan.added('q1')).toBeUndefined()
    expect(plan.added('q3')?.parentId).toBe(plan.old('o1').id)
    expect(plan.of(plan.old('r1'))[0]).toMatchObject({ name: 'Order', text: 'At most 7 items', featureId: 'n1' })
  })

  test('one to many and many to one; apart again, the new one is added again', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.pair('o1', 'n1', 'n2')
    plan.pair('o2', 'n1')
    plan.sync(OLD, NEW)
    expect([...plan.items.values()].filter((i) => i.state === 'added' && i.level === 'feature')).toEqual([])
    // a new feature that stands for two old ones: its rules are below the first
    expect(plan.added('q3')?.parentId).toBe(plan.old('o1').id)
    plan.pair('o1')
    plan.sync(OLD, NEW)
    expect(plan.added('n2')).toBeDefined()
    expect(plan.added('q3')?.parentId).toBe(plan.old('o2').id)
  })
})

describe('the old side goes on changing', () => {
  const decided = () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.pair('o1', 'n1')
    plan.pair('r1', 'q1')
    plan.pair('r2', 'q2')
    plan.sync(OLD, NEW)
    plan.decide('r1', 'changed')
    plan.decide('r2', 'kept')
    plan.decide('o1', 'changed')
    plan.sync(OLD, NEW)
    expect(plan.states()).toEqual({ o1: 'changed', o2: 'open', r1: 'changed', r2: 'kept', r3: 'open' })
    return plan
  }

  test('a new feature and a new rule appear as open and late; a folder that was chosen anew brings none that is late', () => {
    const plan = decided()
    const more = side(feature('o1', 'Orders', { r1: 'At most 5 items', r2: 'A discount of 10 %', r9: 'No orders on Sundays' }), OLD.features[1]!, feature('o3', 'Invoices'))
    plan.sync(more, NEW, { at: later })
    expect([plan.old('o3').state, plan.old('o3').late, plan.old('r9').state, plan.old('r9').late, plan.old('o1').late]).toEqual(['open', true, 'open', true, false])
    const other = decided()
    other.sync(more, NEW, { at: later, later: false })
    expect(other.old('o3').late).toBe(false)
  })

  test('other words after the decision: look again, with the old decision beside it; the same words again: it holds again', () => {
    const plan = decided()
    const version = plan.old('r2').version
    plan.sync(side(feature('o1', 'Orders', { r1: 'At most 5 items', r2: 'A discount of 12 %' }), OLD.features[1]!), NEW, { at: later })
    expect(plan.old('r2')).toMatchObject({ state: 'open', decision: 'kept', lookAgain: ['old_wording'], lookAgainAt: later, oldText: 'A discount of 12 %', judged: { old: { text: 'A discount of 10 %' } } })
    expect(plan.old('r2').version).toBeGreaterThan(version)
    // the feature says something else too, and the rule beside it does not
    expect([plan.old('o1').state, plan.old('o1').lookAgain, plan.old('r1').state]).toEqual(['open', ['old_wording'], 'changed'])
    plan.sync(OLD, NEW)
    expect([plan.old('r2').state, plan.old('r2').lookAgain, plan.old('r2').lookAgainAt]).toEqual(['kept', [], null])
    expect(plan.history.filter((e) => e.itemId === plan.old('r2').id).map((e) => e.kind)).toEqual(['look_again', 'holds_again'])
  })

  test('other words on the new side, and another pair', () => {
    const plan = decided()
    plan.sync(OLD, side(feature('n1', 'Order', { q1: 'At most 9 items', q2: 'A discount of 10 %' }), NEW.features[1]!))
    expect([plan.old('r1').state, plan.old('r1').lookAgain]).toEqual(['open', ['new_wording']])
    plan.sync(OLD, NEW)
    plan.pair('r2', 'q3')
    plan.sync(OLD, NEW)
    expect([plan.old('r2').state, plan.old('r2').lookAgain]).toEqual(['open', ['pairs']])
  })

  test('another title or another place is not another wording', () => {
    const plan = decided()
    plan.sync(side(feature('o2', 'Returns', { r3: 'Within 14 days' }), feature('o1', 'Orders and baskets', { r2: 'A discount of 10 %', r1: 'At most 5 items' }, 2)), NEW)
    expect(plan.old('o1')).toMatchObject({ state: 'changed', oldName: 'Orders and baskets', position: 1, depth: 2 })
    expect([plan.old('r1').state, plan.old('r1').position]).toEqual(['changed', 1])
  })
})

describe('what leaves a side stays with its last name', () => {
  test('a deleted feature, also one nobody decided on, and its rules; it comes back when it is restored', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.sync(side(OLD.features[0]!), side(NEW.features[0]!), { at: later })
    expect(plan.old('o2')).toMatchObject({ oldName: 'Returns', oldGone: 'deleted', oldGoneAt: later, state: 'open' })
    expect(plan.old('r3').oldGone).toBe('deleted')
    // the same for one that is on the new side only
    const added = plan.added('n2')!
    expect(plan.of(added)[0]).toMatchObject({ name: 'Gift cards', gone: 'deleted' })
    plan.sync(OLD, NEW)
    expect([plan.old('o2').oldGone, plan.old('o2').oldGoneAt, plan.old('r3').oldGone, plan.of(plan.added('n2')!)[0]!.gone]).toEqual([null, null, null, null])
  })

  test('a purged document: the row has no id any more, and keeps its name', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.old('o2').oldFeatureId = null
    const gone = [...plan.items.values()].find((i) => i.oldName === 'Returns' && i.level === 'feature')!
    plan.sync(side(OLD.features[0]!), NEW)
    expect(plan.items.get(gone.id)).toMatchObject({ oldName: 'Returns', oldGone: 'deleted' })
  })

  test('moved out of the folder: it goes when nobody did anything with it, and stays when somebody did', () => {
    const away = { features: [OLD.features[0]!], elsewhere: new Set(['o2']) }
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.sync(away, NEW)
    expect(() => plan.old('o2')).toThrow('no item')
    expect(() => plan.old('r3')).toThrow('no item')
    const other = new Plan()
    other.sync(OLD, NEW)
    other.old('r3').touched = true
    other.sync(away, NEW)
    expect([other.old('o2').oldGone, other.old('r3').oldGone]).toEqual(['moved', 'moved'])
  })

  test('a line that left its document: an untouched rule goes, a decided one stays and needs another look', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.pair('r1', 'q1')
    plan.sync(OLD, NEW)
    plan.decide('r1', 'kept')
    plan.sync(OLD, NEW)
    plan.sync(side(feature('o1', 'Orders'), OLD.features[1]!), NEW)
    expect(() => plan.old('r2')).toThrow('no item')
    expect(plan.old('r1')).toMatchObject({ oldText: 'At most 5 items', oldGone: 'left', state: 'open', decision: 'kept', lookAgain: ['old_gone'] })
  })

  test('the new one is gone: a kept feature needs another look; the old project is gone: everything stays as it was', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.pair('o1', 'n1')
    plan.sync(OLD, NEW)
    plan.decide('o1', 'kept')
    plan.sync(OLD, NEW)
    expect(plan.old('o1').state).toBe('kept')
    expect(plan.sync(null, NEW).updateItems).toEqual([])
    plan.sync(null, side(NEW.features[1]!))
    expect(plan.old('o1')).toMatchObject({ state: 'open', lookAgain: ['new_gone'], oldGone: null })
  })
})

describe('drops', () => {
  test('a drop waits for the second person; agreed, the feature takes its undecided rules with it', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.pair('r1', 'q1')
    plan.sync(OLD, NEW)
    plan.decide('r1', 'changed')
    plan.decide('o1', 'dropped', false)
    plan.sync(OLD, NEW)
    expect(plan.states()).toEqual({ o1: 'open', o2: 'open', r1: 'changed', r2: 'open', r3: 'open' })
    plan.old('o1').agreed = true
    plan.sync(OLD, NEW)
    // the rule that somebody decided on lives on elsewhere
    expect(plan.states()).toEqual({ o1: 'dropped', o2: 'open', r1: 'changed', r2: 'dropped', r3: 'open' })
    expect(plan.old('r2').decision).toBeNull()
    Object.assign(plan.old('o1'), { decision: null, agreed: false, judged: null })
    plan.sync(OLD, NEW)
    expect(plan.old('r2').state).toBe('open')
  })

  test('what is dropped may leave the old side; other words there need another look', () => {
    const plan = new Plan()
    plan.sync(OLD, NEW)
    plan.decide('r3', 'dropped')
    plan.sync(OLD, NEW)
    plan.sync(side(OLD.features[0]!, feature('o2', 'Returns')), NEW)
    expect([plan.old('r3').state, plan.old('r3').oldGone]).toEqual(['dropped', 'left'])
    plan.sync(side(OLD.features[0]!, feature('o2', 'Returns', { r3: 'Within 30 days' })), NEW)
    expect([plan.old('r3').state, plan.old('r3').lookAgain]).toEqual(['open', ['old_wording']])
  })
})

test('a kept feature needs another look once one of its rules is changed or dropped', () => {
  const plan = new Plan()
  plan.sync(OLD, NEW)
  plan.pair('o1', 'n1')
  plan.pair('r1', 'q1')
  plan.sync(OLD, NEW)
  plan.decide('o1', 'kept')
  plan.sync(OLD, NEW)
  expect(plan.old('o1').state).toBe('kept')
  plan.decide('r1', 'changed')
  plan.sync(OLD, NEW)
  expect(plan.old('o1')).toMatchObject({ state: 'open', decision: 'kept', lookAgain: ['rules'] })
})
