/**
 * Single questions that are broken at a moment of chance (PRV-4, #2479): three people ask, and somewhere between the first byte and the last one something goes wrong. Each of them gets the whole
 * answer, or a sentence and no number, and what is broken is repaired at once. So hundreds of breaks fit into some minutes.
 */
import { numbersFrom, type Asked, type Load } from './load.ts'
import { closedProcesses } from './troubles.ts'
import type { MapWorld } from './world.ts'

/** What goes wrong, and for how long. The answer makes it whole again. */
const BREAKS: ReadonlyArray<readonly [name: string, does: (world: MapWorld, load: Load) => Promise<() => Promise<unknown>>, ms: number]> = [
  ['a source is away', async ({ doors }) => { await doors.becomes('erp', { is: 'shut' }); return () => doors.becomes('erp', { is: 'open' }) }, 300],
  ['a source is gone in the middle of an answer', async ({ doors }) => { await doors.becomes('erp', { is: 'cut', afterBytes: 400 }); return () => doors.becomes('erp', { is: 'open' }) }, 500],
  ['another source is gone in the middle of an answer', async ({ doors }) => { await doors.becomes('crm', { is: 'cut', afterBytes: 700 }); return () => doors.becomes('crm', { is: 'open' }) }, 500],
  ['a source falls asleep', async ({ doors }) => { await doors.becomes('crm', { is: 'asleep' }); return () => doors.becomes('crm', { is: 'open' }) }, 800],
  ['the closed processes are killed', async () => { for (const { pid } of closedProcesses()) try { process.kill(pid, 'SIGKILL') } catch { /* it ended by itself */ } return async () => undefined }, 0],
  ['the connections to the database of the platform are cut', async ({ sql }) => { await sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and application_name is distinct from 'walk'`.catch(() => undefined); return async () => undefined }, 0],
  ['the connections are ended by the source', async ({ sources }) => { await sources.erp`select pg_terminate_backend(pid) from pg_stat_activity where usename like 'lumina_%'`; return async () => undefined }, 0],
  ['a program that answers is killed', async ({ api }) => { await api[0]!.kill(); return () => api[0]!.start() }, 0],
  ['the other program that answers is killed', async ({ api }) => { await api[1]!.kill(); return () => api[1]!.start() }, 0],
  ['the runner of a chat is gone', async (_, load) => { const gone = new AbortController(); const asked = load.chat(gone.signal); await Bun.sleep(150); gone.abort(); await asked; return async () => undefined }, 0],
]

export interface Broken {
  breaks: number
  by: Array<{ what: string; breaks: number; answers: number; sentences: number }>
  /** Half, double and other answers, and none without a sentence. */
  wrong: string[]
}

export async function breakOneByOne(world: MapWorld, load: Load, times: number, log: (line: string) => void): Promise<Broken> {
  const throws = numbersFrom(300)
  const people = world.people
  const by = new Map(BREAKS.map(([what]) => [what, { what, breaks: 0, answers: 0, sentences: 0 }]))
  const wrong: string[] = []
  for (let n = 0; n < times; n++) {
    const [what, does, ms] = BREAKS[n % BREAKS.length]!
    // a source that gave no answer is asked again after half a minute (ACR-9). That time goes by at once here: else the next ones would break nothing
    await world.sql`update data_source_load set away_since = null, tried_at = null where away_since is not null`
    const asked: Array<Promise<Asked>> = [0, 1, 2].map((at) => load.one(people[(n * 3 + at) % people.length]!, 2))
    await Bun.sleep(throws() * 900)
    const whole = await does(world, load)
    await Bun.sleep(ms)
    await whole()
    const tally = by.get(what)!
    tally.breaks += 1
    for (const one of await Promise.all(asked)) {
      const why = load.wrong(one) ?? (one.end === 'lost' ? 'nothing came' : null)
      if (why) wrong.push(`${what}: ${one.by} ${one.what}: ${why}`)
      if (one.end === 'answer' || one.end === 'closed') tally.answers += 1
      else tally.sentences += 1
    }
    if ((n + 1) % 50 === 0) log(`${n + 1} breaks, ${wrong.length} wrong`)
  }
  return { breaks: times, by: [...by.values()], wrong }
}
