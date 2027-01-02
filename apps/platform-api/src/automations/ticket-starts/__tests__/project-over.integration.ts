/**
 * #2548: the agents in the tickets of a project whose system was switched off (RPL-9), or that is archived: they stop within a moment and say why in the ticket, once;
 * the work item stays as it was; nothing that was said in a ticket just before, or is said after it, starts anything; and another project that follows the same
 * tickets notices nothing. Opened again, a mention has the agent go on.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { createJobQueue } from '@nexgile/db'
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../../specs/activity.ts'
import { closed as other, server } from '../../../trackers/__tests__/trackers-world.ts'
import { set } from '../../../trackers/sync/__tests__/sync-world.ts'
import { endTicketRunsWithProject, TICKET_PROJECT_SUBSCRIBER } from '../with-project.ts'
import { A, agents, app, assign, bringAll, capture, close, comment, fresh, item, jiraText, later, open, ours, P, project, report, results, runs, says, secondConnection, settle, shop, T, w, type Shop } from './world.ts'

setDefaultTimeout(60_000)
let unwatch: () => void
beforeAll(async () => {
  await open('project-over')
  unwatch = endTicketRunsWithProject({ db: w.t.db, now: () => w.clock.now, logger: capture.logger })
}, 120_000)
afterAll(async () => {
  unwatch?.()
  await close()
})
let openAgain: (() => Promise<void>) | null = null
beforeEach(fresh)
afterEach(async () => {
  await openAgain?.()
  openAgain = null
  server.clearFaults()
  await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
})

/** The worker brings what happened to the project. */
async function heard(): Promise<number> {
  const registry = new JobRegistry()
  registerSpecsActivityJobs(registry)
  const kind = specsActivityJobKind(TICKET_PROJECT_SUBSCRIBER)
  const queue = createJobQueue(w.t.db)
  await w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = ${kind} and status = 'queued'`
  const jobs = await queue.claim('project-over', [kind], 100, 60)
  for (const job of jobs) {
    await registry.get(job.kind)!.handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: 1, maxAttempts: 5, log: capture.logger, signal: new AbortController().signal, queue, db: w.t.db, now: () => new Date(w.clock.now) })
    await queue.complete(job.id, 'project-over')
  }
  return jobs.length
}

const ok = async (answer: Promise<{ status: number; text: string; body: Record<string, any> }>) => {
  const { status, text, body } = await answer
  expect(status, text).toBeLessThan(300)
  return body
}
/** Closes and opens the system of `project` as an Owner does it in the application. */
async function closing() {
  const at = `/api/v1/orgs/${A}/spec-projects`
  const { id } = await ok(app.call(P.owner, 'POST', at, { name: 'New shop', key: `N${crypto.randomUUID().slice(0, 5).toUpperCase().replace(/\d/g, 'X')}`, visibility: 'organisation' }))
  const plan = `${at}/${id}/parity/${(await ok(app.call(P.owner, 'POST', `${at}/${id}/parity`, { name: 'Old to new', old: { projectId: project } }))).id}/closing`
  await ok(app.call(P.owner, 'POST', plan))
  const version = async () => (await ok(app.call(P.owner, 'GET', plan))).list.version as number
  const reopen = async () => void (await ok(app.call(P.owner, 'POST', `${plan}/reopen`, { version: await version() })))
  return {
    close: async () => {
      await ok(app.call(P.owner, 'POST', `${plan}/close`, { version: await version(), on: '2026-06-01', reason: 'The new one runs' }))
      openAgain = async () => void (await w.t.admin`delete from parity_plans where project_id = ${id}`)
    },
    reopen,
  }
}

const given = async (s: Shop, title = 'The total is wrong') => {
  const key = s.p.addTicket({ title, text: jiraText('Rounding.'), by: s.ann })
  await assign(s, key, s.agent)
  return key
}
const pr = { number: 7, url: 'https://github.com/made-up/app/pull/7', state: 'open', checks: 'pending' } as never
const states = async () => (await runs()).map((r) => [r.state, r.ended_as, r.thread_state])
const stops = () => T.runner.calls.filter((c: { channel: string }) => c.channel === 'threads:stopThread').length

test('the system is switched off while one works and one waits for an answer: both stop and say why, once; the work item stays; opened again a mention goes on', async () => {
  const s = await shop()
  const key = s.p.addTicket({ title: 'Rounding', by: s.ann })
  await item({}, `${s.address}/browse/${key}`)
  await set(s.trackerId, { owners: { status: 'nexgile' } })
  await later(60_000)
  const [{ id: mine }] = (await w.t.admin`select item_id as id from tracker_links where tracker_id = ${s.trackerId} and external_id = ${s.jira.see(key).id}`) as [{ id: string }]
  const stored = async () => (await w.t.admin`select i.*, (select count(*)::int from work_item_links l where l.item_id = i.id) as links from work_items i where i.id = ${mine}`)[0]
  await assign(s, key, s.agent)
  await says({ plan: [{ text: 'One', state: 'now' }] })
  const works = [...T.at.values()].at(-1)!
  const asks = await given(s, 'Which one?')
  await says(report('Half.', 'blocked', { text: 'Which?', suggestions: [] }))
  await later(60_000)
  expect((await runs()).map((r) => r.thread_state)).toEqual(['working', 'needs_you'])

  const { close: closes, reopen } = await closing()
  // opened again before anybody looked: both go on
  await closes()
  await reopen()
  expect(await heard()).toBeGreaterThan(0)
  expect((await runs()).map((r) => r.state)).toEqual(['working', 'working'])

  await closes()
  const was = await stored()
  expect(was).toMatchObject({ status: 'in_progress' })
  const told = stops()
  // news of the thread come before anybody looked: they do not reach the work item
  await says({ ...report('Done.'), pr }, works)
  await later(5_000)
  expect(await stored()).toEqual(was)
  await says({ running: true, lastReport: undefined }, works)
  await heard()
  await later(120_000)
  expect(await states()).toEqual([['ended', 'system_off', 'stopped'], ['ended', 'system_off', 'stopped']])
  expect(stops()).toBe(told + 2)
  for (const k of [key, asks]) expect(ours(s, k)[0]).toContain('I stopped, because the system of this project was switched off in Nexgile.')
  expect((await w.t.admin`select error_message, stopped_by from cowork_threads limit 1`)[0]).toEqual({ error_message: 'The system of the ticket’s project was switched off.', stopped_by: P.owner.userId })
  // what comes after it changes nothing, in Nexgile and in the ticket
  const said = [ours(s, key), ours(s, asks)]
  await says({ ...report('Done.'), pr }, works)
  await comment(s, asks, 'The second one')
  await comment(s, key, ['', s.agent, ' go on'])
  await given(s, 'A new one')
  await later(3_600_000)
  expect([ours(s, key), ours(s, asks)]).toEqual(said)
  expect(await runs()).toHaveLength(2)
  expect(await stored()).toEqual(was)

  await reopen()
  await heard()
  await comment(s, key, ['', s.agent, ' go on now'])
  expect((await runs()).map((r) => [r.state, r.round])).toEqual([['working', 2], ['ended', 1]])
  await later(60_000)
  expect(await stored()).toMatchObject({ status: 'in_progress' })
})

test('a ticket that was given to it just before, and one that is looked at while the system is switched off: nothing starts, and nothing is written', async () => {
  const s = await shop()
  const key = s.p.addTicket({ title: 'Early', by: s.ann })
  await settle()
  s.jira.change(key, { assignee: s.agent, by: s.ann })
  // the webhook was heard, and nobody has looked at the ticket yet
  await bringAll()
  openAgain = await switchOff(w.t.admin, A, project)
  await later(120_000)
  expect([await runs(), ours(s, key)]).toEqual([[], []])
  expect(await results()).toEqual(['assignee: gone'])
  await openAgain()
  openAgain = null

  // the moment after the ticket was read: the closing is there when the thread is made
  const late = s.p.addTicket({ title: 'Late', by: s.ann })
  await settle()
  const asked = Object.getOwnPropertyDescriptor(agents, 'comments')!
  let off: Promise<() => Promise<void>> | null = null
  Object.defineProperty(agents, 'comments', { configurable: true, get: () => ((off ??= switchOff(w.t.admin, A, project)), true) })
  try {
    await assign(s, late, s.agent)
  } finally {
    Object.defineProperty(agents, 'comments', asked)
  }
  openAgain = await off!
  await later(120_000)
  expect([await runs(), ours(s, late)]).toEqual([[], []])
  expect((await results()).at(-1)).toBe('assignee: off')
  expect((await w.t.admin`select count(*)::int as n from cowork_threads`)[0]!.n).toBe(0)
})

test('the project is archived: they stop, and say that; another project that follows the same tickets goes on, and begins its own', async () => {
  const s = await shop()
  const key = await given(s)
  const twin = await secondConnection(s)
  // who asks may give it work there too
  await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${other}, ${P.editor.userId}, 'editor') on conflict (project_id, user_id) do update set role = 'editor'`
  expect((await app.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${project}`)).status).toBeLessThan(300)
  await heard()
  await later(60_000)
  expect(await states()).toEqual([['ended', 'archived', 'stopped']])
  expect(ours(s, key)[0]).toContain('I stopped, because this project was archived in Nexgile.')
  await comment(s, key, ['', s.agent, ' go on'])
  await later(60_000)
  const all = await runs()
  expect(all.map((r) => [r.state, r.ended_as, r.tracker_id === twin])).toEqual([['ended', 'archived', false], ['working', null, true]])
  // closing the first one again reaches nothing of the second
  await heard()
  expect((await runs()).map((r) => r.state)).toEqual(['ended', 'working'])
})
