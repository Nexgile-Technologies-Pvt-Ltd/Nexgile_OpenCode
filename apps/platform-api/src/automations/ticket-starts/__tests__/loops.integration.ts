/**
 * DOR-7 (#2312): an agent in a ticket never starts itself. 25 tickets in four rounds, so 100 runs, with every trigger on: assigned, mentioned,
 * the label, a new item and another status, and two connections of the organisation that see the same project of Jira.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { add, closed, connect, drain, server } from '../../../trackers/__tests__/trackers-world.ts'
import { started, writerTokens } from '../../../trackers/send/__tests__/send-world.ts'
import { ALL, hookByHand, set } from '../../../trackers/sync/__tests__/sync-world.ts'
import { A, app, automationEvents, change, close, fresh, item, jiraMention, later, open, ours, P, project, report, repository, results, runs, settle, shop, T, w, type Shop } from './world.ts'

setDefaultTimeout(110_000)
beforeAll(async () => {
  await open('loops')
  await fresh()
}, 120_000)
afterAll(close)

/** Another connection of the same organisation follows the same project, in another project of Specs, with a webhook and an agent of its own. */
async function secondConnection(s: Shop): Promise<string> {
  const other = closed
  const twin = await add(await connect('cloud'), s.p.id, other)
  await drain(twin.id)
  await set(twin.id, { on: true })
  await drain(twin.id)
  await started(twin.id, { credential: { token: writerTokens.cloud } })
  s.jira.webhook({ ...(await hookByHand(twin.id)), project: 'SHOP' })
  await repository(T.repos.app.id, other)
  const turned = await change(twin.id, { assigned: true, mentioned: true })
  if (turned.status !== 200) throw new Error(`the second one answered ${turned.status} ${turned.text}`)
  return twin.id
}

describe('never in a circle', () => {
  test('100 runs with every trigger on and two connections that see the same project: one thread for each ticket, at most four comments for each', async () => {
    const s = await shop()
    await secondConnection(s)
    // a label, a new item and another status start automations of Specs too
    const restrictions = { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true }
    for (const [name, trigger] of Object.entries({ Label: { type: 'work_item_labeled', labels: ['build it'] }, New: { type: 'work_item_created' }, Status: { type: 'work_item_status', to: ['in_progress', 'in_review'] } })) {
      const made = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/automations`, { name, trigger, action: { type: 'cloud_task', prompt: 'Build the item', useTriggerWorkItem: true }, restrictions })
      if (made.status !== 201) throw new Error(`the automation answered ${made.status} ${made.text}`)
    }
    await set(s.trackerId, { owners: { ...ALL, status: 'nexgile' } })
    const automations = automationEvents()
    const keys = Array.from({ length: 25 }, (_, i) => s.p.addTicket({ title: `Ticket ${i}`, by: s.ann }))
    for (const key of keys) await item({}, `${s.address}/browse/${key}`)
    await settle(5_000, 20_000)
    for (const key of keys) s.jira.change(key, { assignee: s.agent, labels: ['build-it'], by: s.ann })
    await settle(5_000, 20_000)
    expect(await runs()).toHaveLength(25)
    for (let round = 0; round < 4; round++) {
      for (const thread of T.at.values()) {
        await T.say(thread.outside.id, report('Half.', 'blocked', { text: `What now, in round ${round}?`, suggestions: [] }))
      }
      await settle(5_000, 20_000)
      for (const thread of T.at.values()) await T.say(thread.outside.id, { running: true, lastReport: undefined })
      await settle(5_000, 20_000)
      for (const thread of T.at.values()) await T.say(thread.outside.id, report(`Done with round ${round}.`))
      await later(120_000)
      await automations.run()
      await settle(5_000, 20_000)
      if (round < 3) {
        for (const key of keys) s.jira.comment(key, { text: jiraMention('Once more ', s.agent), by: s.ann })
        await settle(5_000, 20_000)
      }
    }
    await later(3_600_000)
    const all = await runs()
    expect(all).toHaveLength(25)
    const count = (of: unknown[]) => Object.entries(Object.groupBy(of.map(String), (x) => x)).map(([k, v]) => `${v!.length} ${k}`).sort()
    expect(count(all.map((r) => `${r.state} ${r.thread_state} ${r.round}`))).toEqual(['25 ended finished 4'])
    expect(count(await results())).toEqual(['25 assignee: started', '75 comment: went_on'])
    expect(T.at.size).toBe(25)
    // each round: the one that changes, the question, the report
    for (const key of keys) expect(ours(s, key)).toHaveLength(12)
    expect((await results()).filter((r) => r.endsWith(': started') || r.endsWith(': went_on'))).toHaveLength(100)
    expect((await w.t.admin`select count(*)::int as n from cowork_threads`)[0]!.n).toBe(25)
    // the label was put on once in each ticket, and nothing that the agent did put it on again
    expect((await w.t.admin`select count(*)::int as n from work_item_label_starts`)[0]!.n).toBe(25)
    // and when nothing happens any more, nothing is written any more
    const [writes, seen] = [s.jira.writes.length, server.requests]
    await later(3_600_000)
    expect(s.jira.writes.length).toBe(writes)
    expect(server.requests - seen).toBeLessThan(10)
    automations.stop()
  }, 120_000)
})
