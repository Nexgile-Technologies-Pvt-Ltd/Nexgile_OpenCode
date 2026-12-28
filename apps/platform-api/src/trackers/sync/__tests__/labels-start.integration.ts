/**
 * CWK-6 (#1920) against PostgreSQL and the made-up Jira: a label that comes from a ticket starts the coding agent only for a member
 * whose account of the tracker is linked. Who put it on is known from the message of the webhook, never from the ticket, so without
 * one nothing starts either; and the labels that a ticket has when it is taken over start nothing.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import type { JiraPerson } from '../../../../test/fakes/fake-jira.ts'
import { automationsEnvOf } from '../../../automations/routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../../../automations/triggers/index.ts'
import { EVENT_JOB } from '../../../automations/triggers/queue.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../../specs/activity.ts'
import { A, add, app, capture, clear, closeWorld, cloud, connect, drain, openWorld, P, project, w } from '../../__tests__/trackers-world.ts'
import { savePeople } from '../store.ts'
import { ALL, bring, clearItems, hookByHand, item, read, set, settleAll, untilRead } from './sync-world.ts'

setDefaultTimeout(60_000)
let stop: () => void = () => undefined
beforeAll(async () => {
  await openWorld('klabels')
  stop = startAutomationTriggers({ db: w.t.db, logger: capture.logger, bus: null })
}, 120_000)
afterAll(async () => {
  stop()
  await closeWorld()
})
beforeEach(async () => {
  await clear()
  await clearItems()
  await w.t.admin`delete from automations`
})

const registry = new JobRegistry()
registerSpecsActivityJobs(registry)
registerAutomationJobs(registry, () => automationsEnvOf(w.deps))

/** The events of the work items reach the automations, as the worker brings them. */
async function events(): Promise<void> {
  const queue = createJobQueue(w.t.db)
  const kinds = [specsActivityJobKind('automations'), EVENT_JOB]
  for (;;) {
    await w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = any(${`{${kinds.join(',')}}`}::text[]) and status = 'queued'`
    const jobs = await queue.claim('labels', kinds, 100, 60)
    if (jobs.length === 0) return
    for (const job of jobs) {
      await registry.get(job.kind)!.handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: 1, maxAttempts: 5, log: capture.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) })
      await queue.complete(job.id, 'labels')
    }
  }
}

/** A ticket with a work item that lacks nothing but the project's repository, so that a start that may be is known by that. */
async function told(o: { hook?: boolean; labels?: string[] } = {}) {
  const jira = cloud.project('SHOP', 'Web shop')
  const ticket = jira.addTicket({ title: 'Show the returns' })
  if (o.labels) cloud.change(ticket, { labels: o.labels })
  const { id, address } = await add(await connect(), jira.id)
  await drain(id)
  const key = await item({ description: { acceptance: ['The list shows each return.'] } }, `https://fabrikam.atlassian.net/browse/${ticket}`)
  const made = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/automations`, {
    name: 'Build it',
    trigger: { type: 'work_item_labeled', labels: ['build it'] },
    action: { type: 'cloud_task', prompt: 'Build the item', useTriggerWorkItem: true },
    restrictions: { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true },
  })
  if (made.status !== 201) throw new Error(`the automation answered ${made.status} ${made.text}`)
  await set(id, { on: true, owners: ALL })
  await drain(id)
  await settleAll()
  if (o.hook !== false) cloud.webhook({ ...(await hookByHand(id)), project: 'SHOP' })
  cloud.messages()
  return { id, key, ticket, address }
}
const link = (address: string, who: JiraPerson, userId: string) => w.t.db.withOrg(A, (tx) => savePeople(tx, address, [{ accountId: who.accountId, name: who.name, userId }], P.owner.userId, new Date(w.clock.now)))
/** Somebody changes the labels in Jira, and Jira tells. */
async function label(ticket: string, labels: string[], by: JiraPerson): Promise<void> {
  cloud.change(ticket, { labels, by })
  for (const m of cloud.messages()) expect((await bring(m)).status).toBe(202)
  await settleAll()
  await events()
}
const starts = async () => (await w.t.admin`select state, reason, label, asked_by as "askedBy", asked_in as "askedIn", details from work_item_label_starts order by asked_at, id`) as Array<{ state: string; reason: string; label: string; askedBy: string | null; askedIn: string | null; details: { missing?: Array<{ what: string; names: string[] }> } }>
const said = async (key: string) => (await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/work-items/${key}/comments?limit=50`)).body.items.map((c: { body: string }) => c.body) as string[]

test('a linked editor puts the label on in Jira: their start is looked at like one from here, and the label stays, since Jira sets it', async () => {
  const { address, ticket, key } = await told()
  const ann = cloud.person('Ann Editor', 'ann@fabrikam.test', { editor: true })
  await link(address, ann, P.editor.userId)
  await label(ticket, ['law', 'Build-It'], ann)
  expect(await starts()).toEqual([{ state: 'refused', reason: 'not_ready', label: 'Build-It', askedBy: P.editor.userId, askedIn: 'jira_cloud', details: { missing: [{ what: 'repository', names: [] }] } }])
  expect((await read(key)).labels.map((l) => l.name).sort()).toEqual(['Build-It', 'law'])
  const [comment, ...more] = await said(key)
  expect(more).toEqual([])
  expect(comment).toContain('The project has no repository.')
  expect(comment).toContain('take the label off in Jira and put it on once more')
  // another change of the ticket starts nothing more, as long as the label stays on
  await label(ticket, ['law', 'Build-It', 'later'], ann)
  expect(await starts()).toHaveLength(1)
  // off and on again: once more
  await label(ticket, ['law'], ann)
  await label(ticket, ['law', 'build_it'], ann)
  expect((await starts()).map((s) => s.label)).toEqual(['Build-It', 'build_it'])
})

test('an account that nobody is linked to, and a linked viewer: nothing starts, and the item says why', async () => {
  const { address, ticket, key } = await told()
  const stranger = cloud.person('A Stranger', 'stranger@elsewhere.test', { editor: true })
  await label(ticket, ['build-it'], stranger)
  expect((await starts()).map((s) => [s.state, s.reason, s.askedBy, s.askedIn])).toEqual([['refused', 'not_linked', null, 'jira_cloud']])
  expect((await said(key))[0]).toContain('nobody of the project is linked to the account in Jira that put it on')

  const vic = cloud.person('Vic Viewer', 'vic@fabrikam.test', { editor: true })
  await link(address, vic, P.viewer.userId)
  await label(ticket, [], stranger)
  await label(ticket, ['build-it'], vic)
  expect((await starts()).map((s) => [s.state, s.reason, s.askedBy])).toEqual([['refused', 'not_linked', null], ['refused', 'not_allowed', P.viewer.userId]])
})

test('without a webhook nobody knows who put it on; a label that the ticket had when it was taken over starts nothing', async () => {
  const { id, ticket, key } = await told({ hook: false, labels: ['build-it'] })
  await events()
  expect((await read(key)).labels.map((l) => l.name)).toEqual(['build-it'])
  // it is on the ticket for long: nobody put it on now, and nobody is told anything
  expect([await starts(), await said(key)]).toEqual([[], []])
  cloud.change(ticket, { labels: [] })
  await untilRead(id)
  await settleAll()
  cloud.change(ticket, { labels: ['build-it'] })
  await untilRead(id)
  await settleAll()
  await events()
  expect((await starts()).map((s) => [s.state, s.reason])).toEqual([['refused', 'not_known']])
  expect((await said(key)).at(-1)).toContain('Jira did not say who put it on')
})

test('the message may come twice, or after the ticket was read: who put it on is kept for the label it is about, and once', async () => {
  const { address, ticket } = await told()
  const ann = cloud.person('Ann Editor', 'ann@fabrikam.test', { editor: true })
  await link(address, ann, P.editor.userId)
  cloud.change(ticket, { labels: ['build-it'], by: ann })
  const messages = cloud.messages()
  for (const m of [...messages, ...messages]) expect((await bring(m)).status).toBe(202)
  await settleAll()
  await events()
  expect((await starts()).map((s) => [s.reason, s.askedBy])).toEqual([['not_ready', P.editor.userId]])
  // the account's name is not kept once the label is here
  const [pair] = (await w.t.admin`select labeled_by as by from tracker_links`) as Array<{ by: Record<string, unknown> }>
  expect(Object.keys(pair!.by).length).toBeLessThanOrEqual(1)
})
