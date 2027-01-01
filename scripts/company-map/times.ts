/**
 * `bun run map:times` (#2430): how long a question over several sources takes beside its sources. It asks each question of over-the-map.yaml with the right map of Lumina Lamps, as the product does
 * when its agent asks, one after the other, and takes the time in which a source worked from the whole time. The goal of the plan is less than 400 ms for 95 of 100.
 *
 *   --rounds 2     how often each of them is asked. Before that, all are asked once without being counted, because a program is slow when it does something for the first time
 *   --only a,b     these questions
 *   --show a       where the time of this one went, step by step
 *
 * It needs `TEST_DATABASE_URL`, a PostgreSQL of this machine. Everything is made up. The times are those of this machine: compare two runs on the same one, with nothing else at work on it.
 */
import { parseArgs } from 'node:util'
import { ASKERS } from '../../infra/dev/company/questions.ts'
import { askAcross } from '../../apps/platform-api/src/company-map/across/ask.ts'
import { draftEnv } from '../../apps/platform-api/src/company-map/drafting/env.ts'
import { openMeasuredWorld, readOverTheMap } from './world.ts'

/** Something that was waited for, in ms. */
export interface Step { what: string; from: number; to: number }
/** How long at least one of them ran. Two at the same time count once. */
export function together(steps: readonly Step[]): number {
  let [sum, end] = [0, -Infinity]
  for (const { from, to } of steps.toSorted((a, b) => a.from - b.from)) {
    sum += Math.max(0, to - Math.max(from, end))
    end = Math.max(end, to)
  }
  return sum
}
/** The value that so many of 100 do not go over. */
export const within = (values: readonly number[], of100: number): number => values.toSorted((a, b) => a - b)[Math.max(0, Math.ceil((values.length * of100) / 100) - 1)] ?? 0

interface Asked { id: string; whole: number; beside: number; parts: number; begun: number; steps: Step[] }
const SOURCE = 'source: '

export async function measureTimes({ rounds, only, say }: { rounds: number; only?: readonly string[]; say: (line: string) => void }): Promise<Asked[]> {
  const world = await openMeasuredWorld({ way: 'map', model: null })
  const { x, app, people } = world.inside
  const env = draftEnv(app.deps)
  let steps: Step[] = []
  const timed = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    const from = performance.now()
    try { return await work() } finally { steps.push({ what, from, to: performance.now() }) }
  }
  const { db, sessions } = env
  const ofSources: Pick<typeof sessions, 'read' | 'estimate'> = { read: (...given) => timed(`${SOURCE}read`, () => sessions.read(...given)), estimate: (...given) => timed(`${SOURCE}estimate`, () => sessions.estimate(...given)) }
  const watched: typeof env = {
    ...env,
    db: { ...db, withOrg: (org, work, how) => timed(`our database: ${how?.name ?? ''}`, () => db.withOrg(org, work, how)) },
    sessions: Object.assign(Object.create(sessions) as typeof sessions, ofSources),
  }
  const asked: Asked[] = []
  try {
    const all = readOverTheMap().filter(({ id }) => !only || only.includes(id))
    for (let round = 0; round <= rounds; round++) {
      for (const { id, query, row } of all) {
        steps = []
        const begun = performance.now()
        const { question, answer } = await askAcross(watched, {
          orgId: x.A, id: Bun.randomUUIDv7(), userId: people.get(ASKERS[0])!.userId, workspaceId: null, sessionId: null, title: 'How long it takes', question: query, ...(row === 'how_many' && { isForCount: true }),
        }, AbortSignal.timeout(60_000))
        const whole = performance.now() - begun
        if (round === 0) { if (answer === null) say(`${id} has no answer: ${question.message}`); continue }
        asked.push({ id, whole, beside: whole - together(steps.filter(({ what }) => what.startsWith(SOURCE))), parts: question.parts.length, begun, steps })
      }
    }
  } finally {
    sessions.close()
    await world.close()
  }
  return asked
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { rounds: { type: 'string', default: '1' }, only: { type: 'string' }, show: { type: 'string' } } })
  const asked = await measureTimes({ rounds: Number(values.rounds), only: values.only?.split(','), say: console.log })
  const ms = (value: number): string => `${Math.round(value)} ms`
  const beside = asked.map((one) => one.beside)
  const whole = asked.map((one) => one.whole)
  console.log(`\n${asked.length} questions. Beside the sources: half of them less than ${ms(within(beside, 50))}, 95 of 100 less than ${ms(within(beside, 95))}. With the sources: ${ms(within(whole, 50))} and ${ms(within(whole, 95))}.\n`)
  for (const one of asked.toSorted((a, b) => b.beside - a.beside).slice(0, 10)) console.log(`${one.id.padEnd(50)} ${ms(one.beside).padStart(8)} beside the sources, ${ms(one.whole).padStart(8)} with them, ${one.parts} parts`)
  const shown = asked.find(({ id }) => id === values.show)
  for (const { what, from, to } of shown?.steps.toSorted((a, b) => a.from - b.from) ?? []) console.log(`${ms(from - shown!.begun).padStart(8)}  ${ms(to - from).padStart(8)}  ${what}`)
  process.exit(0)
}
