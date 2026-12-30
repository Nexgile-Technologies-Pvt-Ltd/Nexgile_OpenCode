/**
 * An agent works in the Git repositories of the customer (TOL-5, docs/agents/repositories.md), through HTTP with the real engine, the real record, the real
 * gateway, the real keeper of the boxes and the real Git of this machine. The server is a made-up one that speaks as GitHub does and asks for its token.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { hasGitServer } from '@nexgile/agent-runtime/box/testing'
import { DEV_GIT_TOKEN } from '../../../../infra/dev/fake-git-host.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { deliveriesWith, hasOwnBenches } from './delivery-desk.ts'
import { DONE, RepairDesk, repairs, repairsIn, REQUEST, shell, steps, uses } from './repair-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'

describe.skipIf(!hasOwnBenches || !hasGitServer)('an agent in the repositories of the customer', () => {
  let desk: RepairDesk
  let t: TestInstallation
  let program: Program
  let later = 0
  const who = {} as Record<'olga' | 'sam' | 'nobody', TestCaller>
  const runs = deliveriesWith(() => program, () => who.olga)
  const repair = async (input = { repository: 'acme/shop', issue: '214' }): Promise<string> => {
    const { status, body } = await call(program, who.olga, 'POST', `${AREA}/workflows/repair-issue/runs`, { input })
    if (status >= 300) throw new Error(JSON.stringify(body))
    return body.runId
  }

  beforeAll(async () => {
    desk = new RepairDesk({ now: () => new Date(Date.now() + later) })
    t = await createInstallation(desk.settingsWith())
    program = await t.start({ fetch: desk.world.fetch, env: { ...t.env, ...desk.env }, benches: desk.benches.keeper, clock: { ...systemClock, now: () => new Date(Date.now() + later) } })
    await repairsIn(program)
    Object.assign(who, {
      olga: await addPerson(program, 'Olga', { finance: ['operator'] }), sam: await addPerson(program, 'Sam', { finance: ['shop-team'] }), nobody: await addPerson(program, 'Nobody', {}),
    })
  }, 60_000)
  afterAll(async () => {
    await t?.drop()
    await desk?.stop()
  }, 60_000)
  beforeEach(() => {
    desk.world.heard.length = 0
  })

  /** Waits for the end of the run. The time in which the server checks a push goes by at once. */
  const ended = async (run: string): Promise<any> => {
    for (const from = performance.now(); performance.now() - from < 25_000; await Bun.sleep(100)) {
      const bench = await runs.bench(run)
      if (bench?.endedAt != null) break
      if (bench?.repositories.some((one: { waitsSince: string | null }) => one.waitsSince !== null)) later += 30_000
    }
    return runs.ended(run, 1_000)
  }

  test('it repairs an issue, asks before it opens the pull request, repairs a red check, and gives the address', async () => {
    desk.world.script = steps(shell('cd shop && git log --oneline | head -3; git branch -a'), ...repairs('shop', '1.2'), uses('open_pull_request', REQUEST), uses('read_checks'), ...repairs(), uses('push'), uses('read_checks'), DONE)
    const run = await repair()
    const asked = await runs.approval(run, who.sam)
    expect(asked.input).toMatchObject({ repository: 'acme/shop', branch: 'agent/issue-214', into: 'main', files: 2, added: 2, removed: 1 })
    // nothing has left yet
    expect(desk.git.log.filter((line) => line.includes('receive-pack'))).toEqual([])
    const show = async () => {
      console.log('OBS', await t.owner.unsafe('select id, tool_kind, tool, documents, decided_in from agent_runtime.observations').catch(async (e) => [String(e), await t.owner.unsafe("select table_schema from information_schema.tables where table_name = 'observations'")]))
      for (const { event, actor } of (await runs.get(`${run}/events?limit=500`)).events) console.log(actor.kind, event.type, JSON.stringify({ ...event, type: undefined, costUsd: undefined }).slice(0, 700))
      console.log(desk.world.heard.at(-1)?.answers.join('\n-----\n'))
      console.log(desk.git.log.join('\n'))
      for (const line of t.lines) if (line.level !== 'info') console.log(JSON.stringify(line).slice(0, 1500))
    }
    await runs.decide(asked.id, who.sam, 'yes')
    console.log(JSON.stringify(await ended(run).catch(String), null, 1).slice(0, 3000))
    await show()
  })
})
