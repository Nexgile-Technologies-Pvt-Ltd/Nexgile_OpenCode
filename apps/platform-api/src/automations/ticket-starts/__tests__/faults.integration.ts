/**
 * DOR-7 (#2312): what goes wrong between an agent and its ticket, and what must never happen: a comment twice, or one that is lost. Jira away, slow, or without a right; a program that is killed between two steps; messages twice, late and in
 * another order; the deleted comment; what a person set. Against PostgreSQL and the made-up Jiras.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { runRemovals, server } from '../../../trackers/__tests__/trackers-world.ts'
import { patch, set } from '../../../trackers/sync/__tests__/sync-world.ts'
import { A, app, assign, bring, close, comment, fresh, item, jiraMention, jiraText, lastThread, later, open, ours, P, report, results, runs, says, settle, settingsPath, shop, T, tidy, w, type Shop } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => open('faults'), 120_000)
afterAll(close)
beforeEach(async () => {
  server.clearFaults()
  await fresh()
})

const assigned = async (s: Shop, title = 'The total is wrong') => {
  const key = s.p.addTicket({ title, text: jiraText('Rounding.'), by: s.ann })
  await assign(s, key, s.agent)
  return key
}
const always = Number.POSITIVE_INFINITY
const COMMENT = /\/issue\/\d+\/comment/

describe('Jira does not answer', () => {
  test('away when it is asked, and back after an hour: the work begins then, once', async () => {
    const s = await shop()
    server.fail({ times: always }, { kind: 'status', status: 503 })
    const key = await assigned(s)
    await later(50 * 60_000)
    expect(await runs()).toEqual([])
    server.clearFaults()
    await later(30 * 60_000)
    expect(await runs()).toMatchObject([{ state: 'working' }])
    expect(ours(s, key)).toHaveLength(1)
    expect(T.at.size).toBe(1)
  })

  test('away while it works: the report comes when Jira is back, once, and the work goes on', async () => {
    const s = await shop()
    const key = await assigned(s)
    server.fail({ times: always }, { kind: 'cut', afterBytes: 0 })
    await says({ plan: [{ text: 'One', state: 'now' }] })
    await says(report('Done.'))
    await later(5 * 3_600_000)
    expect((await runs())[0]).toMatchObject({ thread_state: 'finished' })
    server.clearFaults()
    await later(3_600_000)
    const before = ours(s, key).length
    expect(ours(s, key).at(-1)).toContain('Done.')
    // a comment that was sent while the answer was cut is found again
    await later(3 * 3_600_000)
    expect(ours(s, key)).toHaveLength(before)
    expect(before).toBe(2)
  })

  test('it wants us to wait: it is asked again no earlier than it says', async () => {
    const s = await shop()
    server.fail({ method: 'POST', path: COMMENT }, { kind: 'status', status: 429, retryAfter: 90 })
    const key = await assigned(s)
    expect(ours(s, key)).toEqual([])
    await later(60_000)
    expect(ours(s, key)).toEqual([])
    await later(60_000)
    expect(ours(s, key)).toHaveLength(1)
  })

  test('the answer to a new comment is lost: it is found in the ticket, and not written again', async () => {
    const s = await shop()
    server.fail({ method: 'POST', path: COMMENT }, { kind: 'cut', afterBytes: 5 })
    const key = await assigned(s)
    await later(10 * 60_000)
    expect(ours(s, key)).toHaveLength(1)
    await says({ plan: [{ text: 'One', state: 'now' }] })
    await later(60_000)
    expect(ours(s, key)).toHaveLength(1)
    expect(ours(s, key)[0]).toContain('One')
  })

  test('the token was taken back: the page says so; with a new one everything is written that is missing', async () => {
    const s = await shop()
    const key = await assigned(s)
    server.fail({ path: COMMENT, times: always }, { kind: 'status', status: 401 })
    await says(report('Done.'))
    await later(3_600_000)
    expect((await app.call(P.owner, 'GET', settingsPath(s.trackerId))).body.item.problem).toBe('credential_refused')
    server.clearFaults()
    await later(3_600_000)
    expect(ours(s, key).at(-1)).toContain('Done.')
    expect((await app.call(P.owner, 'GET', settingsPath(s.trackerId))).body.item.problem).toBeNull()
  })
})

describe('the ticket lets it not do everything', () => {
  test('the comment that changes was deleted: it is not made again, and the report comes', async () => {
    const s = await shop()
    const key = await assigned(s)
    s.jira.removeComment(key, s.jira.commentsOf(key)[0]!.id)
    await says({ plan: [{ text: 'One', state: 'now' }] })
    await later(10 * 60_000)
    expect(ours(s, key)).toEqual([])
    await says(report('Done.'))
    await later(120_000)
    expect(ours(s, key)).toHaveLength(1)
    expect(ours(s, key)[0]).toContain('Done.')
  })

  test('without the right to change its own comments, the first one stays as it is, the page says it, and the report comes', async () => {
    const s = await shop({ without: ['EDIT_OWN_COMMENTS', 'EDIT_ALL_COMMENTS'] })
    const key = await assigned(s)
    await says({ plan: [{ text: 'One', state: 'now' }] })
    await later(10 * 60_000)
    expect(ours(s, key)).toHaveLength(1)
    expect(ours(s, key)[0]).not.toContain('One')
    expect((await app.call(P.owner, 'GET', settingsPath(s.trackerId))).body.item.problem).toBe('comment_refused')
    const asked = server.requests
    await later(3_600_000)
    // and it is not tried for ever
    expect(server.requests - asked).toBeLessThan(5)
    await says(report('Done.'))
    await later(120_000)
    expect(ours(s, key).at(-1)).toContain('Done.')
  })
})

describe('a program that is killed', () => {
  test('after the thread was made and before the news are done: the same news make no second thread', async () => {
    const s = await shop()
    const key = await assigned(s)
    // as after a kill between the two: the news are open again, and nobody holds them
    await w.t.admin`update ticket_agent_news set done_at = null, result = null`
    await w.t.admin`delete from ticket_agent_runs`
    await comment(s, key, ['', s.agent, ' go on'])
    await later(60_000)
    expect(T.at.size).toBeLessThanOrEqual(2)
    expect((await runs()).filter((r) => r.state === 'working')).toHaveLength(1)
  })

  test('while it held the news of a ticket: they are taken by the next one when the hold is over', async () => {
    const s = await shop()
    const key = s.p.addTicket({ title: 'A', by: s.ann })
    s.jira.change(key, { assignee: s.agent, by: s.ann })
    for (const m of s.jira.messages()) await bring(m)
    await w.t.admin`update ticket_agent_news set held_by = '00000000-0000-7000-8000-000000000001', held_until = ${new Date(w.clock.now + 180_000)}`
    await settle()
    expect(await runs()).toEqual([])
    await later(240_000)
    expect(await runs()).toMatchObject([{ state: 'working' }])
  })
})

describe('messages', () => {
  test('twice, late and in another order change nothing', async () => {
    const s = await shop()
    const key = s.p.addTicket({ title: 'A', by: s.ann })
    s.jira.change(key, { assignee: s.agent, by: s.ann })
    s.jira.comment(key, { text: 'First.', by: s.ann })
    const all = s.jira.messages()
    for (const m of [...all].reverse()) await bring(m)
    for (const m of all) await bring(m)
    await settle()
    for (const m of all) await bring(m)
    await settle()
    expect(await runs()).toHaveLength(1)
    expect(T.at.size).toBe(1)
    expect(ours(s, key)).toHaveLength(1)
    // a day later they are too old to begin anything
    await later(3 * 86_400_000)
  })

  test('assigned and taken away again before anybody looked: nothing starts', async () => {
    const s = await shop()
    const key = s.p.addTicket({ title: 'A', by: s.ann })
    s.jira.change(key, { assignee: s.agent, by: s.ann })
    s.jira.change(key, { assignee: s.ann, by: s.ann })
    await settle()
    expect(await runs()).toEqual([])
    expect(ours(s, key)).toEqual([])
  })

  test('with a wrong signature nothing is kept', async () => {
    const s = await shop()
    const key = s.p.addTicket({ title: 'A', by: s.ann })
    s.jira.messages()
    s.jira.change(key, { assignee: s.agent, by: s.ann })
    for (const m of s.jira.messages()) expect((await bring({ ...m, headers: { ...m.headers, 'X-Hub-Signature': `sha256=${'0'.repeat(64)}` } })).status).toBe(401)
    expect(await results()).toEqual([])
  })

  test('a comment that is changed to name it is heard, and one that it took is not taken twice', async () => {
    const s = await shop()
    const key = await assigned(s)
    const id = await comment(s, key, 'It is the VAT.')
    const n = lastThread().told.length
    for (const words of ['It is the VAT. ', 'It is the VAT! ']) {
      s.jira.changeComment(key, id, jiraMention(words, s.agent))
      await settle()
      expect(lastThread().told.slice(n)).toEqual(['It is the VAT. Nexgile Writer'])
    }
  })
})

describe('what a person did', () => {
  test('the work item follows: in progress while it works, in review with the pull request; a status that a person set stays; the assignee stays', async () => {
    const s = await shop()
    const key = s.p.addTicket({ title: 'A', assignee: s.stranger, by: s.ann })
    const mine = await item({}, `${s.address}/browse/${key}`)
    await set(s.trackerId, { owners: { status: 'nexgile' } })
    await later(60_000)
    const [link] = (await w.t.admin`select item_id as id from tracker_links where tracker_id = ${s.trackerId} and external_id = ${s.jira.see(key).id}`) as Array<{ id: string }>
    if (!link) throw new Error('the ticket has no work item')
    const now = async () => (await w.t.admin`select status from work_items where id = ${link.id}`)[0] as { status: string }
    await comment(s, key, ['', s.agent, ' do it'])
    await says({ plan: [{ text: 'One', state: 'now' }] })
    expect((await now()).status).toBe('in_progress')
    expect(s.jira.see(key).assignee).toBe(s.stranger.name)
    await says({ ...report('Done.'), pr: { number: 7, url: `https://github.com/${T.repos.app.name}/pull/7`, state: 'open', checks: 'pending' } as never })
    await later(120_000)
    expect((await now()).status).toBe('in_review')
    expect(s.jira.see(key).assignee).toBe(s.stranger.name)
    const links = await w.t.admin`select kind, ref from work_item_links where item_id = ${link.id}`
    expect(JSON.stringify(links)).toContain('/pull/7')
    // the next round, and a person puts it back while it works
    await comment(s, key, ['', s.agent, ' once more'])
    expect((await now()).status).toBe('in_progress')
    expect((await patch(mine, { status: 'ready' })).status).toBe(200)
    await settle()
    await later(60_000)
    await says({ ...report('Done.'), pr: { number: 7, url: `https://github.com/${T.repos.app.name}/pull/7`, state: 'open', checks: 'passing' } as never })
    await later(120_000)
    expect((await now()).status).toBe('ready')
    expect(s.jira.see(key).status).toBe('To Do')
  })

  test('the organisation writes no comments, or only the report', async () => {
    const s = await shop()
    const path = `/api/v1/orgs/${A}/ticket-starts`
    const { writes } = (await app.call(P.owner, 'GET', path)).body
    expect((await app.call(P.owner, 'PATCH', path, { status: false, questions: false, version: writes.version })).status).toBe(200)
    const key = await assigned(s)
    await says(report('Half.', 'blocked', { text: 'Which?', suggestions: [] }))
    await later(60_000)
    expect(ours(s, key)).toEqual([])
    await says({ running: true, lastReport: undefined })
    await says(report('Done.'))
    await later(120_000)
    expect(ours(s, key)).toHaveLength(1)
    expect(ours(s, key)[0]).toContain('Done.')
    expect(ours(s, key)[0]).toContain('Open in Cowork')
  })

  test('the project is not followed any more, and what is old: nothing of it stays that is not needed', async () => {
    const s = await shop()
    const key = await assigned(s)
    await says(report('The secret plan is done.'))
    await later(120_000)
    await later(31 * 86_400_000)
    await tidy()
    expect(await results()).toEqual([])
    expect((await w.t.admin`select words from ticket_agent_comments where words is not null`) as never as unknown[]).toHaveLength(0)
    P.owner = await w.signIn(P.owner.email)
    expect((await app.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/trackers/${s.trackerId}?copy=delete`)).status).toBeLessThan(300)
    await runRemovals()
    for (const table of ['ticket_agent_runs', 'ticket_agent_comments', 'ticket_agent_projects', 'ticket_agent_news']) expect((await w.t.admin.unsafe(`select count(*)::int as n from ${table}`))[0]!.n).toBe(0)
    void key
  })
})
