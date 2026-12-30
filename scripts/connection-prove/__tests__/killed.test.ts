/**
 * The real program, stopped and killed at random places (RDY-3). Nothing that a check has made is lost: it takes it away itself, or names it, and the next
 * start takes it away. A proxy stands between it and the copy, so that it also ends when a change is done and nobody has heard so yet.
 */
import { createHash } from 'node:crypto'
import { afterAll, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import { between } from '../../../infra/dev/connection-copies/between.ts'
import { programs } from './program.ts'
import { marksIn } from '../../../infra/dev/connection-copies/marks.ts'
import { answers } from './whoever-sits-there.ts'

const seed = Number(process.env.SEED ?? Math.floor(Math.random() * 1e6))
console.log(`SEED=${seed}`)
/** The place at which run `index` ends: always the same one for the same seed. */
function placeOf(index: number): { system: string; request: number; moment: 'before' | 'after'; place: string } {
  // a later request can come only after a minute, because some systems tell what is new only then
  const [one, other] = createHash('sha256').update(`${seed}/${index}`).digest()
  const [system, request, moment] = [SYSTEMS[index % SYSTEMS.length]!, 3 + (one! % 28), other! % 2 === 0 ? 'before' : 'after'] as const
  return { system, request, moment, place: `SEED=${seed} ${system} at request ${request}, ${moment}` }
}
const SYSTEMS = ['todoist', 'trello', 'slack', 'zendesk', 'clickup', 'discord', 'jira', 'notion', 'confluence', 'linear']
const LANES = 4

interface World { apps: FakeApps; proxy: ReturnType<typeof between>; its: ReturnType<typeof programs> }
const open: World[] = []
async function worldOf(): Promise<World> {
  const apps = await startFakeApps({ port: 0 })
  const world = { apps, proxy: between(apps.url), its: programs() }
  open.push(world)
  return world
}
afterAll(async () => {
  for (const { apps, proxy, its } of open) {
    its.remove()
    proxy.stop()
    await apps.stop()
  }
})
/** Each run in a world of its own lane, some lanes at the same time. */
async function inLanes(count: number, work: (world: World, index: number) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: LANES }, async () => {
    const world = await worldOf()
    for (let index = next++; index < count; index = next++) {
      world.apps.reset()
      world.proxy.rests()
      const from = performance.now()
      await work(world, index)
      if (process.env.SAYS) console.log(`${index}: ${placeOf(index).place}, ${Math.round(performance.now() - from)} ms`)
    }
  }))
}
const argsOf = (system: string, { proxy }: World): string[] => [system, '--with', 'key', '--made-up', proxy.url]

describe('the real program ends at a random place', () => {
  test('20 times with Ctrl+C: it takes away what it has made, or names it', async () => {
    let stopped = 0
    await inLanes(20, async (world, index) => {
      const { system, request, moment, place } = placeOf(index)
      const running = world.its.start(argsOf(system, world))
      await answers(running, system, world.apps)
      world.proxy.does(() => running.stop(), request, moment)
      const code = await running.ended
      const screen = running.read()
      // a short round can be over before anybody hears the key
      expect([place, code]).toEqual([place, screen.includes('Stopping.') ? 130 : 0])
      if (code === 130) stopped++
      const left = marksIn(world.apps, system)
      if (left.length > 0) expect([place, screen]).toEqual([place, expect.stringContaining('Left over there')])
      if (left.length === 0) expect([place, world.its.journals()]).toEqual([place, []])
      for (const file of world.its.journals()) await Bun.file(`${world.its.folder}/journal/${file}`).delete()
    })
    expect(stopped).toBeGreaterThan(14)
  }, 180_000)

  test('50 times with kill -9: the next start takes away what is there, and nothing is there twice', async () => {
    const took: string[] = []
    await inLanes(50, async (world, index) => {
      const { system, request, moment, place } = placeOf(1_000 + index)
      const from = performance.now()
      const running = world.its.start(argsOf(system, world))
      await answers(running, system, world.apps)
      world.proxy.does(() => running.kill(), request, moment)
      await running.ended
      world.proxy.rests()
      const there = marksIn(world.apps, system)
      // some systems show only after a minute what was made: as if somebody comes back the next day
      for (const file of world.its.journals()) {
        const path = `${world.its.folder}/journal/${file}`
        await Bun.write(path, (await Bun.file(path).text()).replaceAll(/"asked": "[^"]*"/g, '"asked": "2026-01-01T00:00:00.000Z"'))
      }
      const again = world.its.start([...argsOf(system, world), '--clean-up'])
      await answers(again, system, world.apps)
      const code = await again.ended
      took.push(`${place}: ${there.length} there, ${Math.round(performance.now() - from)} ms`)
      expect([place, marksIn(world.apps, system), again.read().includes('Left over there') ? again.read() : code, world.its.journals()]).toEqual([place, [], 0, []])
    })
    if (process.env.SAYS) console.log(took.join('\n'))
    // it was killed while something was there, or this says nothing: mostly 25 times, and with an unlucky seed 19 times
    expect(took.filter((one) => !one.includes(' 0 there')).length).toBeGreaterThan(10)
  }, 300_000)
})
