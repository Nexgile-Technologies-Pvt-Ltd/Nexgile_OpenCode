/**
 * What the new parts cost together (RDY-2, docs/agents/sizing.md): the real program with none of them and with all of them, each on a database of its own,
 * for an area with 1,000 employees and 100 agents. How long a start takes, how much memory a copy has at rest, how many connections it holds, what it asks
 * the database in a quiet hour, and how quick the pages answer.
 *
 *     AGENTS_LOAD_DATABASE_URL=postgres://<administrator>@127.0.0.1:5432/postgres bun infra/load/agents/parts-cost.ts [--minutes=60] [--rest=10] [--starts=10] [--out=<file>.json]
 *
 * The server needs `shared_preload_libraries = 'pg_stat_statements'`, and nobody else may work on this machine meanwhile. It takes the quiet hour and ten
 * minutes more: both programs have their quiet hour at the same time, so that both have the same machine.
 */
import { SQL } from 'bun'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { chromium } from '@playwright/test'
import { AREA_PARTS } from '@nexgile/agent-spec/parts'
import { AREA, Installation, loadFiles, ownDatabase } from './installation.ts'

const PEOPLE = 1_000
const PACKAGES = 25 // with four agents each

const number = (name: string, usual: number): number => {
  const given = process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  const read = given === undefined ? usual : Number(given)
  if (!Number.isFinite(read) || read < 0) throw new Error(`--${name} needs a number`)
  return read
}
const MINUTES = number('minutes', 60)
const REST = number('rest', 10)
const STARTS = Math.max(2, number('starts', 10)) // half of them on an empty database
const OUT = process.argv.find((arg) => arg.startsWith('--out='))?.slice('--out='.length)

type Mode = 'none' | 'all'
const MODES: readonly Mode[] = ['none', 'all']
const PARTS = Object.keys(AREA_PARTS)
const partsOf = (mode: Mode) => (settings: string): string => (mode === 'none' ? settings : settings.replace(`    timeZone: Europe/Berlin\n`, `    timeZone: Europe/Berlin\n    features: [${PARTS.join(', ')}]\n`))

const log = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)
const middle = (list: readonly number[]): number => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)]!
const p95 = (list: readonly number[]): number => [...list].sort((a, b) => a - b)[Math.ceil(list.length * 0.95) - 1]!
const round = (value: number, digits = 1): number => Number(value.toFixed(digits))

const text = (file: Uint8Array) => new TextDecoder().decode(file)
/** The package of the load scenarios under another name, with a fourth agent. */
function packageCalled(name: string): Map<string, Uint8Array> {
  const files = loadFiles()
  const change = (path: string, how: (before: string) => string) => files.set(path, new TextEncoder().encode(how(text(files.get(path)!))))
  change('agent-package.yaml', (before) => before.replace('name: load', `name: ${name}`))
  files.set('agents/second-judge.yaml', new TextEncoder().encode(text(files.get('agents/judge.yaml')!).replace('id: judge', 'id: second-judge')))
  return files
}

/** The memory that is this program's own part, in MiB. What several programs share, such as the code of Bun, counts by its share. */
const memoryOf = (pid: number): number => Number(/^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))![1]) / 1024
const residentOf = (pid: number): number => Number(/^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024

/** Pages of the Console with long lists, and the first one. */
const PAGES = ['overview', 'agents', 'access', 'runs', 'new-parts'] as const
const OPENS = 20

const admin = new SQL(ownDatabase(), { max: 2 })
const [{ libraries }] = (await admin`select current_setting('shared_preload_libraries') as libraries`) as [{ libraries: string }]
if (!libraries.includes('pg_stat_statements')) throw new Error("The server needs shared_preload_libraries = 'pg_stat_statements'.")
await admin`create extension if not exists pg_stat_statements`
const [{ version }] = (await admin`select current_setting('server_version') as version`) as [{ version: string }]

const starts: Record<Mode, { empty: number[]; full: number[] }> = { none: { empty: [], full: [] }, all: { empty: [], full: [] } }
const open = (mode: Mode) => Installation.open({ settings: partsOf(mode) })

// Half of the starts on a database without a table, one mode after the other, so that both have the same machine
for (let at = 0; at < Math.ceil(STARTS / 2); at++)
  for (const mode of at % 2 === 0 ? MODES : [...MODES].reverse()) {
    const installation = await open(mode)
    starts[mode].empty.push(installation.programs[0]!.startedInSeconds)
    await installation.close()
  }
log(`on an empty database: none ${starts.none.empty.map((one) => round(one, 2)).join(' ')}, all ${starts.all.empty.map((one) => round(one, 2)).join(' ')} s`)

const installations = { none: await open('none'), all: await open('all') }
try {
  await Promise.all(MODES.map(async (mode) => {
    const installation = installations[mode]
    await installation.crowd(PEOPLE, 'employee')
    for (let at = 1; at <= PACKAGES; at++) await installation.release(packageCalled(`team-${String(at).padStart(2, '0')}`))
    log(`${mode}: ${PEOPLE} employees and ${PACKAGES * 4} agents are there`)
  }))
  for (let at = 0; at < Math.floor(STARTS / 2); at++) for (const mode of at % 2 === 0 ? MODES : [...MODES].reverse()) starts[mode].full.push(await installations[mode].restart(0))
  log(`with everything there: none ${starts.none.full.map((one) => round(one, 2)).join(' ')}, all ${starts.all.full.map((one) => round(one, 2)).join(' ')} s`)

  log(`${REST} minutes of rest`)
  await Bun.sleep(REST * 60_000)
  const memory = Object.fromEntries(MODES.map((mode) => [mode, { afterRest: round(memoryOf(installations[mode].programs[0]!.pid)), residentAfterRest: round(residentOf(installations[mode].programs[0]!.pid)), atTheEnd: 0 }])) as Record<Mode, { afterRest: number; residentAfterRest: number; atTheEnd: number }>
  log(`memory: none ${memory.none.afterRest} MiB, all ${memory.all.afterRest} MiB`)

  const connections: Record<Mode, number[]> = { none: [], all: [] }
  const databases = Object.fromEntries(MODES.map((mode) => [mode, installations[mode].databaseName])) as Record<Mode, string>
  await admin`select pg_stat_statements_reset()`
  const from = Date.now()
  log(`a quiet time of ${MINUTES} minutes`)
  while (Date.now() - from < MINUTES * 60_000) {
    await Bun.sleep(Math.min(10_000, MINUTES * 60_000))
    for (const mode of MODES) {
      const [{ count }] = (await admin`select count(*)::int as count from pg_stat_activity where datname = ${databases[mode]} and usename = ${databases[mode]}`) as [{ count: number }]
      connections[mode].push(count)
    }
  }
  const asked: Record<Mode, { calls: number; ms: number; most: Array<{ calls: number; ms: number; query: string }> }> = { none: { calls: 0, ms: 0, most: [] }, all: { calls: 0, ms: 0, most: [] } }
  for (const mode of MODES) {
    // without `begin`, `commit` and the like, which come with each transaction: what the program asks. It works as the role `nexgile_agents` in many of them
    const rows = (await admin`
      select s.calls::int as calls, s.total_exec_time as ms, regexp_replace(s.query, '\\s+', ' ', 'g') as query from pg_stat_statements s
      join pg_database d on d.oid = s.dbid join pg_roles r on r.oid = s.userid
      where d.datname = ${databases[mode]} and r.rolname <> current_user order by s.calls desc`) as Array<{ calls: number; ms: number; query: string }>
    const real = rows.filter(({ query }) => !/^(begin|commit|rollback|savepoint|release)\b/i.test(query))
    asked[mode] = { calls: real.reduce((sum, { calls }) => sum + calls, 0), ms: round(real.reduce((sum, { ms }) => sum + ms, 0), 0), most: real.map(({ calls, ms, query }) => ({ calls, ms: round(ms), query: query.slice(0, 260) })) }
    memory[mode].atTheEnd = round(memoryOf(installations[mode].programs[0]!.pid))
  }
  log(`questions to the database: none ${asked.none.calls}, all ${asked.all.calls}`)

  // From the press on a link in a mail until the page has its content, in a real browser that has the files of the Console already
  const pages: Record<Mode, Record<string, { middleMs: number; p95Ms: number }>> = { none: {}, all: {} }
  const browser = await chromium.launch()
  try {
    for (const mode of MODES) {
      const installation = installations[mode]
      const { cookie } = installation.headersOf('operator')
      const [name, value] = cookie!.split('=') as [string, string]
      const { address } = installation.programs[0]!
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-GB' })
      await context.addCookies([{ name, value, url: address }])
      const page = await context.newPage()
      const opens = async (path: string): Promise<number> => {
        const began = performance.now()
        await page.goto(`${address}/areas/${AREA}/${path}`, { waitUntil: 'commit' })
        await page.getByRole('main').getByRole('heading', { level: 1 }).waitFor()
        // what has no answer yet says so with this mark (`Waiting` of the Console)
        await page.locator('main [data-not-yet]').first().waitFor({ state: 'detached' })
        return performance.now() - began
      }
      for (const path of PAGES) {
        await opens(path)
        const times: number[] = []
        for (let at = 0; at < OPENS; at++) times.push(await opens(path))
        pages[mode][path] = { middleMs: round(middle(times), 0), p95Ms: round(p95(times), 0) }
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }

  const told = Object.fromEntries(MODES.map((mode) => {
    const every = [...starts[mode].empty, ...starts[mode].full]
    return [mode, {
      start: { middleSeconds: round(middle(every), 2), emptySeconds: starts[mode].empty.map((one) => round(one, 2)), fullSeconds: starts[mode].full.map((one) => round(one, 2)) },
      memoryMiB: memory[mode],
      connections: { middle: middle(connections[mode]), most: Math.max(...connections[mode]) },
      queries: asked[mode],
      pages: pages[mode],
    }]
  }))
  const result = { what: 'What the new parts cost together (RDY-2)', at: new Date().toISOString(), area: AREA, people: PEOPLE, agents: PACKAGES * 4, parts: PARTS, minutes: MINUTES, restMinutes: REST, machine: { processors: cpus().length, model: cpus()[0]?.model, memoryGiB: round(totalmem() / 2 ** 30), bun: Bun.version, postgres: version }, ...told }
  if (OUT) writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`)
  else console.log(JSON.stringify(result, null, 2))
} finally {
  await Promise.all(MODES.map((mode) => installations[mode].close()))
  await admin.close()
}
