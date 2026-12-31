/**
 * A runner that is killed at any moment loses nothing of what it owes and reports nothing twice (CTL-1): a process of its own with three chats
 * (`killed-runner.ts`), killed 30 times, against a platform whose every tenth answer is lost.
 */
import { afterAll, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerSpendRequest } from '@nexgile/platform-client/internal'
import { FakePlatform } from './fake-platform.ts'

const RUNNER = join(import.meta.dir, 'killed-runner.ts')
/** Side by side, each with a folder and a platform of its own. */
const LANES = 3
const KILLS = 10
/** What one call costs at least, where nobody heard how it ended. */
const CERTAIN_AT_MOST = 200
const CHATS = 3

interface Reported { cost: number; purse?: string; payer: string | null; work: string }
const folders: string[] = []
afterAll(() => folders.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

async function lane(): Promise<{ calls: number; counted: number; broken: number; repeated: number; lost: number; doubled: number; wrongPurses: string[]; openLeft: unknown }> {
  const dir = mkdtempSync(join(tmpdir(), 'killed-runner-'))
  folders.push(dir)
  const platform = new FakePlatform(1e12)
  platform.reserve = 200_000
  const calls = new Map<string, { cost: number; certain: number; isCounted: boolean }>()
  const reports = new Map<string, Reported>()
  let [repeated, broken] = [0, 0]
  let finished: { purses: { uses: object; calls: object } } | undefined
  let isCalm = false
  const isUnlucky = () => !isCalm && Math.random() < 0.1
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const body = (await request.json()) as never
      switch (new URL(request.url).pathname) {
        case '/spend':
          if (isUnlucky()) return new Response('', { status: 503 })
          return Response.json(await platform.ask(body as RunnerSpendRequest))
        case '/events':
          for (const event of (body as { events: Array<{ id: string; type: string; data: { costUsd: number; budgetUsd?: number; purse?: string; payer: string | null; work: string } }> }).events) {
            if (event.type !== 'usage.ai_tokens') continue
            const said = { cost: Math.round((event.data.budgetUsd ?? event.data.costUsd) * 1e6), payer: event.data.payer, work: event.data.work, ...(event.data.purse ? { purse: event.data.purse } : {}) }
            // The same report again counts once, and says the same
            if (reports.has(event.id)) { repeated++; expect(said).toEqual(reports.get(event.id)!) }
            reports.set(event.id, said)
          }
          return isUnlucky() ? new Response('', { status: 503 }) : Response.json({ accepted: 1, rejected: [] })
        case '/model': {
          const { id, cost, certain } = body as { id: string; cost: number; certain: number }
          calls.set(id, { cost, certain, isCounted: false })
          return Response.json({})
        }
        case '/counted':
          calls.get((body as { id: string }).id)!.isCounted = true
          return Response.json({})
        case '/broken':
          broken++
          return Response.json({})
        default:
          finished = body
          return Response.json({})
      }
    },
  })
  const start = (mode: string) => Bun.spawn([process.execPath, RUNNER, dir, `http://127.0.0.1:${server.port}`, mode], { stdout: 'pipe', stderr: 'pipe' })
  try {
    for (let kill = 0; kill < KILLS; kill++) {
      const runner = start('run')
      // Every other time also while it starts, before it is ready
      if (kill % 2 === 0) await runner.stdout.getReader().read()
      else await Bun.sleep(Math.random() * 200)
      await Bun.sleep(Math.random() * 500)
      runner.kill('SIGKILL')
      await runner.exited
      expect(runner.signalCode, await new Response(runner.stderr).text()).toBe('SIGKILL')
    }
    isCalm = true
    const last = start('finish')
    expect(await last.exited, await new Response(last.stderr).text()).toBe(0)
  } finally {
    await server.stop(true)
  }

  let [least, most, counted] = [0, KILLS * CHATS * CERTAIN_AT_MOST, 0]
  for (const call of calls.values()) {
    least += call.isCounted ? call.cost : Math.min(call.cost, call.certain)
    most += call.cost
    if (call.isCounted) counted++
  }
  const sum = [...reports.values()].reduce((all, { cost }) => all + cost, 0)
  // What the platform heard from each purse is what the reports of that purse say
  const wrongPurses: string[] = []
  for (const purse of platform.purses.values()) {
    const said = [...reports.values()].filter((report) => report.purse === purse.id)
    const cost = said.reduce((all, one) => all + one.cost, 0)
    if (Math.abs(cost - purse.usedMicrousd - (purse.measuredMicrousd ?? 0)) > said.length) wrongPurses.push(`${purse.id}: ${purse.usedMicrousd} in the purse, ${cost} reported`)
    if (said.some((one) => one.payer !== purse.payer || one.work !== purse.work)) wrongPurses.push(`${purse.id}: somebody else's`)
  }
  return { calls: calls.size, counted, broken, repeated, lost: Math.max(0, least - sum), doubled: Math.max(0, sum - most), wrongPurses, openLeft: { uses: finished!.purses.uses, calls: finished!.purses.calls } }
}

it('30 kills at random moments: nothing is lost, and nothing is reported twice', async () => {
  const lanes = await Promise.all(Array.from({ length: LANES }, lane))
  const sum = (key: 'calls' | 'counted' | 'broken' | 'repeated') => lanes.reduce((all, one) => all + one[key], 0)
  console.info(`${LANES * KILLS} kills, ${sum('calls')} calls to a model (${sum('counted')} counted before a kill), ${sum('broken')} broken turns, ${sum('repeated')} reports sent again`)
  for (const one of lanes) expect({ ...one, calls: 0, counted: 0, broken: 0, repeated: 0 }).toEqual({ calls: 0, counted: 0, broken: 0, repeated: 0, lost: 0, doubled: 0, wrongPurses: [], openLeft: { uses: {}, calls: {} } })
  // The kills met work that was going on. How much of it there is depends on the machine: 400 calls alone, half of it beside other tests
  expect(sum('calls')).toBeGreaterThan(LANES * KILLS * 2)
  expect(sum('broken')).toBeGreaterThan(0)
}, 100_000)
