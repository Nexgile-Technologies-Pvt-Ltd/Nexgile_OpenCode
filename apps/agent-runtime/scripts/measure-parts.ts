/**
 * What the new parts of an area cost while nobody works (RDY-2, docs/agents/new-parts.md#what-the-parts-cost): the real program with every part on in its
 * area, against the same one with none, for a company with 1,000 employees and 100 agents.
 *
 *   TEST_DATABASE_URL=postgres://… bun run scripts/measure-parts.ts [starts of each kind, 5] [minutes of rest, 10]
 *
 * - The start: until `/health/ready` answers 200, half of them on an empty database, whose tables it makes first, and half on the one of the company.
 * - At rest: the memory of the program and of what it has started, the time of its processor, its connections to the database and what it asks there.
 *   The statements are counted by `pg_stat_statements`, so the server needs `shared_preload_libraries=pg_stat_statements`.
 *
 * One kind after the other, so nothing else should run on the machine. The numbers go to the screen, and nothing is kept.
 */
import { AREA_FEATURES } from '../src/features.ts'
import { addPerson } from '../src/__tests__/callers.ts'
import { installedRelease } from '../src/__tests__/installed-release.ts'
import { killProcess, type OwnProcess, startProcess } from '../src/__tests__/own-process.ts'
import { createInstallation, type TestInstallation } from '../src/__tests__/test-program.ts'

const [STARTS, MINUTES] = [Number(process.argv[2] ?? 5), Number(process.argv[3] ?? 10)]
const [PEOPLE, AGENTS] = [1_000, 100]
/** After a start it catches up with what it missed, which is no rest. */
const SETTLES_MS = 60_000
const middle = (numbers: readonly number[]): number => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0

const KINDS = { none: [], every: AREA_FEATURES } as const
type Kind = keyof typeof KINDS

async function installation(kind: Kind): Promise<{ t: TestInstallation; settings: string }> {
  let settings = ''
  const features = KINDS[kind].length === 0 ? '' : `$1    features: [${KINDS[kind].join(', ')}]\n`
  const t = await createInstallation((text) => (settings = features === '' ? text : text.replace(/^( {2}finance:\n)/m, features)), undefined, { off: 'as-written' })
  t.settings()
  return { t, settings }
}

/** Milliseconds until it is ready, and the program. */
async function started(t: TestInstallation, settings: string): Promise<{ ms: number; program: OwnProcess }> {
  const begun = performance.now()
  const program = await startProcess(t, settings, { off: 'as-written' })
  while ((await fetch(`${program.url}/health/ready`).catch(() => null))?.status !== 200) await Bun.sleep(5)
  return { ms: performance.now() - begun, program }
}

async function company(t: TestInstallation): Promise<void> {
  const program = await t.start()
  for (let n = 0; n < PEOPLE; n++) await addPerson(program, `Person ${n}`, { finance: ['employee'] })
  for (let n = 0; n < AGENTS; n++) await installedRelease(program, { change: { 'agent-package.yaml': ['name: refund\n', `name: refund-${n}\n`] } })
  await program.stop()
}

/** The program and everything that it has started. */
async function processes(pid: number): Promise<number[]> {
  const children = (await Bun.file(`/proc/${pid}/task/${pid}/children`).text().catch(() => '')).trim().split(' ').filter(Boolean).map(Number)
  return [pid, ...(await Promise.all(children.map(processes))).flat()]
}
const megabytes = async (pid: number): Promise<number> => Number(/^VmRSS:\s+(\d+)/m.exec(await Bun.file(`/proc/${pid}/status`).text().catch(() => ''))?.[1] ?? 0) / 1024
/** Seconds of the processor so far. */
const worked = async (pid: number): Promise<number> => {
  const fields = (await Bun.file(`/proc/${pid}/stat`).text()).split(') ')[1]!.split(' ')
  return (Number(fields[11]) + Number(fields[12])) / 100
}

interface Rest { megabytes: number; processes: number; processor: number; connections: number; statements: number; times: number; busiest: string[] }
async function resting(t: TestInstallation, { child }: OwnProcess): Promise<Rest> {
  await Bun.sleep(SETTLES_MS)
  await t.owner`create extension if not exists pg_stat_statements`
  const here = await t.owner`select current_database() as name, oid::bigint as oid from pg_database where datname = current_database()`
  const login = new URL(t.env.DB_URL!).username
  const before = await worked(child.pid)
  await t.owner`select pg_stat_statements_reset()`
  await Bun.sleep(MINUTES * 60_000)
  // the program asks as the role of the application, and this script as the owner of the database
  const asked = await t.owner`
    select s.query, s.calls::int as calls, s.total_exec_time::float as ms from pg_stat_statements s join pg_roles r on r.oid = s.userid
    where s.dbid = ${here[0].oid} and r.rolname <> current_user order by s.calls desc`
  const all = await processes(child.pid)
  const [{ connections }] = await t.owner`select count(*)::int as connections from pg_stat_activity where usename = ${login}`
  const perHour = 60 / MINUTES
  return {
    megabytes: (await Promise.all(all.map(megabytes))).reduce((sum, one) => sum + one, 0), processes: all.length,
    processor: ((await worked(child.pid)) - before) * perHour, connections,
    statements: asked.reduce((sum: number, { calls }: { calls: number }) => sum + calls, 0) * perHour,
    times: asked.reduce((sum: number, { ms }: { ms: number }) => sum + ms, 0) * perHour,
    busiest: asked.slice(0, 12).map(({ query, calls, ms }: { query: string; calls: number; ms: number }) => `${Math.round(calls * perHour)}  ${(ms / calls).toFixed(2)} ms  ${query.replace(/\s+/g, ' ').slice(0, 150)}`),
  }
}

const kinds: Kind[] = process.env.ONLY ? [process.env.ONLY as Kind] : ['none', 'every']
for (const kind of kinds) {
  const [empty, there] = [[] as number[], [] as number[]]
  for (let n = 0; n < STARTS; n++) {
    const { t, settings } = await installation(kind)
    const { ms, program } = await started(t, settings)
    empty.push(ms)
    await killProcess(program, 'SIGTERM')
    await t.drop()
  }
  const { t, settings } = await installation(kind)
  await company(t)
  for (let n = 0; n < STARTS; n++) {
    const { ms, program } = await started(t, settings)
    there.push(ms)
    await killProcess(program, 'SIGTERM')
  }
  console.log(`${kind} part on: a start needs ${Math.round(middle(empty))} ms on an empty database (${empty.map(Math.round).join(', ')}), ${Math.round(middle(there))} ms on the one of the company (${there.map(Math.round).join(', ')})`)
  const { program } = await started(t, settings)
  const rest = await resting(t, program)
  console.log(`${kind} part on, ${MINUTES} minutes at rest: ${Math.round(rest.megabytes)} MB in ${rest.processes} process${rest.processes === 1 ? '' : 'es'}, ${rest.connections} connections; in an hour ${Math.round(rest.processor)} s of the processor, ${Math.round(rest.statements)} statements with ${(rest.times / 1000).toFixed(1)} s in the database`)
  for (const line of rest.busiest) console.log(`  ${line}`)
  await killProcess(program, 'SIGTERM')
  await t.drop()
}
