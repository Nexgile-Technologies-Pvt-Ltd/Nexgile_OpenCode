/**
 * AUT-7 with MCH-2: a thread that works for the goal of its workstream on a machine of its own, with the real runner on both sides. It cannot ask the
 * goal for money itself: the workspace gives it more in time. With the week's money used it waits, and it goes on when a person gives the goal more.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { waitsForBudget } from '@nexgile/shared/threads/state'
import type { GoalInput, GoalView } from '@nexgile/shared/threads/goals'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { ThreadMachinesWorld, threadMachinesSkip } from '../src/__tests__/helpers/thread-machines-world.ts'

if (threadMachinesSkip) console.log(`thread-machines-goal.integration.test: skipped, ${threadMachinesSkip}`)

const TITLE = 'Two tests side by side'
/** Each answer of the model costs one cent, so the thread wants 90 cents. */
const STEPS = 90
const GOAL: GoalInput = { title: 'Under 60 seconds', measure: { kind: 'command', command: 'echo 97' }, unit: 's', way: 'under', target: 60, every: 'day', at: '08:00', timeZone: 'UTC', weeklyUsd: 0.5 }

/** What the coordinator does in the first round. */
function startsOne(body: unknown): FakeTurn {
  const name = offeredToolName(body, /start_thread$/)
  if (!name || lastMessageRole(body) !== 'user') return { content: 'One thread works for it.' }
  return { toolCalls: [{ name, arguments: { title: TITLE, task: 'Bring the tests side by side.' } }] }
}

/** The thread does one step after the other, and goes on where it stopped. */
function works(body: unknown): FakeTurn | undefined {
  const [bash, report] = [offeredToolName(body, /^bash$/i), offeredToolName(body, /report_to_project$/)]
  if (!bash || !report) return undefined
  const text = allMessagesText(body)
  if (/Report recorded/.test(text)) return { content: 'All done.' }
  const next = [...text.matchAll(/did step (\d+)\b/g)].length
  return { toolCalls: [next < STEPS ? { name: bash, arguments: { command: `echo "did step $((${next}))"` } } : { name: report, arguments: { outcome: 'finished', summary: 'Done with the money of the goal.', did: 'All steps' } }] }
}

describe.skipIf(!!threadMachinesSkip)('a goal and a thread on a machine of its own', () => {
  let world: ThreadMachinesWorld
  const call = <T>(channel: string, ...args: unknown[]): Promise<T> => world.olivia.invoke<T>(channel, world.workspace, world.project.slug, ...args)
  const goal = () => call<GoalView>('threads:getGoal')

  beforeAll(async () => {
    world = await ThreadMachinesWorld.start({
      price: { input: 1_000, output: 0 },
      respond: body => (/Round 1 of the goal/.test(lastUserText(body)) ? startsOne(body) : works(body)),
    })
    world.home.platform.setHeartbeatAnswer({ enabledFeatures: ['cloud.workstream_goal'] })
    await world.settings({ worksOn: { own: true } })
  }, 120_000)
  afterAll(async () => { await world?.stop() }, 60_000)

  it('spends no more than the week has, waits there, and goes on when the goal has more', async () => {
    for (const end = Date.now() + 30_000; ;) {
      const refused = await call('threads:setGoal', GOAL, null).then(() => null, (error: Error) => error)
      if (!refused) break
      // The switch comes with the next heartbeat
      if (Date.now() > end) throw refused
      await Bun.sleep(500)
    }
    // It stops for a moment at the end of each part too, until the workspace gives it the next one
    const waiting = await world.until(TITLE, async th => waitsForBudget(th) && (await goal()).spentUsd > 0.45, 'it waits for the money of the week', 90_000)
    expect(waiting.machine?.since).toBeTruthy()
    await Bun.sleep(3_000)
    const { spentUsd, file } = await goal()
    // The last step was paid for when the money ended
    expect(spentUsd).toBeLessThan(0.5 + 0.03)
    expect(waitsForBudget((await world.thread(TITLE))!)).toBe(true)

    await call('threads:setGoal', { ...GOAL, weeklyUsd: 5 }, file!.goal.version)
    const done = await world.until(TITLE, th => !!th.lastReport && !th.running, 'the report', 120_000)
    expect(done.lastReport!.report.summary).toBe('Done with the money of the goal.')
    const messages = await world.messages(done.sessionId!)
    const steps = messages.flatMap(message => /^did step (\d+)/m.exec(message.toolResult ?? '')?.[1] ?? [])
    expect(steps).toEqual(Array.from({ length: STEPS }, (_, i) => `${i}`))
  }, 240_000)
})
