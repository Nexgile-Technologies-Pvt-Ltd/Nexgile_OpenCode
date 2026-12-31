/**
 * DOR-8 (#2313) against PostgreSQL, the made-up Linear and the made-up runner: an issue is given to the agent, or a comment names it, and what
 * follows stands in its session at the issue: the plan, the question with its answers, the report. With the key of a person it stands in
 * comments. What is the same for every tracker is tried with Jira (normal-way, who-and-when, loops, corners, faults).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AGENT, agentOf, comment, give, linear, linearShop, planOf, said, session, written } from './linear-world.ts'
import { asked, close, fresh, lastThread, later, open, outcomes, P, report, results, runs, says, T, w } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => open('lagents'), 120_000)
afterAll(close)
beforeEach(fresh)

const PLAN = [{ text: 'Build the reminder', state: 'now' as const }, { text: 'Send it an hour after the cart is left', state: 'waits' as const }, { text: 'Add tests', state: 'waits' as const }]
const pr = (checks: 'passing' | 'pending') => ({ pr: { number: 512, url: `https://github.com/${T.repos.app.name}/pull/512`, state: 'open', checks } as never })

describe('an app that can be given issues', () => {
  test('given: it says so in its session, shows its plan, asks with the answers to choose from, takes one, and ends with the report', async () => {
    const s = await linearShop()
    const key = s.add({ title: 'Remind people of a cart they left', text: 'Send one mail when a cart was left.\n\n- Not to guests.', person: 'eddie', assignee: 'mia' })
    await comment(s, key, 'Marketing asked for this twice.', 'mia')
    await give(s, key)

    const [run, ...more] = await runs()
    expect(more).toEqual([])
    expect(run).toMatchObject({ how: 'assigned', state: 'working', round: 1, asked_by: P.editor.userId, acts_for: P.editor.userId, title: `${key}: Remind people of a cart they left`, thread_state: 'working' })
    const start = T.starts.at(-1)!
    expect(start).toMatchObject({ door: 'ticket', from: key, person: { id: P.editor.userId }, repository: T.repos.app.name, openPullRequest: true, tellPlan: true, permissionMode: 'guarded' })
    expect(start.url).toBe(`https://linear.app/acme/issue/${key}`)
    expect(start.task).toStartWith(`The ticket ${key} was assigned to you. Do the work that it describes.`)
    const along = JSON.stringify(start)
    for (const words of ['Send one mail when a cart was left.', 'Not to guests.', 'Marketing asked for this twice.']) expect(along).toContain(words)
    // what Linear writes about a session is no comment of a person
    expect(along).not.toContain('agent session')

    expect(linear.sessions(key)).toHaveLength(1)
    expect([session(key).status, said(key)]).toEqual(['active', ['thought: I work on this.']])
    expect(session(key).links).toEqual([{ label: 'Open in Cowork', url: expect.stringContaining('/agents/w/') as unknown as string }])
    // the person stays, and nothing of the agent is a comment
    expect([linear.view(key).assignee, linear.view(key).delegate]).toEqual(['mia', AGENT])
    expect(written(s, key).filter((c) => !c.startsWith('This thread is for'))).toEqual([])

    await says({ plan: PLAN })
    await later(60_000)
    expect(planOf(key)).toEqual(['inProgress: Build the reminder', 'pending: Send it an hour after the cart is left', 'pending: Add tests'])
    expect(said(key).at(-1)).toContain('Step 1 of 3')

    await says(report('The mail is ready.', 'blocked', { text: 'After how long is a cart left: one hour or one day?', suggestions: ['One hour', 'One day'] }))
    expect(session(key).status).toBe('awaitingInput')
    expect(said(key).at(-1)).toContain('After how long is a cart left: one hour or one day?')
    expect(session(key).activities.at(-1)).toMatchObject({ signal: 'select', signalMetadata: { options: [{ label: 'One hour', value: 'One hour' }, { label: 'One day', value: 'One day' }] } })

    // an answer in the thread of the session, as Linear writes the choice of a person
    await comment(s, key, 'One hour', 'eddie', session(key).comment)
    expect(lastThread().told.slice(1)).toEqual(['One hour'])
    expect(linear.sessions(key)).toHaveLength(1)

    await says({ plan: PLAN.map((p) => ({ ...p, state: 'done' as const })) })
    await says({ ...report('Carts are reminded after one hour. Guests get no mail.'), ...pr('passing') })
    await later(2 * 60_000)
    expect(session(key).status).toBe('complete')
    expect(planOf(key).every((p) => p.startsWith('completed'))).toBe(true)
    const last = said(key).filter((a) => a.startsWith('response'))
    expect(last).toHaveLength(1)
    expect(last[0]).toContain('Carts are reminded after one hour. Guests get no mail.')
    expect(last[0]).toContain('/pull/512')
    expect(session(key).links.map((l) => l.label)).toEqual(['Open in Cowork', 'Pull request #512'])
    expect((await runs()).map((r) => [r.state, r.thread_state])).toEqual([['ended', 'finished']])
    expect(await results()).toEqual(['assignee: started', 'comment: told'])
    expect(outcomes.filter((o) => o.includes('rror'))).toEqual([])
  })

  test('checks that turn green after the report are one more word; what was said stays', async () => {
    const s = await linearShop()
    const key = s.add({ title: 'One' })
    await give(s, key)
    await says({ ...report('Done.'), ...pr('pending') })
    await later(3 * 60_000)
    const before = said(key)
    expect(before.at(-1)).toContain('Done.')
    await says(pr('passing'))
    await later(3 * 60_000)
    const after = said(key)
    expect(after.slice(0, before.length)).toEqual(before)
    expect(after.slice(before.length)).toEqual([expect.stringMatching(/^response: .*checks/i) as unknown as string])
  })

  test('named in a comment: it works on that, nobody is replaced, and its session stands in the thread of the comment', async () => {
    const s = await linearShop()
    const key = s.add({ title: 'The total is wrong', assignee: 'mia', person: 'mia' })
    const asked = await comment(s, key, `${agentOf(s)} add a test for a cart with a voucher`)
    const [run] = await runs()
    expect(run).toMatchObject({ how: 'mentioned', state: 'working', asked_by: P.editor.userId })
    expect(T.starts.at(-1)!.task).toContain('add a test for a cart with a voucher')
    expect([linear.view(key).assignee, linear.view(key).delegate]).toEqual(['mia', null])
    expect([linear.sessions(key).length, session(key).comment]).toEqual([1, asked])
    expect(said(key)).toEqual(['thought: I work on this.'])
    await says(report('Such a test is there already.'))
    await later(60_000)
    expect(said(key).at(-1)).toContain('Such a test is there already.')
  })

  test('who may not start work is told so in the session that Linear opened for them', async () => {
    const s = await linearShop()
    const key = s.add({ title: 'One' })
    await give(s, key, 'victor')
    expect(await runs()).toEqual([])
    expect(session(key).status).toBe('complete')
    expect(said(key)).toHaveLength(1)
    // a stranger: the way for them is said
    const other = s.add({ title: 'Two' })
    await comment(s, other, `${agentOf(s)} do it`, 'mia')
    expect([await runs(), said(other).length, session(other).status]).toEqual([[], 1, 'complete'])
    expect(T.starts).toEqual([])
    // each session is a place of its own, and none waits for a word
    await comment(s, other, `${agentOf(s)} do it now`, 'mia')
    expect(linear.sessions(other).map((one) => [one.status, said(other, one).length])).toEqual([['complete', 1], ['complete', 1]])
    expect(new Set(linear.sessions(other).map((one) => said(other, one)[0])).size).toBe(1)
  })

  test('named again in another thread while it works: one agent, and the second session is answered at once', async () => {
    const s = await linearShop()
    const key = s.add({ title: 'One' })
    await give(s, key)
    await comment(s, key, `${agentOf(s)} and think of vouchers`)
    await later(60_000)
    expect(await runs()).toHaveLength(1)
    expect(lastThread().told.at(-1)).toContain('and think of vouchers')
    const [first, second] = linear.sessions(key)
    expect(said(key, second)).toEqual([expect.stringContaining('I work on this issue already') as unknown as string])
    expect([first!.status, second!.status]).toEqual(['active', 'complete'])
    // and once only
    await says({ plan: PLAN })
    await later(3 * 60_000)
    expect(said(key, linear.sessions(key)[1])).toHaveLength(1)
    await says(report('Done.'))
    await later(60_000)
    expect(said(key, linear.sessions(key)[0]).at(-1)).toContain('Done.')
    expect(said(key, linear.sessions(key)[1])).toHaveLength(1)
  })

  test('Stop there stops it here within two minutes, and it says who', async () => {
    const s = await linearShop()
    const key = s.add({ title: 'One' })
    await give(s, key)
    await says({ plan: PLAN })
    linear.stop(key, 'eddie')
    await later(2 * 60_000)
    expect((await runs()).map((r) => [r.state, r.ended_as, r.thread_state])).toEqual([['ended', 'told_to', 'stopped']])
    expect(said(key).at(-1)).toContain('I stopped')
    expect(session(key).status).toBe('complete')
    expect(await results()).toEqual(['assignee: started', 'stop: stopped'])
  })

  test('sent away there: it stops, and writes nothing more', async () => {
    const s = await linearShop()
    const key = s.add({ title: 'One' })
    await give(s, key)
    linear.dismiss(key, 'eddie')
    await later(2 * 60_000)
    expect((await runs())[0]).toMatchObject({ state: 'ended', thread_state: 'stopped' })
    expect(said(key)).toEqual(['thought: I work on this.'])
    expect(outcomes.filter((o) => o.includes('rror'))).toEqual([])
  })

  test('taken away, moved to another team, in the trash, done by a person: it stops each time', async () => {
    const s = await linearShop()
    const ways: Array<[string, (key: string) => void | Promise<void>]> = [
      ['taken away', (key) => linear.change(key, { agent: null, person: 'eddie' })],
      // only the webhook of the other team tells it: the next question what changed finds it gone here
      ['moved', (key) => (linear.move(key, 'OPS'), asked(s.trackerId))],
      ['trash', (key) => linear.remove(key)],
      ['done', (key) => linear.change(key, { state: 'Done', person: 'eddie' })],
    ]
    for (const [way, act] of ways) {
      const key = s.add({ title: way })
      await give(s, key)
      expect([way, (await runs()).at(-1)!.state]).toEqual([way, 'working'])
      await act(key)
      await later(60_000)
      expect([way, (await runs()).at(-1)!.state, (await runs()).at(-1)!.thread_state]).toEqual([way, 'ended', 'stopped'])
    }
    expect(await runs()).toHaveLength(4)
    expect(outcomes.filter((o) => o.includes('rror'))).toEqual([])
  })

  test('two teams with an issue of the same number: each its own agent, thread and session', async () => {
    const shop = await linearShop()
    const eng = await linearShop({ team: 'ENG', repositories: [] })
    const [a, b] = [shop.add({ title: 'In the shop' }), eng.add({ title: 'In engineering' })]
    while (Number(linear.add('SHOP', { title: 'x' }).split('-')[1]) < Number(b.split('-')[1])) void 0
    const same = `SHOP-${b.split('-')[1]}`
    await give(shop, same)
    await give(eng, b)
    const all = await runs()
    expect(all.map((r) => r.title)).toEqual([`${same}: x`, `${b}: In engineering`])
    expect(a).not.toBe(b)
    await says(report('Of engineering.'))
    await later(60_000)
    expect([said(b).at(-1), said(same).at(-1)]).toEqual([expect.stringContaining('Of engineering.') as unknown as string, 'thought: I work on this.'])
  })
})

describe('the key of a person', () => {
  test('given: it writes comments, of which one changes; an answer in the thread of its question is one', async () => {
    const s = await linearShop({ as: 'key' })
    const key = s.add({ title: 'One' })
    await give(s, key)
    expect(await runs()).toHaveLength(1)
    expect(written(s, key)).toHaveLength(1)
    expect(written(s, key)[0]).toContain('I work on this.')
    await says({ plan: PLAN })
    await later(6 * 60_000)
    expect(written(s, key)).toHaveLength(1)
    expect(written(s, key)[0]).toContain('Build the reminder')
    await says(report('The mail is ready.', 'blocked', { text: 'One hour or one day?', suggestions: ['One hour', 'One day'] }))
    expect(written(s, key)).toHaveLength(2)
    expect(written(s, key)[1]).toContain('One hour or one day?')
    const question = linear.view(key).comments.findLast((c) => c.by === s.agent)!
    await comment(s, key, 'One day', 'eddie', question.id)
    expect(lastThread().told.at(-1)).toBe('One day')
    await says({ ...report('Done.'), ...pr('passing') })
    await later(2 * 60_000)
    expect(written(s, key)).toHaveLength(3)
    expect(written(s, key)[2]).toContain('Done.')
    expect(linear.sessions(key)).toEqual([])
    expect(w.clock.now).toBeGreaterThan(0)
  })
})
