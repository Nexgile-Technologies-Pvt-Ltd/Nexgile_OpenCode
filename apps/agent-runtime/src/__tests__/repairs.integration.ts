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
import { deliveriesWith, deliveryIn, hasOwnBenches } from './delivery-desk.ts'
import { DONE, filesOfPackage, RepairDesk, repairs, REQUEST, shell, steps, uses } from './repair-desk.ts'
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
    desk = new RepairDesk()
    t = await createInstallation(desk.settingsWith())
    program = await t.start({ fetch: desk.world.fetch, env: { ...t.env, ...desk.env }, benches: desk.benches.keeper, clock: { ...systemClock, now: () => new Date(Date.now() + later) } })
    await deliveryIn(program, filesOfPackage('small-repair'))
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

  test('it repairs an issue, asks before it opens the pull request, repairs a red check, and gives the address', async () => {
    desk.world.script = steps(shell('git log --oneline | head -3; ls'), ...repairs('shop', '1.2'), uses('open_pull_request', REQUEST), uses('read_checks'), ...repairs(), uses('push'), uses('read_checks'), DONE)
    const run = await repair()
    const asked = await runs.approval(run, who.sam)
    console.log(JSON.stringify(asked, null, 1).slice(0, 6000))
    console.log((await runs.decide(asked.id, who.sam, 'yes')))
    const ended = await runs.ended(run)
    console.log(JSON.stringify(ended, null, 1).slice(0, 3000))
    console.log(desk.world.heard.at(-1)!.answers.join('\n-----\n'))
    console.log(desk.git.log.join('\n'), desk.byBox)
  })
})
