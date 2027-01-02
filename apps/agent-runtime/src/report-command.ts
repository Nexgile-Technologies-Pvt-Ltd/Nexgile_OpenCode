/**
 * `report`: how this installation is, in one text that a customer can read and then give to whoever helps them. docs/agents/report.md is the guide.
 *
 * It is for the day on which something is broken. So it needs no settings that can be read, no database that answers and no program that runs: each of
 * them that does not work is what the report says, and the rest stands there all the same. It changes nothing, sends nothing, and asks no model.
 *
 * It holds no name, address, text or secret of the customer. What they have named themselves has a number, and which number is which area is printed
 * beside the report and not in it.
 */
import { writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { totalmem } from 'node:os'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { keysInUse } from '@nexgile/agent-runtime/keys'
import { OWN_CODES, readAreaReport, reportDatabase } from '@nexgile/agent-runtime/report'
import { listAreas, openStore, readAreaStanding, type Store } from '@nexgile/agent-runtime/store'
import { stringify } from 'yaml'
import { errorWords } from './log.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { type Objects, objectsForCommand } from './objects-part.ts'
import { DEFAULT_SETTINGS, listenAt, parseSettings, readGroups, schemas, type Settings, SettingsError, type SettingsProblem, settingsText } from './settings.ts'
import { doubtsIn } from './settings-doubts.ts'
import { shapeOf } from './settings-shape.ts'
import { VERSION } from './version.ts'

export const REPORT_USAGE = `Usage: report [--settings <file>] [--to <file>]
How this installation is, for whoever helps you: versions, settings, tables, what waits and what fails. Read it before you give it away.
No name, address, text or secret of yours is in it. It changes nothing and sends nothing.`

export interface ReportCommand {
  settings?: string
  to?: string
}

/** Null: this is no such command. */
export function readReportCommand(args: string[]): ReportCommand | null {
  try {
    const { settings, to } = parseArgs({ args, options: { settings: { type: 'string' }, to: { type: 'string' } }, allowPositionals: false }).values
    return settings === '' || to === '' ? null : { ...(settings !== undefined && { settings }), ...(to !== undefined && { to }) }
  } catch {
    return null
  }
}

type Facts = Record<string, unknown>
/** A part that says nothing in this time is not waited for. */
const PATIENCE_MS = 30_000
/** With more areas, the first ones and the numbers of all say enough, and nobody reads more. */
const MOST_AREAS = 100
/** What changes how a program of Bun or of the Runtime works. Whether it is set, and never what it is. */
const VARIABLES = [
  'NEXGILE_AGENTS_SETTINGS', 'NEXGILE_AGENTS_LISTEN', 'NEXGILE_AGENTS_DATABASE_OWNER_URL', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'TZ',
  'BUN_CONFIG_MAX_HTTP_REQUESTS', 'BUN_JSC_heapSize', 'KUBERNETES_SERVICE_HOST',
]

/** The kind of an error or its code. Its text can hold anything, such as an address. */
const nameOfError = (err: unknown): string => String(errorWords(err).code ?? errorWords(err).error)

async function part<T>(read: () => Promise<T>): Promise<T | Facts> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<Facts>((done) => (timer = setTimeout(done, PATIENCE_MS, { notRead: 'no_answer' })))
  try {
    return await Promise.race([read(), late])
  } catch (err) {
    return { notRead: nameOfError(err), ...(errorWords(err).at !== undefined && { at: errorWords(err).at }) }
  } finally {
    clearTimeout(timer)
  }
}

const program = (env: Environment): Facts => ({
  version: VERSION,
  bun: Bun.version,
  system: `${process.platform} ${process.arch}`,
  processors: navigator.hardwareConcurrency,
  memoryMb: Math.round(totalmem() / 1_048_576),
  // what a container may have at most. Without a limit it is the whole machine, or a number that means nothing
  memoryLimitMb: ((limit) => (limit > 0 && limit < totalmem() ? Math.round(limit / 1_048_576) : null))(process.constrainedMemory?.() ?? 0),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  variablesThatAreSet: VARIABLES.filter((name) => env[name]),
})

interface Read {
  facts: Facts
  /** Null: the file cannot be used as it is. */
  settings: Settings | null
  /** As far as the file says where it is, also when something else in it is wrong. */
  databaseUrl: string | null
  /** The areas by the numbers of the settings. */
  areas: string[]
}

function readFile(path: string, env: Environment): Read {
  const nothing = (facts: Facts): Read => ({ facts, settings: null, databaseUrl: null, areas: [] })
  let text: string
  try {
    text = settingsText(path)
  } catch (err) {
    // its message has the address of the file and the code of the machine
    return nothing({ canBeUsed: false, why: err instanceof SettingsError ? /\(([A-Z]+)\)$/.exec(err.problems[0]!.message)?.[1] ?? 'it is written in UTF-16' : nameOfError(err) })
  }
  const source = { file: resolve(path), folder: dirname(resolve(path)), env }
  let problems: readonly SettingsProblem[] = []
  let settings: Settings | null = null
  try {
    settings = parseSettings(text, source)
  } catch (err) {
    if (!(err instanceof SettingsError)) throw err
    problems = err.problems
  }
  try {
    const { given, found } = readGroups(text, schemas(source))
    const { written, areas, say } = shapeOf(given, source)
    const doubts = doubtsIn(text, source)
    return {
      settings,
      databaseUrl: (found.database as Settings['database'] | undefined)?.url ?? null,
      areas,
      facts: { canBeUsed: settings !== null, ...(problems.length > 0 && { problems: problems.map(say) }), ...(doubts.length > 0 && { doubts: doubts.map(({ field, line, message }) => say({ field, message, ...(line !== undefined && { line }) })) }), written },
    }
  } catch (err) {
    if (!(err instanceof SettingsError)) throw err
    // it is no YAML, and the message names the kind of the mistake and its line
    return nothing({ canBeUsed: false, problems: err.problems.map(({ line, message }) => ({ ...(line !== undefined && { line }), message })) })
  }
}

/** Asks this machine itself. `fetch` of Bun would go to the proxy of the company, where `NO_PROXY` does not name 127.0.0.1. */
const askHere = (host: string, port: number, path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const asked = get({ host, port, path, signal: AbortSignal.timeout(10_000) }, (answer) => {
      let text = ''
      answer.setEncoding('utf8')
      answer.on('data', (piece: string) => (text += piece)).on('end', () => resolve(text)).on('error', reject)
    })
    asked.on('error', reject)
  })

/** What the program says that runs on this machine, or in this container. Another one cannot be asked by this name. */
async function readyHere({ host, port }: { host: string; port: number }, path: string): Promise<Facts> {
  try {
    const { ready, stopping, parts } = JSON.parse(await askHere(host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host, port, `${path}/health/ready`)) as Facts
    return { answers: true, ready, stopping, parts }
  } catch (err) {
    return { answers: false, why: nameOfError(err) }
  }
}

async function objectStore({ values, copies }: Objects, settings: Settings): Promise<Facts> {
  const check = async (kind: string, store: Objects['values']): Promise<Facts> => {
    const began = performance.now()
    return { kind, ...(await part(async () => (await store.check(), { works: true, answeredAfterMs: Math.round(performance.now() - began) }))) }
  }
  return { values: await check(settings.objects.kind, values), copiesOfTheRecord: copies && settings.record.copies ? await check(settings.record.copies.kind, copies) : null }
}

/** A code that is not ours can name something of the customer, so those are counted together. */
function withOwnCodes(steps: ReadonlyArray<{ kind: string; code: string; times: number }>): Facts[] {
  const times = new Map<string, { kind: string; code: string; times: number }>()
  for (const step of steps) {
    const code = OWN_CODES.has(step.code) || step.code === 'none' ? step.code : '(a code of a package, a function or a system)'
    const there = times.get(`${step.kind} ${code}`)
    if (there) there.times += step.times
    else times.set(`${step.kind} ${code}`, { ...step, code })
  }
  return [...times.values()]
}

async function areasOf(store: Store, settings: Settings, numbered: string[]): Promise<Facts> {
  const now = new Date()
  const rows = await store.asAdministrator((tx) => listAreas(tx), 'report.areas')
  // the numbers of the settings first, and behind them the areas that the settings do not name any more
  for (const { id } of rows) if (!numbered.includes(id)) numbered.push(id)
  const all: Facts = {}
  for (const row of rows.toSorted((a, b) => numbered.indexOf(a.id) - numbered.indexOf(b.id)).slice(0, MOST_AREAS)) {
    const inSettings = settings.areas.find(({ id }) => id === row.id)
    all[String(numbered.indexOf(row.id) + 1)] = {
      closed: row.closedAt !== null,
      madeAt: row.createdAt,
      ...(inSettings && { forTests: inSettings.forTests, partsOfTheSettings: inSettings.features }),
      ...(await part(async () => {
        const { failedSteps, ...report } = await store.inArea(row.id, (tx) => readAreaReport(tx, now), 'report.area')
        return { ...report, failedSteps: withOwnCodes(failedSteps), now: await store.inArea(row.id, (tx) => readAreaStanding(tx, now), 'report.standing') }
      })),
    }
  }
  return { count: rows.length, ...(rows.length > MOST_AREAS && { shown: MOST_AREAS }), ...all }
}

/** What only the program can read, because its tables and its login have to be right for it. */
async function inside(settings: Settings, objects: Objects, numbered: string[]): Promise<Facts> {
  let store: Store
  try {
    store = await openStore({ url: settings.database.url, objects: objects.values, connections: 2 })
  } catch (err) {
    return { areas: { notRead: nameOfError(err) } }
  }
  try {
    return {
      encryptionKeys: await part(async () => {
        const places: Record<string, number> = {}
        for (const { place, needs } of await keysInUse({ store, keys: settings.encryptionKeys })) if (place !== 'missing' || Object.keys(needs).length > 0) places[place] = (places[place] ?? 0) + 1
        return places
      }),
      areas: await part(() => areasOf(store, settings, numbered)),
    }
  } finally {
    await store.close()
  }
}

/** All that the report says, and the areas of the customer in the order of their numbers. */
export async function makeReport(path: string, env: Environment, now = new Date()): Promise<{ facts: Facts; areas: string[] }> {
  const { facts: file, settings, databaseUrl, areas } = readFile(path, env)
  const listen = settings?.listen ?? listenAt(4150, env.NEXGILE_AGENTS_LISTEN).parse(undefined)
  const objects = settings && (await part(() => objectsForCommand(settings, env)))
  const isOpen = (found: Objects | Facts | null): found is Objects => found !== null && !('notRead' in found)
  const facts: Facts = {
    report: 1,
    at: now,
    program: program(env),
    settings: file,
    runningHere: await readyHere(listen, settings?.address.path ?? ''),
    database: databaseUrl === null ? { notRead: 'the settings do not say where it is' } : await part(() => reportDatabase(databaseUrl)),
    objectStore: isOpen(objects) ? await objectStore(objects, settings!) : (objects ?? { notRead: 'the settings cannot be used' }),
    ...(isOpen(objects) ? await inside(settings!, objects, areas) : {}),
  }
  return { facts, areas }
}

const HEAD = `How this installation of the Nexgile agent Runtime is, for whoever helps you with it.
Read it before you give it away. It holds no name, address, text or secret of yours: in their places stand a number, or a word in brackets.
What each line means: docs/agents/report.md. The log goes with it: docs/agents/log.md.`

/** Runs the command; the answer is the exit code. 1: the file could not be written. What is broken in the installation is no failure of the report. */
export async function reportCommand({ settings = undefined, to }: ReportCommand, output: Output, env: Environment): Promise<number> {
  const { facts, areas } = await makeReport(settings ?? (env.NEXGILE_AGENTS_SETTINGS || DEFAULT_SETTINGS), env)
  const text = `${HEAD.split('\n').map((line) => `# ${line}`).join('\n')}\n${stringify(facts, { lineWidth: 0 })}`
  if (to === undefined) output.out(text.trimEnd())
  else {
    try {
      writeFileSync(to, text, { flag: 'wx', mode: 0o600 })
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException
      output.err(code === 'EEXIST' ? `${to} is there already. Name a new file.` : `${to} could not be written (${code ?? 'unknown error'})`)
      return 1
    }
    output.err(`${to} has the report. Read it before you give it away.`)
  }
  if (areas.length > 0) output.err(`For you alone, and not in the report: ${areas.slice(0, MOST_AREAS).map((area, at) => `${at + 1} is the area ${area}`).join(', ')}${areas.length > MOST_AREAS ? ` and so on` : ''}.`)
  return 0
}
