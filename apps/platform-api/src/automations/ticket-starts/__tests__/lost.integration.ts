/**
 * DOR-8 (#2313): what no webhook told, against PostgreSQL, the made-up Jiras and the made-up Linear: there is none here, or its message is
 * lost, and the copy's question of every five minutes finds the ticket that was given to the agent, the comment that names it, the answer,
 * and the end. And with a webhook that works, nothing is asked for a second time.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AGENT, agentOf, linear, linearShop, said } from './linear-world.ts'
import { server } from '../../../trackers/__tests__/trackers-world.ts'
import { agents, asked, change, close, fresh, jiraMention, lastThread, later, minute, open, ours, outcomes, P, report, results, runs, says, shop, T, w, webhooks } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => open('lost'), 120_000)
afterAll(close)
beforeEach(async () => {
  await fresh()
  outcomes.length = 0
})

interface Lost {
  trackerId: string
  /** A new ticket, given to the agent at once when `agent`. */
  add(title: string, agent?: boolean): string
  give(key: string, to: 'agent' | 'nobody', by?: 'editor' | 'viewer'): void
  /** Named in it when `names`. */
  comment(key: string, text: string, names?: boolean, by?: 'editor' | 'viewer' | 'stranger'): void
  retitle(key: string, title: string): void
  finish(key: string): void
  /** What the agent said there. */
  agentSaid(key: string): string[]
  /** What its messages would have been is lost. */
  lose(): void
}
async function jiraShop(of: 'cloud' | 'own', arrive: boolean): Promise<Lost> {
  const s = await shop({ of })
  webhooks.arrive = arrive
  const who = { editor: s.ann, viewer: s.vic, stranger: s.stranger }
  return {
    trackerId: s.trackerId,
    add: (title, agent = false) => s.p.addTicket({ title, by: s.ann, ...(agent ? { assignee: s.agent } : {}) }),
    give: (key, to, by = 'editor') => s.jira.change(key, { assignee: to === 'agent' ? s.agent : null, by: who[by] }),
    comment: (key, text, names = false, by = 'editor') => void s.jira.comment(key, { text: names ? jiraMention('', s.agent, ` ${text}`) : text, by: who[by] }),
    retitle: (key, title) => s.jira.change(key, { title, by: s.ann }),
    finish: (key) => s.jira.change(key, { status: 'Done', by: s.ann }),
    agentSaid: (key) => ours(s, key),
    lose: () => void s.jira.messages(),
  }
}
async function ofLinear(arrive: boolean): Promise<Lost> {
  const s = await linearShop()
  webhooks.arrive = arrive
  const who = { editor: 'eddie', viewer: 'victor', stranger: 'mia' }
  return {
    trackerId: s.trackerId,
    add: (title, agent = false) => s.add({ title, person: 'eddie', ...(agent ? { agent: AGENT } : {}) }),
    give: (key, to, by = 'editor') => linear.change(key, { agent: to === 'agent' ? AGENT : null, person: who[by] }),
    comment: (key, text, names = false, by = 'editor') => void linear.comment(key, names ? `${agentOf(s)} ${text}` : text, { by: who[by] }),
    retitle: (key, title) => linear.change(key, { title, person: 'eddie' }),
    finish: (key) => linear.change(key, { state: 'Done', person: 'eddie' }),
    agentSaid: (key) => linear.sessions(key).flatMap((one) => said(key, one)),
    lose: () => void linear.messages(),
  }
}
/** The tickets of the looks that were asked for since the start of the test: not those that only ask whether a ticket is there still. */
const lookedAt = async () => (await w.t.admin`select payload from jobs where kind = 'ticket_agents.look' order by created_at, id`).flatMap(({ payload: p }: { payload: Record<'given' | 'ended' | 'comments' | 'texts', unknown[]> }) => [...p.given, ...p.ended, ...p.comments, ...p.texts])
const looks = () => outcomes.filter((o) => o.startsWith('look'))
const wrong = () => outcomes.filter((o) => o.includes('rror') || o.includes('TypeError'))
const endOf = async () => (await runs()).map((r) => [r.state, r.ended_as, r.thread_state])

for (const [name, make] of [['Jira Cloud', (arrive: boolean) => jiraShop('cloud', arrive)], ['Jira Data Center', (arrive: boolean) => jiraShop('own', arrive)], ['Linear', ofLinear]] as Array<[string, (arrive: boolean) => Promise<Lost>]>) {
  describe(name, () => {
    test('no message at all: given, asked, answered, another title, taken away, given again', async () => {
      const s = await make(false)
      const key = s.add('Remind people of a cart')
      w.clock.now += 10 * 60_000
      s.give(key, 'agent')
      await later(60_000)
      expect(await runs()).toEqual([])
      await asked(s.trackerId)
      expect(await runs()).toMatchObject([{ how: 'assigned', state: 'working', asked_by: P.editor.userId }])
      expect(await results()).toEqual(['assignee: started'])

      await says(report('Half of it.', 'blocked', { text: 'One hour or one day?', suggestions: [] }))
      s.comment(key, 'One hour.')
      await asked(s.trackerId)
      expect(lastThread().told.at(-1)).toBe('One hour.')

      s.retitle(key, 'Remind people of a cart they left')
      await asked(s.trackerId)
      expect(lastThread().told.at(-1)).toContain('Remind people of a cart they left')

      const told = lastThread().told.length
      s.give(key, 'nobody')
      await asked(s.trackerId)
      expect(await endOf()).toEqual([['ended', 'taken_away', 'stopped']])
      w.clock.now += 11 * 60_000
      s.give(key, 'agent')
      await asked(s.trackerId)
      expect(await runs()).toMatchObject([{ state: 'working', round: 2, thread_state: 'working' }])
      expect(lastThread().told.length).toBe(told + 1)
      // nothing is asked or said again after that
      const before = [await results(), s.agentSaid(key).length]
      await asked(s.trackerId)
      await asked(s.trackerId)
      expect([await results(), s.agentSaid(key).length]).toEqual(before)
      expect(wrong()).toEqual([])
    })

    test('named in a comment, by who may and by who may not; closed by a person', async () => {
      const s = await make(false)
      const [key, other] = [s.add('One'), s.add('Two')]
      w.clock.now += 10 * 60_000
      s.comment(key, 'look at the totals', true)
      s.comment(other, 'do it', true, 'viewer')
      s.comment(other, 'only a word between us')
      await asked(s.trackerId)
      expect(await runs()).toMatchObject([{ how: 'mentioned', state: 'working', asked_by: P.editor.userId }])
      expect(T.starts.at(-1)!.task).toContain('look at the totals')
      expect(s.agentSaid(other)).toHaveLength(1)
      expect((await results()).sort()).toEqual(['comment: refused', 'comment: started'])
      s.finish(key)
      await asked(s.trackerId)
      expect(await endOf()).toEqual([['ended', 'closed', 'stopped']])
      expect(wrong()).toEqual([])
    })

    test('made for the agent on its first day: the person who made it is the one who asked, with and without a message', async () => {
      const s = await make(false)
      s.add('Lost', true)
      await asked(s.trackerId)
      expect(await runs()).toMatchObject([{ how: 'assigned', state: 'working', asked_by: P.editor.userId }])
      const t = await runs()
      await asked(s.trackerId)
      expect(await runs()).toHaveLength(t.length)
      expect(await results()).toEqual(['assignee: started'])
    })

    test('with a webhook that works nothing is asked a second time, and one lost message is found', async () => {
      const s = await make(true)
      const before = server.seen.length
      const key = s.add('One', true)
      await later(60_000)
      expect(await results()).toEqual(['assignee: started'])
      await says(report('Half of it.', 'blocked', { text: 'One hour or one day?', suggestions: [] }))
      s.comment(key, 'One hour.')
      await later(60_000)
      s.retitle(key, 'Another title')
      await later(60_000)
      await asked(s.trackerId)
      expect(looks().filter((o) => o !== 'look: nothing')).toEqual([])
      expect(server.seen.slice(before).filter((r) => r.path.includes('creator'))).toEqual([])
      // what was told of its comments is not asked for once more because something else of it changes
      const was = (await lookedAt()).length
      s.retitle(key, 'One more title')
      await later(60_000)
      await asked(s.trackerId)
      expect((await lookedAt()).slice(was).filter((one: unknown) => typeof one === 'string')).toEqual([])
      s.comment(key, 'And not to guests.', true)
      s.lose()
      await asked(s.trackerId)
      expect(lastThread().told.at(-1)).toContain('And not to guests.')
      expect(looks().filter((o) => o !== 'look: nothing')).toEqual(['look: found'])
      // a message that comes after all changes nothing
      expect(await runs()).toHaveLength(1)
      expect(wrong()).toEqual([])
    })

    test('it is over, and the ticket is still ours: a change of it hours later starts nothing again', async () => {
      const s = await make(true)
      const key = s.add('One')
      s.give(key, 'agent')
      await later(60_000)
      await says(report('It is there.'))
      await later(2 * 60_000)
      expect((await endOf()).map(([state]) => state)).toEqual(['ended'])
      const before = [await results(), s.agentSaid(key)]
      await later(3 * 3_600_000)
      s.retitle(key, 'Another title')
      s.lose()
      await asked(s.trackerId)
      expect([await results(), s.agentSaid(key)]).toEqual(before)
      expect([await runs(), wrong()]).toEqual([expect.objectContaining({ length: 1 }) as never, []])
    })

    test('while the switch of the organisation is off nothing is kept; on again, a ticket that is still ours starts with its next change', async () => {
      const s = await make(false)
      const key = s.add('One')
      w.clock.now += 5 * 60_000
      agents.on = false
      s.give(key, 'agent')
      await asked(s.trackerId)
      expect([await runs(), await results(), s.agentSaid(key)]).toEqual([[], [], []])
      agents.on = true
      s.retitle(key, 'One, please')
      await asked(s.trackerId)
      expect([(await runs()).length, await results(), s.agentSaid(key).length]).toEqual([1, ['assignee: started'], 1])
      expect(wrong()).toEqual([])
    })

    test('what was there before the ways were switched on starts nothing; and with both off nothing is looked at', async () => {
      const s = await make(false)
      await change(s.trackerId, { assigned: false, mentioned: false })
      const [a, b] = [s.add('One'), s.add('Two')]
      w.clock.now += 5 * 60_000
      s.give(a, 'agent')
      s.comment(b, 'do it', true)
      await asked(s.trackerId)
      expect(looks()).toEqual([])
      await change(s.trackerId, { assigned: true, mentioned: true })
      w.clock.now += 60_000
      // another change of it, much later
      s.retitle(a, 'One more')
      s.retitle(b, 'Two more')
      await asked(s.trackerId)
      expect([await runs(), await results(), s.agentSaid(a), s.agentSaid(b)]).toEqual([[], [], [], []])
      // of a comment from before nothing is told either when a new one names the agent
      s.comment(b, 'now do it', true)
      await asked(s.trackerId)
      expect([(await runs()).length, await results()]).toEqual([1, ['comment: started']])
      expect(wrong()).toEqual([])
    })
  })
}

test('a tracker that told the copy to wait is not asked before that time is over', async () => {
  const s = await shop()
  webhooks.arrive = false
  const key = s.p.addTicket({ title: 'One', by: s.ann })
  w.clock.now += 5 * 60_000
  s.jira.change(key, { assignee: s.agent, by: s.ann })
  await later(5 * 60_000)
  w.clock.now += 60_000
  await minute(s.trackerId)
  // the look at it is due in half a minute; another run of the same connection hears that it has to wait
  await w.t.admin`insert into tracker_runs (id, org_id, tracker_id, kind, waiting_code, next_step_at, began_at, started_at)
    select gen_random_uuid(), org_id, tracker_id, kind, 'too_many_requests', ${new Date(w.clock.now + 10 * 60_000)}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)} from tracker_runs where tracker_id = ${s.trackerId} order by started_at desc limit 1`
  const before = server.seen.length
  await later(5 * 60_000)
  expect([new Set(outcomes), server.seen.length - before]).toEqual([new Set(['look: waiting']), 0])
  await later(6 * 60_000)
  expect(await runs()).toMatchObject([{ how: 'assigned', state: 'working' }])
  expect(wrong()).toEqual([])
})

test('a tracker that is away is asked again until it answers', async () => {
  const s = await shop()
  webhooks.arrive = false
  const key = s.p.addTicket({ title: 'One', by: s.ann })
  w.clock.now += 5 * 60_000
  s.jira.change(key, { assignee: s.agent, by: s.ann })
  await later(5 * 60_000)
  w.clock.now += 60_000
  await minute(s.trackerId)
  server.fail({ times: 12 }, { kind: 'status', status: 503 })
  await later(60_000)
  expect(new Set(outcomes)).toEqual(new Set(['look: waiting']))
  await later(30 * 60_000)
  expect(await runs()).toMatchObject([{ how: 'assigned', state: 'working' }])
  expect(wrong()).toEqual([])
})
