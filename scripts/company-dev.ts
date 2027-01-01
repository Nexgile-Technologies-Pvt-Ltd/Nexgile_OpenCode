#!/usr/bin/env bun
/**
 * `bun run company:dev`: Lumina Lamps, a made-up company whose truth is known, in systems of its own on this machine (PRV-1, #2476). Development and tests only.
 *
 *   bun run company:dev                      starts every system, makes the rows when they are not there, and returns
 *   bun run company:dev --size=small         60,000 orders instead of 1,200,000
 *   bun run company:dev --number=7           another company of the same shape
 *   bun run company:dev --stand-ins          the ERP in the PostgreSQL too: without Docker, or to be quicker
 *   bun run company:dev status               what runs, and what to type into "Add a database"
 *   bun run company:dev answers [question]   the known answers, for each of the three people
 *   bun run company:dev check                works every answer out again in the databases, in two ways
 *   bun run company:dev stop [system]        stops everything, or one system alone: a source that is away
 *   bun run company:dev start <system>       starts that one again
 *   bun run company:dev reset --yes          stops it and deletes its databases
 *
 * It needs Bun and PostgreSQL 16 or later. The ERP is a SQL Server, which needs Docker and a processor of the kind x86-64. Where it cannot run, the same tables
 * lie in the PostgreSQL, and the command says so. Everything listens on 127.0.0.1. Guide: docs/agents/made-up-company.md.
 */
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { refuseOutsideDevelopment } from '../infra/dev/guard.ts'
import { docker, ERP_DATABASE, installInSqlServer, markInSqlServer, startSqlServer, stateOf, whyNoDocker } from '../infra/dev/company/containers.ts'
import { addressOf, ask, installInPostgres, LOGINS, markIn, markOf, removeFromPostgres, SOURCES, type SystemName, SYSTEMS, TRUTH } from '../infra/dev/company/install.ts'
import { FIXED_NUMBER } from '../infra/dev/company/numbers.ts'
import { type Answer, answersOf, ASKERS, askSql, isSame, type Question, readQuestions } from '../infra/dev/company/questions.ts'
import { type Company, makeCompany, type Size, SIZES } from '../infra/dev/company/truth.ts'
import { type Cluster, clusterExists, clusterOwner, clusterUrl, listening, lockOf, makeCluster, otherOwner, releaseStaleLock, startCluster, stopCluster } from './agents-dev/cluster.ts'
import { alive } from './agents-dev/processes.ts'
import { locatePostgres, MIN_POSTGRES_MAJOR, postgresBinCandidates } from './cloud-dev/local-postgres.ts'
import { portOf } from './cloud-dev/env.ts'
import { STACK_PORTS } from './cloud-dev/ports.ts'

const ROOT = resolve(import.meta.dir, '..')
const TITLES: Readonly<Record<SystemName, string>> = { crm: 'CRM (PostgreSQL)', erp: 'ERP (SQL Server)' }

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

interface Place { data: string; stateFile: string; lockFile: string; cluster: Cluster; erpPort: number; container: string }
/** What the last start made. Nothing secret is in it. */
interface State { size: Size; seed: number; erp: 'container' | 'stand-in' }

function placeFor(env: Readonly<Record<string, string | undefined>>): Place {
  const port = (variable: string): number => portOf({ [variable]: env[variable] ?? '' }, variable, STACK_PORTS.find((one) => one.env === variable)!.default)
  const data = join(ROOT, 'infra', '.data')
  const found = locatePostgres(postgresBinCandidates(process.platform, env.PATH ?? env.Path ?? ''))
  if ('missing' in found) throw new WrongUse(`PostgreSQL ${MIN_POSTGRES_MAJOR} or later is not installed here. Docker alone is not enough: the CRM runs without it (docs/agents/made-up-company.md)`)
  if ('tooOld' in found) throw new WrongUse(`The PostgreSQL of this machine has version ${found.tooOld}. It has to be ${MIN_POSTGRES_MAJOR} or later`)
  const pg = port('NEXGILE_DEV_COMPANY_PG_PORT')
  return {
    data, stateFile: join(data, 'company.json'), lockFile: join(data, 'company.lock'), erpPort: port('NEXGILE_DEV_COMPANY_ERP_PORT'), container: 'nexgile-company-erp',
    cluster: { binDir: found.dir, dir: join(data, 'company-pg'), port: pg, logFile: join(data, 'logs', 'company-postgres.log'), owner: clusterOwner() },
  }
}
const readState = ({ stateFile }: Place): State | null => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) as State } catch { return null } }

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

async function startPostgres({ cluster }: Place): Promise<void> {
  const there = await listening(cluster)
  if (there.kind === 'postgres') {
    if (there.ours) return
    throw new WrongUse(`Another PostgreSQL listens on port ${cluster.port}. Give this one another port: NEXGILE_DEV_COMPANY_PG_PORT=${cluster.port + 100} bun run company:dev`)
  }
  if (!clusterExists(cluster.dir)) {
    makeCluster(cluster, 'NEXGILE_DEV_COMPANY_PG_DIR')
    // the rows can be made again at any time, so nobody waits for the disk
    appendFileSync(join(cluster.dir, 'postgresql.conf'), '\n# Written by `bun run company:dev`\nfsync = off\nsynchronous_commit = off\nfull_page_writes = off\nwal_level = minimal\nmax_wal_senders = 0\nmax_wal_size = 4GB\nshared_buffers = 256MB\n')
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

async function up(args: CompanyArgs, place: Place, say: (line: string) => void): Promise<void> {
  const began = performance.now()
  const wish = { size: args.size, seed: args.seed }
  const why = args.standIns ? 'you asked for stand-ins' : await whyNoDocker()
  const erp: State['erp'] = why === null ? 'container' : 'stand-in'
  let company: Company | null = null
  const made = (): Company => (company ??= makeCompany(wish))
  // a start that is stopped in the middle leaves no state behind that says something else than what lies there
  rmSync(place.stateFile, { force: true })
  const later = async (system: SystemName, before: Promise<string | null>, install: () => Promise<unknown>): Promise<void> => {
    if ((await before) === markOf(wish)) return say(`${system}: is there`)
    const from = performance.now()
    await install()
    say(`${system}: made in ${((performance.now() - from) / 1_000).toFixed(0)} s`)
  }
  const inPostgres = async (system: SystemName): Promise<void> => {
    await open(place, databaseOf(system)).catch(() => {})
    await later(system, markIn(adminUrl(place), databaseOf(system)), () => installInPostgres({ adminUrl: adminUrl(place), database: databaseOf(system), company: made(), systems: [system] }))
  }
  await Promise.all([
    startPostgres(place).then(async () => { await inPostgres('crm'); if (erp === 'stand-in') await inPostgres('erp') }),
    ...(erp === 'container' ? [startSqlServer(place.container, place.erpPort).then(() => later('erp', markInSqlServer(place.container), () => installInSqlServer(place.container, made())))] : []),
  ])
  writeFileSync(place.stateFile, `${JSON.stringify({ ...wish, erp } satisfies State)}\n`)
  if (why !== null) say(`The ERP lies in the PostgreSQL, with the same tables and rows, because ${why}. Statements for SQL Server cannot be tried with it.`)
  say(`Lumina Lamps is there after ${((performance.now() - began) / 1_000).toFixed(0)} s: ${SIZES[args.size].orders.toLocaleString('en-US')} orders, number ${args.seed}.`)
  say('What to type into "Add a database": `bun run company:dev status`. The known answers: `bun run company:dev answers`.')
}

async function isUp(place: Place, system: SystemName, state: State | null): Promise<boolean> {
  try {
    if (system === 'erp' && state?.erp === 'container') return (await stateOf(place.container)) === 'running' && (await markInSqlServer(place.container)) !== null
    await ask(addressOf(adminUrl(place), databaseOf(system)), 'select 1')
    return true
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
    const inContainer = system === 'erp' && state.erp === 'container'
    const title = system === 'erp' && !inContainer ? 'ERP (PostgreSQL, in the place of a SQL Server)' : TITLES[system]
    say(`${title}: ${isThere ? 'answers' : 'is away'}`)
    say(`  host 127.0.0.1, port ${inContainer ? place.erpPort : place.cluster.port}, database ${inContainer ? ERP_DATABASE : databaseOf(system)}, schema ${system === 'erp' ? 'dbo' : 'crm'}, no encryption`)
  }
  say(`Accounts of each: ${Object.values(LOGINS).map(({ name, password }) => `${name} with ${password}`).join(', ')}`)
  say(`  ${LOGINS.reader.name} sees every row, ${LOGINS.person.name} the rows of the person it asks for (${ASKERS.join(', ')}), and ${LOGINS.writer.name} may change them, which a connection refuses.`)
  return all
}

const textOfAnswer = (answer: Answer, { unit }: Question): string => ('refused' in answer ? `refused: may not ask ${answer.refused.join(' and ')}` : answer.rows.length === 0 ? 'nothing' : answer.rows.map(([name, value]) => `${name === null ? '' : `${name}: `}${value.toLocaleString('en-US')} ${unit}`).join(', '))
function answers(args: CompanyArgs, state: State, say: (line: string) => void): void {
  const questions = readQuestions().filter(({ id }) => args.question === null || id === args.question)
  if (questions.length === 0) throw new WrongUse(`There is no question “${args.question}” in infra/dev/company/questions.yaml`)
  const company = makeCompany(state)
  const ways = ASKERS.map((person) => [person, answersOf(company, questions, person)] as const)
  for (const question of questions) {
    say(`${question.id}: ${question.question}`)
    for (const [person, found] of ways) say(`  ${person}: ${textOfAnswer(found.get(question.id)!, question)}`)
  }
}

/** Both tidy schemas, in a database of their own beside the systems. */
async function check(place: Place, state: State, say: (line: string) => void): Promise<boolean> {
  const company = makeCompany(state)
  const database = 'lumina_check'
  await installInPostgres({ adminUrl: adminUrl(place), database, company, withTruth: true })
  try {
    const questions = readQuestions()
    const right = answersOf(company, questions)
    const { default: pg } = await import('pg')
    const client = new pg.Client({ connectionString: addressOf(adminUrl(place), database) })
    await client.connect()
    let wrong = 0
    try {
      for (const question of questions) {
        const answer = right.get(question.id)!
        if ('refused' in answer) continue
        for (const [schema, name] of [[TRUTH, 'the truth'], [SOURCES, 'the systems']] as const) {
          const found = await askSql((text) => client.query(text), question, { schema })
          if (isSame(found, answer.rows)) continue
          wrong++
          say(`${question.id}: ${JSON.stringify(answer.rows)} is counted, and ${JSON.stringify(found)} is asked of ${name}`)
        }
      }
    } finally { await client.end() }
    say(`${questions.length} questions, ${wrong} ${wrong === 1 ? 'answer that differs' : 'answers that differ'}.`)
    return wrong === 0
  } finally { await removeFromPostgres(adminUrl(place), database) }
}

async function stopOne(place: Place, state: State | null, system: SystemName): Promise<void> {
  if (system === 'erp' && state?.erp === 'container') await docker(['stop', '--time', '5', place.container])
  else await shut(place, databaseOf(system))
}
async function stopAll(place: Place, say: (line: string) => void): Promise<void> {
  if ((await stateOf(place.container)) === 'running') await docker(['stop', '--time', '5', place.container])
  if (clusterExists(place.cluster.dir) && lockOf(place.cluster.dir) === 'held') {
    const stopped = stopCluster(place.cluster)
    if (!stopped.ok) throw new Error(stopped.says)
  }
  say('Lumina Lamps is stopped. Its rows stay: the next start takes a few seconds.')
}

export async function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env, say: (line: string) => void = console.log): Promise<number> {
  const args = parseArgs(argv)
  const place = placeFor(env)
  const state = readState(place)
  const started = (): State => { if (!state) throw new WrongUse('Lumina Lamps was not started here yet: `bun run company:dev`'); return state }
  switch (args.command) {
    case 'up': await withLock(place, () => up(args, place, say)); return 0
    case 'status': return (await status(place, say)) ? 0 : 1
    case 'answers': answers(args, state ?? { size: args.size, seed: args.seed, erp: 'stand-in' }, say); return 0
    case 'check': { const known = started(); return (await withLock(place, () => check(place, known, say))) ? 0 : 1 }
    case 'start': {
      const [system, known] = [args.system!, started()]
      if (system === 'erp' && known.erp === 'container') await startSqlServer(place.container, place.erpPort)
      else { await startPostgres(place); await open(place, databaseOf(system)) }
      say(`${TITLES[system]} answers again.`)
      return 0
    }
    case 'stop':
      if (args.system === null) await withLock(place, () => stopAll(place, say))
      else { await stopOne(place, started(), args.system); say(`${TITLES[args.system]} is away. \`bun run company:dev start ${args.system}\` brings it back.`) }
      return 0
    case 'reset':
      if (!args.yes) throw new WrongUse('This deletes the databases of Lumina Lamps on this machine: `bun run company:dev reset --yes`')
      await withLock(place, async () => {
        await stopAll(place, () => {})
        if ((await stateOf(place.container)) !== 'missing') await docker(['rm', '-f', '-v', place.container])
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
