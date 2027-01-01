/** LST-3: what the administrators hear of an agent, a terminal or a schedule that was kept from something: for whom, and not more often than anybody can read. */
import { describe, expect, it } from 'bun:test'
import { WorkRefusedData } from '@nexgile/platform-client/internal'
import { OTHER_COMMANDS, shellOf } from '@nexgile/shared/sandbox'
import { MOST_AN_HOUR, refusedMerge, type RefusedWorkOptions, tellRefusedWork } from '../refused-work.ts'

const MINUTE = 60_000
function world(more: Partial<RefusedWorkOptions> = {}) {
  const events: Array<Record<string, any>> = []
  const clock = { now: Date.parse('2026-12-31T12:00:00Z') }
  const tell = tellRefusedWork({
    areRightsKnown: () => true,
    chatOf: (id) => (id.startsWith('side-') ? id.slice(5) : null),
    askersOf: (id) => ({ chat: ['mia', 'ana'], other: ['ana'] })[id] ?? [],
    owner: () => 'olivia',
    peopleAt: (id) => ({ chat: ['ana'], other: ['ana', 'mia'] })[id] ?? [],
    emit: (all) => { events.push(...all) },
    now: () => clock.now,
    ...more,
  })
  /** Each event since the last question: for whom, in which chat, and what. */
  const told = () => events.splice(0).map(({ userId, sessionId, data }) => [userId, sessionId, data])
  return { tell, told, events, clock }
}

describe('for whom', () => {
  it('whoever asked first in the chat, also when an agent that it started did it', () => {
    const { tell, told } = world()
    tell({ by: 'right', what: 'merge', sessionId: 'chat' })
    tell({ by: 'right', what: 'sources', sessionId: 'side-chat' })
    expect(told()).toEqual([['mia', 'chat', { by: 'right', what: 'merge' }], ['mia', 'chat', { by: 'right', what: 'sources' }]])
  })

  it('whoever the work comes from; what nobody asked for works for whoever the workspace belongs to', () => {
    const { tell, told } = world()
    tell({ by: 'rules', what: 'sharing', from: ['door:api', 'person:erin'] })
    tell({ by: 'rules', what: 'threadsADay', from: ['task:nightly'] })
    tell({ by: 'right', what: 'threads' })
    tell({ by: 'rules', what: 'network', sessionId: 'nobodys', host: 'evil.test' })
    expect(told().map(([person, chat]) => [person, chat])).toEqual([['erin', undefined], ['olivia', undefined], ['olivia', undefined], ['olivia', 'nobodys']])
  })

  it('whoever sits at the terminal, and nobody when several do', () => {
    const { tell, told } = world()
    tell({ by: 'rules', what: 'network', sessionId: 'chat', host: 'Evil.TEST', isTyped: true })
    tell({ by: 'rules', what: 'network', sessionId: 'other', host: 'evil.test', isTyped: true })
    tell(refusedMerge(shellOf('other'), ['ana']))
    expect(told()).toEqual([
      ['ana', 'chat', { by: 'rules', what: 'network', host: 'evil.test', typed: true }],
      [undefined, 'other', { by: 'rules', what: 'network', host: 'evil.test', typed: true }],
      ['ana', 'other', { by: 'right', what: 'merge', typed: true }],
    ])
  })

  it('a merge that the way to the Git server refused: in a chat, its shell or a command of none', () => {
    expect([refusedMerge('chat', ['mia', 'ana']), refusedMerge(shellOf('chat'), []), refusedMerge(OTHER_COMMANDS, ['mia'])]).toEqual([
      { by: 'right', what: 'merge', sessionId: 'chat', from: ['person:mia'], isTyped: false },
      { by: 'right', what: 'merge', sessionId: 'chat', from: [], isTyped: true },
      { by: 'right', what: 'merge', sessionId: undefined, from: ['person:mia'], isTyped: false },
    ])
  })

  it('nobody while the platform did not say who may do what; the rules are known without it', () => {
    const { tell, told } = world({ areRightsKnown: () => false })
    tell({ by: 'right', what: 'merge', sessionId: 'chat' })
    tell({ by: 'rules', what: 'skills', sessionId: 'chat' })
    expect(told()).toEqual([['mia', 'chat', { by: 'rules', what: 'skills' }]])
  })

  it("a workstream's own chat is no session of the platform, and an event is one that the platform takes", () => {
    const { tell, events } = world({ owner: () => undefined })
    tell({ by: 'rules', what: 'models', sessionId: 'workstream:prj_1' })
    tell({ by: 'rules', what: 'network', sessionId: 'chat', host: `${'a'.repeat(300)}.test`, isTyped: true })
    expect(events[0]).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), type: 'work.refused', at: '2026-12-31T12:00:00.000Z', data: { by: 'rules', what: 'models' } })
    for (const { data } of events) expect(WorkRefusedData.parse(data)).toEqual(data)
    expect(events[1]!.data.host).toHaveLength(253)
  })
})

describe('how often', () => {
  it('the same thing once an hour, for each chat, person and address by itself', () => {
    const { tell, told, clock } = world()
    const all = () => {
      for (const sessionId of ['chat', 'other']) for (const host of ['a.test', 'b.test']) tell({ by: 'rules', what: 'network', sessionId, host })
      tell({ by: 'rules', what: 'network', sessionId: 'chat', host: 'a.test', isTyped: true })
    }
    all()
    expect(told()).toHaveLength(5)
    clock.now += 59 * MINUTE
    all()
    expect(told()).toEqual([])
    clock.now += MINUTE
    all()
    expect(told()).toHaveLength(5)
  })

  it('somebody else who tries the same in the same chat is told of', () => {
    let asks = 'mia'
    const { tell, told } = world({ askersOf: () => [asks] })
    for (const who of ['mia', 'ana', 'mia']) {
      asks = who
      tell({ by: 'right', what: 'merge', sessionId: 'chat' })
    }
    expect(told().map(([person]) => person)).toEqual(['mia', 'ana'])
  })

  it(`at most ${MOST_AN_HOUR} things of a chat in an hour, and other chats go on`, () => {
    const { tell, told, clock } = world()
    const page = () => { for (let i = 0; i < 100; i++) tell({ by: 'rules', what: 'network', sessionId: 'chat', host: `h${i}.test` }) }
    page()
    expect(told()).toHaveLength(MOST_AN_HOUR)
    clock.now += 30 * MINUTE
    page()
    tell({ by: 'rules', what: 'skills', sessionId: 'other' })
    expect(told()).toHaveLength(1)
    clock.now += 30 * MINUTE
    page()
    expect(told()).toHaveLength(MOST_AN_HOUR)
  })
})
