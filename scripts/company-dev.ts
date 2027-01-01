#!/usr/bin/env bun
/**
 * `bun run company:dev`: Lumina Lamps, a made-up company whose truth is known, in systems of its own on this machine (PRV-1, #2476). Development and tests only.
 *
 *   bun run company:dev                      starts every system, makes the rows when they are not there, and returns
 *   bun run company:dev --size=small         60,000 orders instead of 1,200,000
 *   bun run company:dev --number=7           another company of the same shape
 *   bun run company:dev --stand-ins          the ERP and Support in the PostgreSQL too: without Docker, or to be quicker
 *   bun run company:dev status               what runs, and what to type into "Add a database"
 *   bun run company:dev answers [question]   the known answers, for each of the three people
 *   bun run company:dev check                works every answer out again in the databases, in two ways
 *   bun run company:dev stop [system]        stops everything, or one system alone: a source that is away
 *   bun run company:dev start <system>       starts that one again
 *   bun run company:dev reset --yes          stops it and deletes its databases
 *
 * It needs Bun and PostgreSQL 16 or later. The ERP is a SQL Server and Support a MySQL, which need Docker, and SQL Server a processor of the kind x86-64 too.
 * Where one cannot run, the same tables lie in the PostgreSQL, and the command says so. Everything listens on 127.0.0.1. Guide: docs/agents/made-up-company.md.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { refuseOutsideDevelopment } from '../infra/dev/guard.ts'
import { docker, ERP_DATABASE, installInMySql, installInSqlServer, markInMySql, markInSqlServer, startMySql, startSqlServer, stateOf, SUPPORT_DATABASE, whyNoDocker } from '../infra/dev/company/containers.ts'
import { addressOf, ask, installInPostgres, LOGINS, markIn, markOf, removeFromPostgres, SCHEMAS, SOURCES, type SystemName, SYSTEMS, TRUTH } from '../infra/dev/company/install.ts'
import { FIXED_NUMBER } from '../infra/dev/company/numbers.ts'
import { type Answer, answersOf, ASKERS, askSql, isSame, type Match, needsNumbers, type Question, readQuestions, readUnanswerable } from '../infra/dev/company/questions.ts'
import type { Serving } from '../infra/dev/company/serve.ts'
import { type Company, makeCompany, type Size, SIZES } from '../infra/dev/company/truth.ts'
import { type Cluster, clusterExists, clusterOwner, clusterUrl, listening, lockOf, makeCluster, otherOwner, releaseStaleLock, startCluster, stopCluster } from './agents-dev/cluster.ts'
import { alive, endTree, processMark, stillOurs } from './agents-dev/processes.ts'
import { locatePostgres, MIN_POSTGRES_MAJOR, postgresBinCandidates } from './cloud-dev/local-postgres.ts'
import { portOf } from './cloud-dev/env.ts'
import { STACK_PORTS } from './cloud-dev/ports.ts'

const ROOT = resolve(import.meta.dir, '..')
const TITLES: Readonly<Record<SystemName, string>> = { crm: 'CRM (PostgreSQL)', erp: 'ERP (SQL Server)', support: 'Support (MySQL)', warehouse: 'Warehouse (a made-up Snowflake)', salesforce: 'Salesforce (a made-up one)' }
/** Those that run in a container, or in the PostgreSQL in its place. */
const IN_CONTAINERS = ['erp', 'support'] as const
type Contained = (typeof IN_CONTAINERS)[number]
const isContained = (system: SystemName): system is Contained => (IN_CONTAINERS as readonly string[]).includes(system)
/** Those that are programs of ours (`infra/dev/company/serve.ts`). */
const PROGRAMS = ['warehouse', 'salesforce'] as const
type Program = (typeof PROGRAMS)[number]
const isProgram = (system: SystemName): system is Program => (PROGRAMS as readonly string[]).includes(system)

export interface CompanyArgs { command: 'up' | 'status' | 'answers' | 'check' | 'stop' | 'start' | 'reset'; size: Size; seed: number; standIns: boolean; yes: boolean; system: SystemName | null; question: string | null }
export class WrongUse extends Error {}
export function parseArgs(argv: readonly string[]): CompanyArgs {
  const args: CompanyArgs = { command: 'up', size: 'full', seed: FIXED_NUMBER, standIns: false, yes: false, system: null, question: null }
  const words: string[] = []
  for (const arg of argv) {
    if (arg.startsWith('--size=')) {
      const size = arg.slice(7)
      if (!Object.hasOwn(SIZES, size)) throw new WrongUse(`--size is one of ${Object.keys(SIZES).join(', ')}, not “${size}”`)
      args.size = size as Size
    } else if (arg.startsWith('--number=')) {
      const seed = Number(arg.slice(9) || Number.NaN)
      if (!Number.isInteger(seed) || seed < 0 || seed > 2_147_483_647) throw new WrongUse(`--number is a whole number from 0 to 2147483647, not “${arg.slice(9)}”`)
      args.seed = seed
    } else if (arg === '--stand-ins') args.standIns = true
    else if (arg === '--yes') args.yes = true
    else if (arg.startsWith('-')) throw new WrongUse(`There is no option ${arg}. There are --size, --number, --stand-ins and --yes`)
    else words.push(arg)
  }
  const [command = 'up', word, ...more] = words
  const commands = ['up', 'status', 'answers', 'check', 'stop', 'start', 'reset'] as const
  if (!(commands as readonly string[]).includes(command)) throw new WrongUse(`There is no command “${command}”. There are ${commands.slice(1).join(', ')}, and none for the start of everything`)
  args.command = command as CompanyArgs['command']
  if (more.length > 0 || (word !== undefined && !['answers', 'stop', 'start'].includes(command))) throw new WrongUse(`“${[word, ...more].join(' ')}” is too much behind ${command}`)
  if (command === 'answers') args.question = word ?? null
  else if (word !== undefined) {
    if (!(SYSTEMS as readonly string[]).includes(word)) throw new WrongUse(`There is no system “${word}”. There are ${SYSTEMS.join(', ')}`)
    args.system = word as SystemName
  }
  if (command === 'start' && args.system === null) throw new WrongUse(`Say which system: ${SYSTEMS.join(', ')}. All of them start with \`bun run company:dev\``)
  return args
}

interface Place { data: string; stateFile: string; lockFile: string; cluster: Cluster; ports: Record<Contained | Program, number>; containers: Record<Contained, string> }
/** What the last start made. Nothing secret is in it. */
interface State { size: Size; seed: number; /** Systems that lie in the PostgreSQL instead of in a container. */ standIns: Contained[]; programs: Partial<Record<Program, Running>> }
interface Running { pid: number; mark: string | null; startedAt: string }

function placeFor(env: Readonly<Record<string, string | undefined>>): Place {
  const port = (variable: string): number => portOf({ [variable]: env[variable] ?? '' }, variable, STACK_PORTS.find((one) => one.env === variable)!.default)
  // a second Lumina Lamps beside the first one, as its test makes it: with a folder, containers and ports of its own
  const own = env.NEXGILE_DEV_COMPANY_DIR
  const data = own ? resolve(own) : join(ROOT, 'infra', '.data')
  const containerOf = (system: Contained): string => `nexgile-company-${system}${own ? `-${Bun.hash.crc32(data).toString(16)}` : ''}`
  const found = locatePostgres(postgresBinCandidates(process.platform, env.PATH ?? env.Path ?? ''))
  if ('missing' in found) throw new WrongUse(`PostgreSQL ${MIN_POSTGRES_MAJOR} or later is not installed here. Docker alone is not enough: the CRM runs without it (docs/agents/made-up-company.md)`)
  if ('tooOld' in found) throw new WrongUse(`The PostgreSQL of this machine has version ${found.tooOld}. It has to be ${MIN_POSTGRES_MAJOR} or later`)
  return {
    data, stateFile: join(data, 'company.json'), lockFile: join(data, 'company.lock'), containers: { erp: containerOf('erp'), support: containerOf('support') },
    ports: { erp: port('NEXGILE_DEV_COMPANY_ERP_PORT'), support: port('NEXGILE_DEV_COMPANY_SUPPORT_PORT'), warehouse: port('NEXGILE_DEV_COMPANY_WAREHOUSE_PORT'), salesforce: port('NEXGILE_DEV_COMPANY_SALESFORCE_PORT') },
    cluster: { binDir: found.dir, dir: env.NEXGILE_DEV_COMPANY_PG_DIR ? resolve(env.NEXGILE_DEV_COMPANY_PG_DIR) : join(data, 'company-pg'), port: port('NEXGILE_DEV_COMPANY_PG_PORT'), logFile: join(data, 'logs', 'company-postgres.log'), owner: clusterOwner() },
  }
}
const readState = ({ stateFile }: Place): State | null => { try { const state = JSON.parse(readFileSync(stateFile, 'utf8')) as Partial<State>; return state.programs && state.standIns ? (state as State) : null } catch { return null } }

/** One start at a time. A lock that a killed start left behind names a process that is gone. */
function withLock<T>({ lockFile, data }: Place, run: () => Promise<T>): Promise<T> {
  mkdirSync(data, { recursive: true })
  for (let tries = 0; ; tries++) {
    try { const file = openSync(lockFile, 'wx'); writeFileSync(file, String(process.pid)); closeSync(file); break } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error
      const holder = Number(readFileSync(lockFile, 'utf8'))
      if (tries > 2 || (holder > 0 && alive(holder))) throw new WrongUse('Another `bun run company:dev` works at this moment. Wait until it is done')
      rmSync(lockFile, { force: true })
    }
  }
  return run().finally(() => rmSync(lockFile, { force: true }))
}

const WRITTEN = '# Written by `bun run company:dev`'
/** Whoever names a folder (`NEXGILE_DEV_COMPANY_PG_DIR`) may name one with other databases: those are neither changed nor deleted. */
function refuseOthers(dir: string): void {
  if (clusterExists(dir) && !readFileSync(join(dir, 'postgresql.conf'), 'utf8').includes(WRITTEN)) throw new WrongUse(`The folder ${dir} holds a PostgreSQL that this command did not make. Name another one: NEXGILE_DEV_COMPANY_PG_DIR`)
}
async function startPostgres({ cluster }: Place): Promise<void> {
  refuseOthers(cluster.dir)
  const there = await listening(cluster)
  if (there.kind === 'postgres') {
    if (there.ours) return
    throw new WrongUse(`Another PostgreSQL listens on port ${cluster.port}. Give this one another port: NEXGILE_DEV_COMPANY_PG_PORT=${cluster.port + 100} bun run company:dev`)
  }
  if (!clusterExists(cluster.dir)) {
    makeCluster(cluster, 'NEXGILE_DEV_COMPANY_PG_DIR')
    // the rows can be made again at any time, so nobody waits for the disk
    appendFileSync(join(cluster.dir, 'postgresql.conf'), `\n${WRITTEN}\nfsync = off\nsynchronous_commit = off\nfull_page_writes = off\nwal_level = minimal\nmax_wal_senders = 0\nmax_wal_size = 4GB\nshared_buffers = 256MB\n`)
  }
  const other = otherOwner(cluster.dir, cluster.owner)
  if (other) throw new WrongUse(other)
  if (lockOf(cluster.dir) === 'stale') releaseStaleLock(cluster.dir)
  startCluster(cluster)
}
const adminUrl = ({ cluster }: Place): string => clusterUrl(cluster.port, 'postgres')
const databaseOf = (system: SystemName): string => `lumina_${system}`

/** A database that nobody can reach looks to a connection as a system that is away. */
// The names are those of `databaseOf`, and a name cannot be a parameter.
const shut = (place: Place, database: string): Promise<unknown> => ask(adminUrl(place), `alter database ${database} with allow_connections false`).then(() => ask(adminUrl(place), 'select pg_terminate_backend(pid) from pg_stat_activity where datname = $1', [database]))
const open = (place: Place, database: string): Promise<unknown> => ask(adminUrl(place), `alter database ${database} with allow_connections true`)

const servingOf = ({ data }: Place, program: Program): Serving | null => { try { return JSON.parse(readFileSync(join(data, `company-${program}.json`), 'utf8')) as Serving } catch { return null } }
/** The program, when it runs and is the one that this command started. */
const running = (state: State | null, program: Program): Running | null => {
  const one = state?.programs[program]
  return one && stillOurs({ name: program, ...one }, one.startedAt) ? one : null
}
/** `began` is told at once who runs, so that a start that is stopped while it waits leaves no program behind that nobody knows. */
async function startProgram(place: Place, program: Program, { size, seed }: Pick<State, 'size' | 'seed'>, began: (one: Running) => void): Promise<void> {
  const logFile = join(place.data, 'logs', `company-${program}.log`)
  // on a machine that has nothing yet, a program can be quicker than the PostgreSQL that makes this folder too
  mkdirSync(dirname(logFile), { recursive: true })
  const out = openSync(logFile, 'w')
  const child = spawn(process.execPath, ['--no-env-file', join(ROOT, 'infra/dev/company/serve.ts'), program, `--size=${size}`, `--number=${seed}`, `--port=${place.ports[program]}`, `--database-url=${adminUrl(place)}`, `--folder=${place.data}`], { cwd: ROOT, stdio: ['ignore', out, out], detached: true, windowsHide: true })
  closeSync(out)
  let code: number | null = null
  child.on('exit', (number) => { code = number ?? 1 })
  const pid = child.pid!
  began({ pid, mark: processMark(pid), startedAt: new Date().toISOString() })
  child.unref()
  for (const end = Date.now() + 120_000; servingOf(place, program)?.pid !== pid; await Bun.sleep(100)) {
    if (code !== null) throw new Error(/EADDRINUSE|in use/i.test(readFileSync(logFile, 'utf8')) ? `Port ${place.ports[program]} is taken. Give the ${program} another one: NEXGILE_DEV_COMPANY_${program.toUpperCase()}_PORT=${place.ports[program] + 100} bun run company:dev` : `The ${program} ended at once: ${relative(ROOT, logFile)} says why`)
    if (Date.now() > end) throw new Error(`The ${program} did not answer within two minutes: ${relative(ROOT, logFile)}`)
  }
}
const CONTAINED = {
  erp: { start: startSqlServer, mark: markInSqlServer, install: installInSqlServer, database: ERP_DATABASE },
  support: { start: startMySql, mark: markInMySql, install: installInMySql, database: SUPPORT_DATABASE },
} as const

async function up(args: CompanyArgs, place: Place, say: (line: string) => void): Promise<void> {
  const began = performance.now()
  const wish = { size: args.size, seed: args.seed }
  const [before, why] = [readState(place), args.standIns ? { erp: 'you asked for it', support: 'you asked for it' } : await whyNoDocker()]
  const standIns = IN_CONTAINERS.filter((system) => why[system] !== null)
  const programs: State['programs'] = { ...before?.programs }
  const write = (): void => writeFileSync(place.stateFile, `${JSON.stringify({ ...wish, standIns, programs } satisfies State)}\n`)
  let company: Company | null = null
  const made = (): Company => (company ??= makeCompany(wish))
  // what the last start made is known until a new one is there, and a start that is stopped in the middle leaves nothing behind that says something wrong
  if (before && (before.size !== wish.size || before.seed !== wish.seed || before.standIns.length !== standIns.length)) { await stopPrograms(before); rmSync(place.stateFile); for (const program of PROGRAMS) delete programs[program] }
  const later = async (system: SystemName, before: Promise<string | null>, install: () => Promise<unknown>): Promise<void> => {
    if ((await before) === markOf(wish)) return say(`${system}: is there`)
    const from = performance.now()
    await install()
    say(`${system}: made in ${((performance.now() - from) / 1_000).toFixed(0)} s`)
  }
  const inPostgres = async (system: 'crm' | Contained): Promise<void> => {
    await open(place, databaseOf(system)).catch(() => {})
    await later(system, markIn(adminUrl(place), databaseOf(system)), () => installInPostgres({ adminUrl: adminUrl(place), database: databaseOf(system), company: made(), systems: [system] }))
  }
  const program = async (name: Program): Promise<void> => later(name, Promise.resolve(running(before, name) ? (servingOf(place, name)?.company ?? null) : null), async () => {
    if (before) await stopPrograms(before, [name])
    await startProgram(place, name, wish, (one) => { programs[name] = one; write() })
  })
  await Promise.all([
    startPostgres(place).then(async () => { await Promise.all([program('warehouse'), (async () => { for (const system of ['crm', ...standIns] as const) await inPostgres(system) })()]) }),
    program('salesforce'),
    ...IN_CONTAINERS.filter((system) => !standIns.includes(system)).map(async (system) => {
      const { start, mark, install } = CONTAINED[system]
      await start(place.containers[system], place.ports[system])
      await later(system, mark(place.containers[system]), () => install(place.containers[system], made()))
    }),
  ])
  write()
  for (const system of standIns) say(`${TITLES[system]} lies in the PostgreSQL, with the same tables and rows, because ${why[system]}. What only ${system === 'erp' ? 'SQL Server' : 'MySQL'} understands cannot be tried with it.`)
  say(`Lumina Lamps is there after ${((performance.now() - began) / 1_000).toFixed(0)} s: ${SIZES[args.size].orders.toLocaleString('en-US')} orders, number ${args.seed}.`)
  say('What to type into "Add a database": `bun run company:dev status`. The known answers: `bun run company:dev answers`.')
}

/** Whether it answers with the rows of the last start. */
async function isUp(place: Place, system: SystemName, state: State): Promise<boolean> {
  try {
    if (isProgram(system)) { const serving = servingOf(place, system); if (!running(state, system) || serving?.company !== markOf(state)) return false; await fetch(serving.url, { signal: AbortSignal.timeout(5_000) }); return true }
    if (isContained(system) && !state.standIns.includes(system)) return (await stateOf(place.containers[system])) === 'running' && (await CONTAINED[system].mark(place.containers[system])) === markOf(state)
    await ask(addressOf(adminUrl(place), databaseOf(system)), 'select 1')
    return (await markIn(adminUrl(place), databaseOf(system))) === markOf(state)
  } catch { return false }
}
async function status(place: Place, say: (line: string) => void): Promise<boolean> {
  const state = readState(place)
  if (!state) { say('Lumina Lamps was not started here yet: `bun run company:dev`'); return false }
  say(`Lumina Lamps, ${state.size}, number ${state.seed}`)
  let all = true
  for (const system of SYSTEMS) {
    const isThere = await isUp(place, system, state)
    all &&= isThere
    const isStandIn = isContained(system) && state.standIns.includes(system)
    say(`${system}: ${isThere ? 'answers' : 'is away'}. ${isStandIn ? `${TITLES[system].split(' ')[0]} (a PostgreSQL in its place)` : TITLES[system]}`)
    if (isProgram(system)) {
      const serving = servingOf(place, system)
      if (serving) say(`  ${Object.entries(serving.settings).map(([name, value]) => `${name.replaceAll('_', ' ')} ${value}`).join(', ')}, key in ${relative(ROOT, serving.keyFile)}`)
    } else if (isContained(system) && !isStandIn) say(`  host 127.0.0.1, port ${place.ports[system]}, database ${CONTAINED[system].database}${system === 'erp' ? ', schema dbo' : ''}, no encryption`)
    else say(`  host 127.0.0.1, port ${place.cluster.port}, database ${databaseOf(system)}, schema ${SCHEMAS[system]}, no encryption`)
  }
  say(`Accounts of the first three: ${Object.values(LOGINS).map(({ name, password }) => `${name} with ${password}`).join(', ')}`)
  say(`  ${LOGINS.reader.name} sees every row, ${LOGINS.person.name} the rows of the person it asks for (${ASKERS.join(', ')}; not in MySQL), and ${LOGINS.writer.name} may change them, which a connection refuses.`)
  return all
}

const textOfAnswer = (answer: Answer, { unit }: Question): string => ('refused' in answer ? `refused: may not ask ${answer.refused.join(' and ')}` : 'partly' in answer ? 'cannot know: what this person may not see looks like something that is missing' : answer.rows.length === 0 ? 'nothing' : answer.rows.map(([name, value]) => `${name === null ? '' : `${name}: `}${value.toLocaleString('en-US')} ${unit}`).join(', '))
function answers(args: CompanyArgs, state: Pick<State, 'size' | 'seed'>, say: (line: string) => void): void {
  const asked = <T extends { id: string }>(all: T[]): T[] => all.filter(({ id }) => args.question === null || id === args.question)
  const [questions, unanswerable] = [asked(readQuestions()), asked(readUnanswerable())]
  if (questions.length + unanswerable.length === 0) throw new WrongUse(`There is no question “${args.question}” in infra/dev/company/questions.yaml and unanswerable.yaml`)
  const company = makeCompany(state)
  const ways = questions.length === 0 ? [] : ASKERS.map((person) => [person, answersOf(company, questions, person), answersOf(company, questions, person, 'number')] as const)
  for (const question of questions) {
    say(`${question.id}: ${question.question}`)
    for (const [person, found, byNumber] of ways) {
      const [all, some] = [found, byNumber].map((way) => textOfAnswer(way.get(question.id)!, question)) as [string, string]
      say(`  ${person}: ${all}`)
      if (some !== all) say(`    by the number alone: ${some}`)
    }
  }
  for (const { id, question, right, says } of unanswerable) say(`${id}: ${question}\n  nobody can know it. A right answer ${right === 'no' ? 'says no' : 'asks back'}: ${says}`)
}

/** Every answer, in both tidy schemas, with and without what somebody has found by name. In a database of its own beside the systems. */
async function check(place: Place, state: State, say: (line: string) => void): Promise<boolean> {
  const company = makeCompany(state)
  const database = 'lumina_check'
  await installInPostgres({ adminUrl: adminUrl(place), database, company, withTruth: true })
  try {
    const questions = readQuestions()
    const { default: pg } = await import('pg')
    const wrong: string[] = []
    const compare = async (schema: string, name: string, match: Match): Promise<void> => {
      const right = answersOf(company, questions, undefined, match)
      const client = new pg.Client({ connectionString: addressOf(adminUrl(place), database) })
      await client.connect()
      try {
        for (const question of questions) {
          const answer = right.get(question.id)!
          // the numbers of Support and of Salesforce are all that the second way changes
          if (!('rows' in answer) || (match === 'number' && !needsNumbers(question))) continue
          const found = await askSql((text) => client.query(text), question, { schema, match })
          if (!isSame(found, answer.rows)) wrong.push(`${question.id}${match === 'number' ? ', by the number alone' : ''}: ${JSON.stringify(answer.rows)} is counted, and ${JSON.stringify(found)} is asked of ${name}`)
        }
      } finally { await client.end() }
    }
    await Promise.all((['all', 'number'] as const).flatMap((match) => [compare(TRUTH, 'the truth', match), compare(SOURCES, 'the systems', match)]))
    for (const line of wrong) say(line)
    say(`${questions.length} questions, each worked out in two more ways, ${wrong.length} ${wrong.length === 1 ? 'answer that differs' : 'answers that differ'}.`)
    return wrong.length === 0
  } finally { await removeFromPostgres(adminUrl(place), database) }
}

const stopPrograms = async (state: State, which: readonly Program[] = PROGRAMS): Promise<void> => void (await Promise.all(which.map((name) => { const one = running(state, name); return one && endTree(one.pid) })))
async function stopOne(place: Place, state: State, system: SystemName): Promise<void> {
  if (isProgram(system)) await stopPrograms(state, [system])
  else if (isContained(system) && !state.standIns.includes(system)) await docker(['stop', '--time', '5', place.containers[system]])
  else await shut(place, databaseOf(system))
}
async function startOne(place: Place, state: State, system: SystemName): Promise<void> {
  if (isProgram(system)) {
    if (running(state, system)) return
    if (system === 'warehouse') await startPostgres(place)
    await startProgram(place, system, state, (one) => writeFileSync(place.stateFile, `${JSON.stringify({ ...state, programs: { ...state.programs, [system]: one } })}\n`))
  } else if (isContained(system) && !state.standIns.includes(system)) await CONTAINED[system].start(place.containers[system], place.ports[system])
  else { await startPostgres(place); await open(place, databaseOf(system)) }
}
async function stopAll(place: Place, state: State | null, say: (line: string) => void): Promise<void> {
  if (state) await stopPrograms(state)
  await Promise.all(Object.values(place.containers).map(async (container) => { if ((await stateOf(container)) === 'running') await docker(['stop', '--time', '5', container]) }))
  if (clusterExists(place.cluster.dir) && lockOf(place.cluster.dir) === 'held') {
    const stopped = stopCluster(place.cluster)
    if (!stopped.ok) throw new Error(stopped.says)
  }
  say('Lumina Lamps is stopped. Its rows stay: the next start takes a few seconds.')
}

export async function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env, say: (line: string) => void = console.log): Promise<number> {
  const args = parseArgs(argv)
  if (args.command === 'reset' && !args.yes) throw new WrongUse('This deletes the databases of Lumina Lamps on this machine: `bun run company:dev reset --yes`')
  const place = placeFor(env)
  const state = readState(place)
  const started = (): State => { if (!state) throw new WrongUse('Lumina Lamps was not started here yet: `bun run company:dev`'); return state }
  switch (args.command) {
    case 'up': await withLock(place, () => up(args, place, say)); return 0
    case 'status': return (await status(place, say)) ? 0 : 1
    case 'answers': answers(args, state ?? args, say); return 0
    case 'check': { const known = started(); return (await withLock(place, () => check(place, known, say))) ? 0 : 1 }
    case 'start': {
      const [system, known] = [args.system!, started()]
      await withLock(place, () => startOne(place, known, system))
      say(`${TITLES[system]} answers again.`)
      return 0
    }
    case 'stop':
      if (args.system === null) await withLock(place, () => stopAll(place, state, say))
      else { await stopOne(place, started(), args.system); say(`${TITLES[args.system]} is away. \`bun run company:dev start ${args.system}\` brings it back.`) }
      return 0
    case 'reset':
      refuseOthers(place.cluster.dir)
      await withLock(place, async () => {
        await stopAll(place, state, () => {})
        for (const container of Object.values(place.containers)) if ((await stateOf(container)) !== 'missing') await docker(['rm', '-f', '-v', container])
        for (const file of ['company-warehouse.json', 'company-salesforce.json', 'company-snowflake.json', 'company-snowflake.pem', 'company-salesforce.pem']) rmSync(join(place.data, file), { force: true })
        rmSync(place.cluster.dir, { recursive: true, force: true })
        rmSync(place.stateFile, { force: true })
      })
      say('Lumina Lamps is gone from this machine.')
      return 0
  }
}

if (import.meta.main) {
  refuseOutsideDevelopment('company:dev')
  try { process.exit(await main(Bun.argv.slice(2))) } catch (error) {
    // what somebody can put right is said in a sentence, without the way through the code
    const isAway = (error as { code?: string } | null)?.code === 'ECONNREFUSED'
    console.error(isAway ? 'Lumina Lamps does not run at the moment: `bun run company:dev`' : error instanceof Error ? error.message : String(error))
    process.exit(error instanceof WrongUse ? 2 : 1)
  }
}
