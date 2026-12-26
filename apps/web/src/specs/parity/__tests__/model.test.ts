/** RPL-1.2: the parity page's address, what fits what is ticked, the marked numbers and the sentences for refusals. */
import { describe, expect, test } from 'bun:test'
import { PARITY_EVENTS, PARITY_GONE, PARITY_LOOK_AGAIN, PARITY_RESULTS, PARITY_SHOWS, PARITY_STATES, type FeatureTreeNode } from '@nexgile/platform-client'
import locale from '@nexgile/shared/i18n/locales/en.json'
import { actionsFor, decidedNothing, entityLabel, EVENT_KEYS, GONE_KEYS, LOOK_AGAIN_KEYS, markNumbers, mayTick, nodesInside, parityProblem, paritySearch, readParityQuery, RESULT_KEYS, SHOW_GROUPS, SHOW_KEYS, STATE_KEYS, suggestedReason, type ParityActions } from '../model'
import { compared, decided, entity, item, proposal, rule, ruleOf, uid } from './fixtures'

const en = locale as Record<string, string>

describe('the address', () => {
  test('is read back as it was written, and what is as usual is left out', () => {
    const query = { plan: uid(1), level: 'rule', show: 'look_again', q: 'gift & code', item: uid(9), view: 'steps' } as const
    expect(readParityQuery(paritySearch(query))).toEqual({ ...query })
    expect(paritySearch({ plan: null, level: 'feature', show: null, q: '', item: null, view: null })).toBe('')
    expect(readParityQuery('?view=runs').view).toBe('runs')
    expect(readParityQuery('')).toEqual({ plan: null, level: 'feature', show: null, q: '', item: null, view: null })
  })
  test('what is not this page\'s stays, and values nobody offers are as if they were not there', () => {
    expect(paritySearch({ show: 'open' }, '?chat=c1&show=kept&item=x')).toBe('?chat=c1&show=open')
    expect(readParityQuery('?plan=1&level=chapter&show=everything&item=../x&view=else')).toEqual({ plan: null, level: 'feature', show: null, q: '', item: null, view: null })
    expect(readParityQuery(`?plan=${uid(1).toUpperCase()}`).plan).toBe(uid(1))
    expect(readParityQuery(`?q=${'x'.repeat(500)}`).q).toHaveLength(200)
  })
})

describe('words', () => {
  test('every state, filter, result, reason and kind of event has its own', () => {
    for (const [list, keys] of [[PARITY_STATES, STATE_KEYS], [PARITY_SHOWS, SHOW_KEYS], [PARITY_RESULTS, RESULT_KEYS], [PARITY_GONE, GONE_KEYS], [PARITY_LOOK_AGAIN, LOOK_AGAIN_KEYS]] as const) {
      expect(Object.keys(keys).toSorted()).toEqual([...list].toSorted())
      for (const key of Object.values(keys)) expect(en[key], key).toBeString()
      expect(new Set(Object.values(keys)).size).toBe(list.length)
    }
    for (const kind of PARITY_EVENTS) for (const key of Object.values(EVENT_KEYS[kind])) expect(en[key], key).toBeString()
    expect(SHOW_GROUPS.flatMap((g) => g.shows).toSorted()).toEqual([...PARITY_SHOWS].toSorted())
  })

  const marked = (text: string, numbers: readonly string[]) => markNumbers(text, numbers).map((p) => (p.marked ? `[${p.text}]` : p.text)).join('')
  test('the numbers that differ are marked where they stand on their own', () => {
    expect(marked('At most 5 vouchers, 5 a day, never 55 or 1.5.', ['5'])).toBe('At most [5] vouchers, [5] a day, never 55 or 1.[5].')
    expect(marked('From 1,000 EUR, 10% off (five times).', ['10%', '1,000 EUR', 'Five'])).toBe('From [1,000 EUR], [10%] off ([five] times).')
    expect(marked('nothing here', ['7'])).toBe('nothing here')
    expect(marked('7', ['7'])).toBe('[7]')
    expect(marked('a (b) [c] $5', ['$5', ''])).toBe('a (b) [c] [$5]')
    expect(marked('', ['7'])).toBe('')
    expect(marked('\u6700\u5927 5 \u4e2a', ['5'])).toBe('\u6700\u5927 [5] \u4e2a')
  })
  test('the reason to begin with is the agent\'s sentence, else both numbers, else nothing', () => {
    expect(suggestedReason(rule({ compared: compared(), numbers: { old: ['5'], new: ['7'] } }))).toBe('The limit is 7 instead of 5.')
    expect(suggestedReason(rule({ compared: compared({ note: null }), numbers: { old: ['5', '10%'], new: ['7'] } }))).toBe('5, 10% \u2192 7')
    expect(suggestedReason(rule({ numbers: { old: ['5'], new: [] } }))).toBe('')
    expect(suggestedReason(rule())).toBe('')
  })
  test('a feature is named by its title, a rule by its id or its first words', () => {
    expect(entityLabel(entity())).toBe('Vouchers')
    expect(entityLabel(ruleOf(1, 'At most 5.', 'VOU-002'))).toBe('Vouchers: VOU-002')
    expect(entityLabel(ruleOf(1, 'x'.repeat(300)))).toBe(`Vouchers: ${'x'.repeat(80)}`)
    expect(entityLabel(ruleOf(1, null))).toBe('Vouchers')
  })
})

describe('what fits what is ticked', () => {
  const editor = { mayDecide: true }
  const names = (items: Parameters<typeof actionsFor>[0], who = editor) => Object.entries(actionsFor(items, who)).flatMap(([name, on]) => (on ? [name as keyof ParityActions] : []))
  const paired = { new: [entity({ featureId: uid(20) })] }

  test('nothing ticked, and nothing for a reader', () => {
    expect(names([])).toEqual([])
    expect(names([item({ proposal: proposal() })], { mayDecide: false })).toEqual([])
    expect(mayTick(item(), { mayDecide: false })).toBe(false)
    expect(mayTick(item(), editor)).toBe(true)
  })
  test('a proposal with a partner is accepted, refused or looked at again; one without a partner is not accepted', () => {
    expect(names([item({ proposal: proposal() })])).toEqual(['accept', 'acceptAndDecide', 'refuse', 'lookAgain', 'drop'])
    expect(names([item({ proposal: proposal({ with: [] }) })])).toEqual(['refuse', 'lookAgain', 'drop'])
    expect(names([item({ proposal: proposal({ with: [entity({ gone: { why: 'deleted', at: '2026-12-22T09:00:00.000Z' } })] }) })])).toEqual(['refuse', 'lookAgain', 'drop'])
    expect(names([item({ proposal: proposal({ state: 'rejected' }) })])).toEqual(['lookAgain', 'drop'])
  })
  test('an accepted pair can still be decided the way the agent compared it, while a rule is open', () => {
    const accepted = { ...paired, proposal: proposal({ state: 'accepted' }) }
    expect(names([item(accepted)])).toEqual(['acceptAndDecide', 'keep', 'change', 'drop'])
    expect(names([item({ ...accepted, rules: { ...item().rules!, open: 0 } })])).toEqual(['keep', 'change', 'drop'])
  })
  test('accepting again what has no other compared rule says that nothing was decided', () => {
    expect(decidedNothing({ what: 'acceptAndDecide', batchId: null })).toBe(true)
    expect(decidedNothing({ what: 'acceptAndDecide', batchId: uid(1) })).toBe(false)
    expect(decidedNothing({ what: 'accept', batchId: null })).toBe(false)
  })
  test('decisions need a pair, but for a drop; what is decided can be opened again', () => {
    expect(names([item()])).toEqual(['drop'])
    expect(names([item(paired)])).toEqual(['keep', 'change', 'drop'])
    expect(names([item({ ...paired, state: 'kept', decision: decided() })])).toEqual(['change', 'drop', 'reopen'])
    expect(names([item({ ...paired, state: 'open', waiting: true, decision: decided({ state: 'dropped' }) })])).toEqual(['keep', 'change', 'reopen'])
    expect(names([item({ state: 'dropped', decision: decided({ state: 'dropped' }) })])).toEqual(['reopen'])
  })
  test('a feature with a changed or dropped rule is not kept', () => {
    for (const part of ['changed', 'dropped'] as const) expect(names([item({ ...paired, rules: { ...item().rules!, open: 4, [part]: 1 } })]), part).toEqual(['change', 'drop'])
    expect(names([rule({ new: [ruleOf(21, 'At most 7.')] })])).toEqual(['keep', 'change', 'drop'])
  })
  test('of several, only what fits every one of them', () => {
    expect(names([item({ proposal: proposal() }), item({ id: uid(101) })])).toEqual(['drop'])
    expect(names([item({ proposal: proposal() }), item({ id: uid(102), old: null, new: [entity()], state: 'added' })])).toEqual([])
    expect(names([rule(), item()])).toEqual(['drop'])
  })
  test('the second person agrees, also without a right to edit', () => {
    const waiting = item({ waiting: true, mayAgree: true, decision: decided({ state: 'dropped' }) })
    expect(names([waiting], { mayDecide: false })).toEqual(['agree'])
    expect(mayTick(waiting, { mayDecide: false })).toBe(true)
    expect(names([waiting, item({ id: uid(103) })], { mayDecide: false })).toEqual([])
  })
})

test('a folder is the feature and everything below it', () => {
  const nodes = [['a', 1], ['b', 2], ['c', 3], ['d', 2], ['e', 1]].map(([id, level]) => ({ id, level }) as FeatureTreeNode)
  const inside = (id: string | null) => nodesInside(nodes, id === null ? null : { id }).map((n) => n.id).join('')
  expect(inside(null)).toBe('abcde')
  expect(inside('a')).toBe('abcd')
  expect(inside('b')).toBe('bc')
  expect(inside('e')).toBe('e')
  expect(inside('gone')).toBe('')
  expect(nodesInside(nodes, { id: null })).toEqual([])
})

describe('refusals', () => {
  const error = (code: string, details?: object) => Object.assign(new Error('x'), { code, details })
  test('each has its sentence, and says whether the page is out of date', () => {
    for (const reason of ['parity_added', 'parity_changed_since', 'parity_item_changed', 'parity_no_pair', 'parity_no_proposal', 'parity_no_undo', 'parity_not_passed', 'parity_not_waiting', 'parity_proposal_gone', 'parity_rules_differ', 'parity_same_run', 'parity_wrong_system', 'parity_sides_overlap', 'old_side_hidden']) {
      const problem = parityProblem(error('conflict', { reason }))
      expect(problem.key, reason).toStartWith('specs.parity.errors.')
      expect(en[problem.key], reason).toBeString()
    }
    expect(parityProblem(error('conflict', { reason: 'parity_item_changed' })).stale).toBe(true)
    expect(parityProblem(error('conflict', { reason: 'parity_no_pair' })).stale).toBeUndefined()
    expect(parityProblem(error('version_conflict'))).toEqual({ key: 'specs.parity.errors.planChanged', stale: true })
    expect(parityProblem(error('limit_reached'))).toEqual({ key: 'specs.parity.errors.tooManyPlans', values: { max: 20 } })
    const unread = error('validation_failed', [{ path: 'body.secondId', message: 'must be a person who can read both projects' }])
    expect(parityProblem(unread)).toEqual({ key: 'specs.parity.errors.secondCannotRead' })
    expect(parityProblem(error('conflict', { reason: 'toString' })).key).not.toStartWith('specs.parity.')
  })
})
