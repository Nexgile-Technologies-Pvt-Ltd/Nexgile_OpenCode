/** RPL-1.2: what the parity page shows: the numbers, the agent's progress, both sides, the states, and who gets which button. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { ParityItem, ParityItemDetail, ParityPlan } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { askToPairShown } from '../ask-agent'
import { ItemDetailView } from '../ItemDetail'
import { ItemsTable } from '../ItemsTable'
import { NoPlans } from '../ParityPage'
import { AgentBar, Filters, PlanHead } from '../PlanView'
import { AT, compared, counts, decided, detail, EDDIE, entity, item, OLIVIA, plan, proposal, rule, ruleOf, uid } from './fixtures'

const nothing = () => {}
const head = (over: Partial<ParityPlan> = {}, enabled = true) => render(createElement(PlanHead, { orgId: uid(1), projectId: uid(2), plan: plan(over), enabled, busy: false, exporting: false, onShow: nothing, onExport: nothing, onChange: nothing, onDelete: nothing }))
const table = (items: ParityItem[], over: Partial<Parameters<typeof ItemsTable>[0]> = {}) =>
  render(createElement(ItemsTable, { level: items[0]!.level, list: { items, status: 'ready', error: null, hasMore: false, loadingMore: false }, plan: plan(), caption: 'Plan', ticked: [], busy: false, hrefOf: (i: ParityItem) => `?item=${i.id}`, onTick: nothing, onAct: nothing, onRefuseDrop: nothing, ...over }))
const open = (over: Partial<ParityItemDetail> = {}, props: Partial<Parameters<typeof ItemDetailView>[0]> = {}) =>
  render(createElement(ItemDetailView, { orgSlug: 'acme', projectKey: 'NEW', plan: plan(), item: detail(over), documents: new Map([[uid(10), 'vouchers'], [uid(20), 'gift-codes']]), busy: false, testsOn: true, backHref: '?', membersHref: '/members', previous: null, next: null, parent: null, onAct: nothing, onRefuseDrop: nothing, onPair: nothing, onProof: nothing, ...props }))
const acts = (html: string) => [...html.matchAll(/data-parity-act="(\w+)"/g)].map((m) => m[1])
const EVIL = '<img src=x onerror=alert(1)>'

describe('the head of a plan', () => {
  test('its numbers in one sentence, and who changes and deletes it', () => {
    const text = textOf(head())
    expect(text).toContain('60 features: 41 kept, 9 changed, 4 dropped, 6 open; 33 proved')
    expect(text).toContain('1 rule: 1 kept, 0 changed, 0 dropped, 0 open; 0 proved')
    expect(text).toContain('Old: Old shop')
    expect(text).toContain('New: New shop, Shop')
    expect(head()).toContain('data-parity-change')
    expect(head()).not.toContain('data-parity-delete')
    expect(head({ mayDecide: false })).not.toContain('data-parity-change')
    expect(head({ mayDelete: true })).toContain('data-parity-delete')
    for (const over of [{}, { mayDecide: false }]) expect(head(over)).toContain('data-parity-export')
  })
  test('what needs somebody is a way to its list, and is not there when it is nothing', () => {
    expect(head()).not.toContain('data-parity-note=')
    const html = head({ features: counts({ total: 3, open: 3, waiting: 1, lookAgain: 2, late: 1, gone: 1, added: 4 }) })
    expect([...html.matchAll(/data-parity-note="(\w+)"/g)].map((m) => m[1])).toEqual(['waiting', 'lookAgain', 'late', 'gone', 'added'])
    expect(textOf(html)).toContain('1 waits for a second person')
    expect(textOf(html)).toContain('2 need another look')
  })
  test('it says when it is off, too big, or a side is gone or hidden', () => {
    const notes = (html: string) => [...html.matchAll(/data-parity-note-of="(\w+)"/g)].map((m) => m[1])
    expect(notes(head())).toEqual([])
    expect(notes(head({ full: true }, false))).toEqual(['off', 'full'])
    expect(notes(head({ old: { ...plan().old, state: 'project_gone', mayRead: false } }))).toEqual(['oldHidden', 'projectGone'])
    expect(notes(head({ old: { ...plan().old, state: 'folder_gone' }, new: { ...plan().new, state: 'folder_gone' } }))).toEqual(['oldFolderGone', 'newFolderGone'])
  })
  test('names are text', () => {
    const html = head({ name: EVIL, old: { ...plan().old, projectName: EVIL } })
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain(EVIL)
  })
})

describe('the agent\'s progress', () => {
  const bar = (agent: Partial<ParityPlan['agent']>, mayAsk = true, mayDecide = true) => render(createElement(AgentBar, { plan: { agent: { ...plan().agent, ...agent }, mayDecide }, mayAsk, onAsk: nothing, onShow: nothing }))
  test('a run that was stopped goes on at the next folder', () => {
    const text = textOf(bar({}))
    expect(text).toContain('20 of 60 features looked at.')
    expect(text).toContain('18 proposed pairs wait for you')
    expect(text).toContain('2 have no partner')
    expect(text).toContain('The agent goes on with Checkout.')
    expect(text).toContain('Let the agent go on')
  })
  test('the first run, a finished one, an empty plan, and people who only read', () => {
    expect(textOf(bar({ looked: 0, left: 60, proposed: 0, noPartner: 0 }))).toContain('Ask the agent to pair')
    const done = bar({ looked: 60, left: 0, proposed: 0, noPartner: 0, next: null })
    expect(textOf(done)).toBe('All 60 features are looked at.')
    expect(bar({ looked: 0, left: 0 })).toBe('')
    expect(bar({}, false)).not.toContain('data-parity-ask')
    expect(bar({}, true, false)).not.toContain('data-parity-ask')
    expect(textOf(bar({}, true, false))).not.toContain('goes on')
    // who may not decide is not told that a pair waits for them
    expect(textOf(bar({}, true, false))).toContain('18 proposed pairs wait for an editor')
  })
  test('the button needs all four switches, the right to decide and something to look at', () => {
    const on = (off?: string) => (_: string, key: string) => key !== off
    expect(askToPairShown('o', plan(), on())).toBe(true)
    for (const key of ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills', 'specs.parity']) expect(askToPairShown('o', plan(), on(key)), key).toBe(false)
    expect(askToPairShown('o', plan({ mayDecide: false }), on())).toBe(false)
    expect(askToPairShown('o', plan({ agent: { ...plan().agent, left: 0 } }), on())).toBe(false)
  })
})

test('the filters name every choice, and the list they are for', () => {
  const html = render(createElement(Filters, { query: { level: 'rule', show: 'different' }, words: 'gift', onLevel: nothing, onShow: nothing, onWords: nothing }))
  expect(html.match(/<option/g)).toHaveLength(2 + 1 + 15)
  expect(textOf(html)).toContain('All rules')
  expect(html).toMatch(/<option value="different" selected/)
  expect(html).toContain('value="gift"')
})

describe('the list', () => {
  test('a feature with a proposal, a pair and nothing yet', () => {
    const html = table([item({ proposal: proposal() }), item({ id: uid(101), new: [entity({ featureId: uid(20), name: 'Gift codes' }), entity({ featureId: uid(21), name: 'Coupons' })], state: 'kept', decision: decided(), proved: true }), item({ id: uid(102) }), item({ id: uid(103), proposal: proposal({ with: [] }) })])
    const text = textOf(html)
    expect(text).toContain('The agent proposes Gift codes · 3 rules the same · 1 different · 1 only on the old side · 2 only on the new side')
    expect(text).toContain('Coupons')
    expect(text).toContain('Not paired yet')
    expect(text).toContain('The agent found no partner')
    expect(html).toContain('data-parity-state="kept"')
    expect(html).toContain('data-parity-proved')
    expect(text).toContain('5 rules: 5 open')
  })
  test('a rule with another limit says so, with both numbers marked', () => {
    const html = table([rule({ compared: compared(), numbers: { old: ['5'], new: ['7'] } })])
    expect(html).toContain('data-parity-result="different"')
    expect([...html.matchAll(/<mark[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['5', '7'])
    expect(textOf(html)).toMatch(/Different ?: The limit is 7 instead of 5\./)
    expect(textOf(html)).toContain('Vouchers')
    expect(textOf(table([rule()], { oneFeature: true }))).not.toContain('Vouchers')
  })
  test('someone without a role on the old side sees names and states, and no words of its rules', () => {
    const html = table([rule({ old: ruleOf(11, null, 'VOU-002'), compared: compared({ note: null }) })], { plan: { mayDecide: false } })
    expect(textOf(html)).toContain("You can't read this rule")
    expect(html).not.toContain('type="checkbox"')
    expect(html).not.toContain('data-parity-bulk')
  })
  test('what is late, gone or only new says so', () => {
    const text = textOf(table([item({ late: true, old: entity({ gone: { why: 'moved', at: AT } }) }), item({ id: uid(101), old: null, new: [entity({ name: 'Wish lists' })], state: 'added', rules: null })]))
    expect(text).toContain('Came up after the start, on')
    expect(text).toContain('moved out of the folder on')
    expect(text).toContain('On the new side only')
    expect(text).toContain('Wish lists')
  })
  test('what is ticked together shows what can be done with all of it; more than 100 are too many', () => {
    const twenty = Array.from({ length: 20 }, (_, n) => item({ id: uid(300 + n), proposal: proposal() }))
    const html = table(twenty, { ticked: twenty })
    expect(textOf(html)).toContain('20 ticked')
    expect(acts(html)).toEqual(['accept', 'acceptAndDecide', 'refuse', 'lookAgain', 'drop'])
    const added = item({ id: uid(400), waiting: true, mayAgree: true })
    expect(acts(table([added], { ticked: [added], plan: { mayDecide: false } }))).toEqual(['agree', 'refuseDrop'])
    const both = [item({ id: uid(401), state: 'dropped', decision: decided({ state: 'dropped' }) }), item({ id: uid(402) })]
    expect(textOf(table(both, { ticked: both }))).toContain('Nothing can be done with all of these together.')
    const many = Array.from({ length: 101 }, (_, n) => item({ id: uid(500 + n), proposal: proposal() }))
    const tooMany = table(many, { ticked: many })
    expect(textOf(tooMany)).toContain('At most 100 at once.')
    expect(acts(tooMany)).toEqual([])
  })
  test('each box says what it ticks, and names are text', () => {
    const html = table([item({ old: entity({ name: EVIL }) })])
    expect(html).not.toContain('<img')
    expect(html).toContain('aria-label="Tick &lt;img')
  })
})

describe('one feature or rule', () => {
  test('both sides beside each other, as links where the person may open them', () => {
    const html = open({ new: [entity({ featureId: uid(20), name: 'Gift codes' })] })
    expect(html).toContain('href="/o/acme/specs/OLD/features/vouchers"')
    expect(html).toContain('href="/o/acme/specs/NEW/features/gift-codes"')
    const hidden = open({ new: [entity({ featureId: uid(20), name: 'Gift codes' })] }, { plan: plan({ mayDecide: false, old: { ...plan().old, mayRead: false, project: { id: uid(2), key: null } } }) })
    expect(hidden).not.toContain('/specs/OLD/')
    expect(acts(hidden)).toEqual([])
    expect(hidden).not.toContain('data-parity-pair')
    expect(hidden).not.toContain('data-parity-prove')
  })
  test('a rule shows both texts, the numbers that differ, and the feature it belongs to', () => {
    const html = open(detail({ ...rule({ compared: compared(), numbers: { old: ['5'], new: ['7'] } }) }), { parent: { href: '?item=p', name: 'Vouchers' } })
    const text = textOf(html)
    expect(text).toContain('Vouchers: VOU-002')
    expect(text).toContain('The numbers differ. Old: 5. New: 7.')
    expect(text).toContain('Feature: Vouchers')
    expect(textOf(open(rule({ numbers: { old: ['5'], new: [] } }) as ParityItemDetail & object))).toContain('Old: 5. New: none.')
  })
  test('a feature whose rules are all decided says that it waits for a decision of its own', () => {
    const rules = (open: number) => ({ rules: { ...plan().rules, total: 5 + open, kept: 3, changed: 2, dropped: 0, open } })
    expect(textOf(open(rules(0)))).toContain('Every rule of this feature is decided. Now decide on the feature itself.')
    expect(textOf(open(rules(1)))).not.toContain('Now decide on the feature itself')
    expect(textOf(open({ ...rules(0), state: 'changed' }))).not.toContain('Now decide on the feature itself')
    expect(textOf(open(rules(0), { plan: plan({ mayDecide: false }) }))).not.toContain('Now decide on the feature itself')
  })
  test('the proposal with its sentence, and for whom the agent worked', () => {
    const text = textOf(open({ proposal: proposal() }))
    expect(text).toContain('The agent proposes')
    expect(text).toContain('Both take an amount off with a code.')
    expect(text).toContain('The agent worked for Eddie Editor')
    expect(textOf(open({ proposal: proposal({ state: 'rejected', note: null, by: null }) }))).toContain('and it was refused')
  })
  test('a drop waits for the person who was named, or an owner or admin', () => {
    const asked = (second: typeof OLIVIA | null) => textOf(open({ waiting: true, decision: decided({ state: 'dropped', reason: 'Nobody used it', second }) }))
    expect(asked(OLIVIA)).toContain('Waits for Olivia Owner, or an owner or admin of the project.')
    expect(asked(null)).toContain('Waits for an owner or admin of the project.')
    expect(asked(null)).toContain('Proposed: Dropped')
    // nobody there can answer: it says that, and where somebody is added, in place of a person who will not come
    const stuck = open({ waiting: true, nobodyAgrees: true, decision: decided({ state: 'dropped', reason: 'Nobody used it', second: OLIVIA }) })
    expect(textOf(stuck)).toContain('Waits for a second person, and nobody else can read both projects yet. Add somebody to the project')
    expect(textOf(stuck)).not.toContain('Waits for Olivia Owner')
    expect(stuck).toContain('href="/members"')
    expect(open({ waiting: true, nobodyAgrees: true, decision: decided({ state: 'dropped' }) }, { membersHref: null })).not.toContain('Add somebody')
    const agreed = textOf(open({ state: 'dropped', decision: decided({ state: 'dropped', reason: 'Nobody used it', by: EDDIE, agreedBy: null, agreedAt: AT }) }))
    expect(agreed).toContain('Unnamed member agreed')
  })
  test('a changed word opens a decision again, with the words of then', () => {
    const html = open(detail({ ...rule({ decision: decided({ oldText: 'At most 3 vouchers.', newTexts: [{ ref: 'GIF-002', text: 'At most 3 codes.' }] }), lookAgain: { why: ['old_wording', 'new_gone'], at: AT } }) }))
    expect(html).toContain('data-parity-why="old_wording new_gone"')
    const text = textOf(html)
    expect(text).toContain('Decided before: Kept')
    expect(text).toContain('At most 3 vouchers.')
    expect(text).toContain('GIF-002 At most 3 codes.')
  })
  test('the proof names the runs, and is not offered while tests are off', () => {
    const proof = { testCase: { id: uid(30), key: 'TC-12', title: 'Two vouchers' }, old: { executionId: uid(31), runId: uid(32), runName: 'Old system', at: AT }, new: null }
    const html = open({ new: [entity({ featureId: uid(20) })], proof })
    expect(html).toContain('/tests/cases/12"')
    expect(html).toContain(`/tests/runs/${uid(32)}`)
    expect(textOf(html)).toContain('Passed on the new system in Not yet')
    expect(open({ proof }, { testsOn: false })).not.toContain('data-parity-proof-box')
  })
  test('the history in sentences, also of people who are gone', () => {
    const event = (over: object) => ({ id: uid(700), kind: 'decided', by: OLIVIA, at: AT, state: 'changed', reason: null, why: [], second: null, names: [], fromAgent: false, oldText: null, newTexts: [], ...over }) as ParityItemDetail['history'][number]
    const text = textOf(open({ history: [event({ reason: '5 is now 7', fromAgent: true, oldText: 'At most 5.' }), event({ id: uid(701), kind: 'paired', names: ['Gift codes', 'Coupons'] }), event({ id: uid(702), kind: 'paired', by: null }), event({ id: uid(703), kind: 'look_again', by: null, why: ['old_wording'] }), event({ id: uid(704), kind: 'drop_asked', second: EDDIE })] }))
    expect(text).toContain('Olivia Owner decided: Changed (as the agent proposed)')
    expect(text).toContain('Olivia Owner paired it with Gift codes and Coupons')
    expect(text).toContain('Its pairs were taken away')
    expect(text).toContain('It needs another look: the words of the old rule changed')
    expect(text).toContain('Asked Eddie Editor to agree')
    expect(text).toContain('Old rule: At most 5.')
  })
  test('what is only on the new side has nothing to decide', () => {
    const html = open({ old: null, new: [entity({ featureId: uid(20), name: 'Wish lists' })], state: 'added', rules: null })
    expect(acts(html)).toEqual([])
    expect(html).not.toContain('data-parity-pair=')
    expect(textOf(html)).toContain('On the new side only')
  })
})

test('before the first plan: what it is for, and who can start one', () => {
  const none = (enabled: boolean, mayCreate: boolean) => render(createElement(NoPlans, { enabled, mayCreate, onStart: nothing }))
  expect(none(true, true)).toContain('data-parity-start')
  expect(none(true, false)).not.toContain('data-parity-start')
  expect(textOf(none(true, false))).toContain('People who edit this project can start one.')
  expect(none(false, true)).not.toContain('data-parity-start')
  expect(textOf(none(false, true))).toContain('switched off')
})
