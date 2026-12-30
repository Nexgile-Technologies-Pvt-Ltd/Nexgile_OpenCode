/**
 * Plays the scenarios of Studio against the local stack and writes what was seen to docs/test-scenarios/studio/results.json:
 *
 *   bun infra/studio-scenarios/run.ts                 all of them
 *   bun infra/studio-scenarios/run.ts PRJ FIL-004     those whose id begins with one of these
 *
 * docs/test-scenarios/studio/README.md says what has to run before, and `sheet.py` makes the Excel sheet of the results.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { API } from './people.ts'
import { AREAS, Failed, type Result, type Scenario } from './scenario.ts'
import { cleanUp, deleteProjects, ROOT } from './studio.ts'

const FOLDER = join(ROOT, 'docs/test-scenarios/studio')
const AT_ONCE = Number(process.env.NEXGILE_SCENARIOS_AT_ONCE ?? 4)
const MINUTES = 4.7

/** The scenarios of each file. Those of one file may share a project, those of two files do not. */
export async function files(): Promise<Scenario[][]> {
  const all: Scenario[][] = []
  for (const name of readdirSync(join(import.meta.dir, 'scenarios')).filter(name => name.endsWith('.ts')).sort()) all.push(((await import(`./scenarios/${name}`)) as { default: Scenario[] }).default)
  const ids = new Set<string>()
  for (const { id } of all.flat()) {
    if (ids.has(id)) throw new Error(`two scenarios are called ${id}`)
    ids.add(id)
  }
  return all
}

async function play(scenario: Scenario): Promise<Result> {
  const started = performance.now()
  const done = (status: Result['status'], actual: string): Result => ({ id: scenario.id, status, actual, ms: Math.round(performance.now() - started), at: new Date().toISOString() })
  try {
    const missing = await scenario.needs?.()
    if (missing) return done('not run', missing)
    const { minutes = MINUTES } = scenario
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Failed(`it was not over after ${minutes} minutes`)), minutes * 60_000) })
    try {
      return done('pass', await Promise.race([scenario.run(), late]))
    } finally {
      clearTimeout(timer)
    }
  } catch (error) {
    return done('fail', error instanceof Failed ? error.message : `${(error as Error)?.name}: ${(error as Error)?.message}`)
  }
}

if (import.meta.main) {
  const wanted = process.argv.slice(2)
  const byFile = await files()
  const all = byFile.flat()
  // the service starts again by itself when somebody saves one of its files
  for (let i = 0; (await fetch(`${API}/readyz`).catch(() => null))?.status !== 200; i++) {
    if (i === 60) throw new Error(`${API} does not answer: start the stack first (docs/test-scenarios/studio/README.md)`)
    await Bun.sleep(1_000)
  }
  const results = new Map<string, Result>()
  const player = async (waiting: Scenario[]) => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const result = await play(next)
      results.set(next.id, result)
      console.log(`${result.status === 'pass' ? 'ok  ' : result.status === 'fail' ? 'FAIL' : 'skip'} ${next.id} ${next.title} (${result.ms} ms)${result.status === 'pass' ? '' : `\n       ${result.actual}`}`)
    }
  }
  for (const file of byFile) {
    const waiting = file.filter(({ id }) => wanted.length === 0 || wanted.some(start => id.startsWith(start)))
    if (waiting.length === 0) continue
    await Promise.all(Array.from({ length: AT_ONCE }, () => player(waiting)))
    await deleteProjects()
  }
  await cleanUp()
  mkdirSync(FOLDER, { recursive: true })
  const file = join(FOLDER, 'results.json')
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { results: Result[] }).results : []
  const known = new Map(before.map(result => [result.id, result]))
  // what could not run on this machine says nothing about what was seen on another one: that stays, with its date
  for (const [id, result] of results) if (result.status !== 'not run' || !known.has(id)) known.set(id, result)
  const rows = all.map(({ run: _run, needs: _needs, ...words }) => words)
  writeFileSync(file, `${JSON.stringify({ areas: AREAS, scenarios: rows, results: all.flatMap(({ id }) => known.get(id) ?? []) }, null, 1)}\n`)
  const count = (status: Result['status']) => [...results.values()].filter(result => result.status === status).length
  console.log(`\n${results.size} scenarios: ${count('pass')} pass, ${count('fail')} fail, ${count('not run')} not run`)
  process.exit(count('fail') > 0 ? 1 : 0)
}
