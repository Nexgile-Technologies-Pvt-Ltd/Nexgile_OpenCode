/**
 * How many programs can follow runs at one copy of the Runtime (OPN-2), and what they cost it:
 *
 *   BUN_CONFIG_MAX_HTTP_REQUESTS=4000 TEST_DATABASE_URL=postgres://… bun run scripts/measure-programs.ts [streams] [seconds]
 *
 * It starts the program as a process of its own. Four of five streams follow one run each that waits for a person, the others follow all runs of their key. Then runs start and
 * end for half a minute. It prints the memory before and during that, how long an event needs to a stream, and what is missing or came twice.
 */
import { readFileSync } from 'node:fs'
import type { Program } from '../src/program.ts'
import { addKey, call, type TestCaller } from '../src/__tests__/callers.ts'
import { doubles, EventReader } from '../src/__tests__/event-reader.ts'
import { activate } from '../src/__tests__/orders.ts'
import { killProcess, startProcess } from '../src/__tests__/own-process.ts'
import { callingWorld, FOLLOWS, STARTS, TWO_WORKFLOWS } from '../src/__tests__/programs-world.ts'
import { until } from '../src/__tests__/test-runs.ts'

const [streams = 2_000, seconds = 30] = process.argv.slice(2).map(Number)
// the streams are read in this process, and Bun has 256 requests on their way at most when nobody says more
if (Number(process.env.BUN_CONFIG_MAX_HTTP_REQUESTS ?? 256) < streams * 1.5) throw new Error(`Set BUN_CONFIG_MAX_HTTP_REQUESTS to ${streams * 2}`)
/** So many streams a key may have open is in `src/http/event-streams.ts`. */
const PER_KEY = 400
const quantile = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0
const megabytes = (n: number): string => `${n.toFixed(0)} MB`

const say = (what: string): void => console.error(`${(performance.now() / 1_000).toFixed(0)} s: ${what}`)

const w = await callingWorld()
try {
  const first = await w.t.start({ fetch: undefined })
  await activate(first, TWO_WORKFLOWS)
  const keys: TestCaller[] = []
  while (keys.length < Math.ceil(streams / PER_KEY)) keys.push(await addKey(first, 'finance', 'operator'))
  await first.stop()
  const program = await startProcess(w.t, w.text)
  const memory = (): number => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${program.child.pid}/status`, 'utf8'))![1]) / 1024
  const start = async (key: TestCaller, workflow: string, order: string): Promise<string> => (await call({ url: program.url } as Program, key, 'POST', STARTS(workflow), { input: { order } })).body.runId

  const ofRuns = Math.floor(streams * 0.8)
  const waiting: Array<{ run: string; key: TestCaller }> = []
  await Promise.all(Array.from({ length: 20 }, async (_, worker) => {
    for (let n = worker; n < ofRuns; n += 20) {
      const key = keys[n % keys.length]!
      waiting.push({ run: await start(key, 'asks', `waits ${n}`), key })
    }
  }))
  await until('all of them wait for a person', async () => Number((await w.t.owner`select count(*) from questions where state = 'open'`)[0].count) === ofRuns, 60_000)
  say(`${ofRuns} runs wait`)
  await Bun.sleep(3_000)
  const before = memory()
  const one = waiting.map(({ run, key }) => new EventReader(() => program, key, `/api/v1/areas/finance/runs/${run}/events`))
  const all = Array.from({ length: streams - ofRuns }, (_, n) => new EventReader(() => program, keys[n % keys.length]!, FOLLOWS))
  const opened = (await Promise.all([...one, ...all].map((reader) => reader.open()))).filter((status) => status === 200).length
  say(`${opened} streams are open`)
  await until('each has seen where its run waits', () => one.every((reader) => reader.types().includes('run.waits')), 60_000)
  say('each has seen what was there')
  const open = memory()
  let most = open
  const looking = setInterval(() => (most = Math.max(most, memory())), 250)

  const began = performance.now()
  const started = new Map<TestCaller, string[]>(keys.map((key) => [key, []]))
  for (let n = 0; performance.now() < began + seconds * 1_000; n++) {
    const key = keys[n % keys.length]!
    started.get(key)!.push(await start(key, 'returns', `goes on ${n}`))
    await Bun.sleep(200)
  }
  const ends = (reader: EventReader): string[] => reader.events.filter(({ type }) => type === 'run.done').map(({ data }) => data.run as string)
  say('the last run has started')
  const mine = all.map((reader, n) => ({ reader, runs: started.get(keys[n % keys.length]!)! }))
  await until('each has all', () => mine.every(({ reader, runs }) => ends(reader).length >= runs.length), 60_000)
  clearInterval(looking)
  const took = all.flatMap((reader) => reader.events.filter(({ type }) => type === 'run.done').map(({ heardAt, data }) => heardAt - Date.parse(data.at)))
  console.log(JSON.stringify({
    streams: opened, 'of one run': one.length, 'of all runs of a key': all.length, before: megabytes(before), 'with the streams': megabytes(open), 'at most': megabytes(most), more: megabytes(most - before),
    'runs in that time': [...started.values()].flat().length, 'from the event to the stream, middle': `${quantile(took, 0.5)} ms`, '95 of 100': `${quantile(took, 0.95)} ms`,
    'seen by nobody': mine.reduce((sum, { reader, runs }) => sum + runs.filter((run) => !ends(reader).includes(run)).length, 0), 'came twice': [...one, ...all].reduce((sum, { events }) => sum + doubles(events).length, 0),
  }, null, 2))
  for (const reader of [...one, ...all]) reader.close()
  await killProcess(program, 'SIGTERM')
} finally {
  await w.t.drop()
  await w.receiver.stop()
}
