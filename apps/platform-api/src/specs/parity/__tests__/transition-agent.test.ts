/** RPL-3: what an agent reads of the transition steps when its words are in no name, or in several (`list_parity` with `steps`). */
import { describe, expect, test } from 'bun:test'
import type { Transition, TransitionStep } from '@nexgile/platform-client'
import { agentTransition, transitionLines } from '../transition/agent.ts'

const step = (over: Partial<TransitionStep>): TransitionStep => ({ id: 's1', version: 1, name: '会员与地址', plannedOn: '2027-03-01', doneOn: null, entry: null, exit: null, wayBack: '切回', features: [], records: [], places: [], placesAnswer: null, spec: null, ...over })
const feature = (itemId: string, name: string) => ({ itemId, name, depth: 1, state: 'kept' as const, gone: false })
const table = (over: Partial<Transition> = {}): Transition => ({
  enabled: true,
  mayEdit: false,
  mayMakeSpec: false,
  steps: [step({ features: [{ itemId: 'f1', use: 'new', groups: null }], records: [{ recordId: 'r1', owner: 'new', share: 'none', delay: null, conflict: null }] })],
  records: [{ id: 'r1', version: 1, name: '收货地址 Address', features: ['f1'] }, { id: 'r2', version: 1, name: '订单 Order', features: [] }],
  features: [feature('f1', 'Member addresses'), feature('f2', 'Nobody named it')],
  featuresLeftOut: 0,
  places: { enabled: false, list: [] },
  ...over,
}) as unknown as Transition
const read = (query?: string, of = table()) => {
  const { transition, total, search } = agentTransition(of, { query, offset: 0, limit: 50 })
  return { names: [...transition.records, ...transition.features].map((x) => x.name), total, found: search?.found, text: transitionLines(transition, search).join('\n') }
}

describe('the words of a query', () => {
  test('without one, or with one that is in a name, the names are answered as they are', () => {
    expect(read()).toMatchObject({ names: ['收货地址 Address', '订单 Order', 'Member addresses'], total: 3, found: undefined })
    expect(read('address')).toMatchObject({ names: ['收货地址 Address', 'Member addresses'], total: 2, found: 'every' })
    for (const q of [undefined, 'address']) expect(read(q).text).not.toMatch(/Call again without query|have one of them/)
  })

  test('several words that no one name has: the names with one of them, and it says so', () => {
    const { names, total, text } = read('地址 订单 会员')
    expect(names).toEqual(['收货地址 Address', '订单 Order'])
    expect(total).toBe(2)
    expect(text).toContain('No name has all of the words “地址 订单 会员”: these have one of them.')
    expect(text).toContain('from step 1 "会员与地址" (planned for 2027-03-01): the new system owns it')
  })

  test('a word in no name: that the plan does say it, for what, and to ask without the word; never that nothing is there', () => {
    const { names, total, text } = read('step')
    expect([names, total]).toEqual([[], 0])
    expect(text).toContain('No kind of record or feature has “step” in its name. The plan does say who owns what: it names 2 kinds of record (收货地址 Address, 订单 Order) and 1 feature. Call again without query to read them.')
    expect(text).not.toContain('No step says anything')
  })

  test('a plan whose steps name nothing says that', () => {
    const empty = table({ steps: [step({})], records: [] })
    for (const q of [undefined, 'address']) expect(read(q, empty).text).toContain('No step says anything about a kind of record or a feature yet.')
  })
})
