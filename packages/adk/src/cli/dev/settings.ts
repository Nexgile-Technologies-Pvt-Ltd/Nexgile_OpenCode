/**
 * The settings of the Runtime of one folder. Most of them are always the same. What a run needs beside its package, a model and the
 * addresses of business systems, comes from `.nexgile-dev.yaml` beside the package, in the words of the settings of a Runtime
 * (docs/agents/runtime.md), or from a key of a vendor in the environment.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Document, type Node, visit } from 'yaml'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { rolesAtWork } from '@nexgile/agent-spec/test-report'
import type { Call, Option, Surroundings } from '../command.ts'
import { fileError, wrongUse } from '../exit.ts'
import type { Finding } from '../findings.ts'
import { shown } from '../folder.ts'
import { addressOf } from '../http.ts'
import type { Database } from './database.ts'
import type { Place } from './place.ts'

export const DEV_FILE = '.nexgile-dev.yaml'
export const AREA = 'development'
/** The recording that the Runtime plays, beside its settings. */
export const PLAYED = 'recording.json'

/** Three, because who starts a run may not approve what it does, and an action can need the yes of two. They are those of the Runtime. */
export const PEOPLE = ['developer@localhost', 'colleague@localhost', 'second-colleague@localhost'] as const
/** Everybody may do everything here. The rules that hold for one person in one run hold all the same. */
export const ROLES = ['administrator', 'operator', 'builder', 'approver', 'auditor']

export const MODEL_OPTIONS: Record<string, Option> = {
  model: { value: '<name>', says: 'The model that answers, as its service calls it. Without it: a small one of the vendor whose key is there.' },
  'model-service': { value: '<address>', says: 'A service that speaks like the API of OpenAI, such as http://127.0.0.1:11434/v1. Its calls count as free.' },
  'model-key': { value: '<variable>', says: 'The name of the variable with your key for this service. Without it, no key is sent.' },
}

/** Small and cheap ones: whoever wants another says so. `judge`: another one, because no model judges what it wrote itself. */
const VENDORS = [
  { variable: 'ANTHROPIC_API_KEY', model: 'claude-haiku-5-5', judge: 'claude-sonnet-5-6', connection: { kind: 'anthropic', key: { env: 'ANTHROPIC_API_KEY' } } },
  { variable: 'OPENAI_API_KEY', model: 'gpt-6-luna', judge: 'gpt-6.1-terra', connection: { kind: 'openai-compatible', address: 'https://api.openai.com/v1', key: { env: 'OPENAI_API_KEY' }, api: 'responses' } },
] as const

/**
 * What one unit is about worth in US dollars, rounded down, so that a budget is rather too small than too large. Good enough for trying a
 * package; a Runtime in which people work has the rates that somebody wrote there.
 */
const ROUGH_RATES: Record<string, string> = { AUD: '0.6', CAD: '0.7', CHF: '1', CNY: '0.13', CZK: '0.04', DKK: '0.14', EUR: '1', GBP: '1.2', HUF: '0.0025', INR: '0.01', JPY: '0.006', NOK: '0.09', NZD: '0.5', PLN: '0.25', SEK: '0.09', SGD: '0.7' }

type Group = Record<string, unknown>
const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A model for each role that has none in the file. */
export interface OwnModel {
  connection: Group
  model: string
  /** The one that judges what `model` wrote. Without it there is only one model. */
  judge?: string
  prices?: Group
  /** For people. */
  says: string
}

export function ownModel({ options }: Pick<Call, 'options'>, { env }: Surroundings): OwnModel | null {
  const { model, 'model-service': service, 'model-key': variable } = options
  if (service === undefined) {
    if (variable !== undefined) throw wrongUse('--model-key belongs to --model-service. The keys of Anthropic and OpenAI are taken from ANTHROPIC_API_KEY and OPENAI_API_KEY.')
    const vendor = VENDORS.find((one) => env[one.variable])
    if (vendor) {
      const answers = model ?? vendor.model
      return { connection: vendor.connection, model: answers, judge: answers === vendor.judge ? vendor.model : vendor.judge, says: `${answers}, with the key in ${vendor.variable}` }
    }
    if (model !== undefined) throw wrongUse('--model needs a key in ANTHROPIC_API_KEY or OPENAI_API_KEY, or the address of a service: --model-service http://127.0.0.1:11434/v1.')
    return null
  }
  if (model === undefined) throw wrongUse('--model-service needs the name of a model there: --model <name>.')
  const { href, host } = addressOf(service, '--model-service', { address: 'http://127.0.0.1:11434/v1', key: 'the key', how: 'give the name of a variable with the key: --model-key <variable>', what: 'a service' })
  if (variable !== undefined && !/^[a-z_]\w*$/i.test(variable)) throw wrongUse('--model-key takes the name of a variable. The key itself would stay in the history of the shell.')
  if (variable !== undefined && !env[variable]) throw wrongUse(`The variable ${variable} is empty or not set. It has your key for ${host}.`)
  return { connection: { kind: 'openai-compatible', address: href, key: variable === undefined ? 'none' : { env: variable } }, model, prices: { input: '0', output: '0' }, says: `${model} at ${host}` }
}

/** The names that this file may have at its top, and below `models`. What is in them, the Runtime checks. */
const FIELDS = ['boxes', 'connections', 'content', 'events', 'features', 'hashKeys', 'models', 'network', 'office', 'secrets', 'testWorkers', 'timeZone']
const MODEL_FIELDS = ['connections', 'exchangeRates', 'roles']

export interface DevFile {
  /** As people see it. */
  name: string
  value: Group
  findings: Finding[]
  /** Its text, to see whether it is another one. */
  state: string
  /** Where a field of the Runtime's settings stands in this file. Null: `dev` itself has written it. */
  findingFor(field: string, message: string): Finding | null
}

const WINDOWS_PATH = 'Between double quotes, "\\" begins a sign that is written out, such as "\\n" for a new line. Write a path of Windows between single quotes, or with "/": \'C:\\tools\\server.exe\', "C:/tools/server.exe".'
const SAID: Partial<Record<string, string>> = { DUPLICATE_KEY: 'The same setting is there twice.', BAD_DQ_ESCAPE: WINDOWS_PATH }
/** What `"C:\new"` is for YAML: a drive, and then a sign that stands in no path. So is `"C:\Program Files"`, where `\P` is a sign between two paragraphs. */
const SLIPPED = /^[a-z]:[\p{Cc}\p{Zl}\p{Zp}\u00a0]/iu

export function readDevFile(folder: string, given: string | undefined, { cwd }: Surroundings): DevFile {
  const path = given === undefined ? resolve(folder, DEV_FILE) : resolve(cwd, given)
  const name = shown(path, cwd)
  if (!existsSync(path)) {
    if (given !== undefined) throw wrongUse(`There is no file ${name}.`)
    return { name, value: {}, findings: [], state: '', findingFor: () => null }
  }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    throw fileError(err, name, 'read')
  }
  const lines = new LineCounter()
  const document = parseDocument(text, { lineCounter: lines, prettyErrors: false, logLevel: 'error' })
  const at = (offset: number, place: string, message: string, code = 'wrong_setting'): Finding => {
    const { line, col } = lines.linePos(offset)
    return { file: name, line, column: col, code, severity: 'error', place, message }
  }
  // the words of the library can repeat a part of the text, and that may be a key in the wrong place
  const errors = document.errors.filter(({ code, pos: [offset] }, n, all) => code !== 'BAD_DQ_ESCAPE' || all.findIndex((one) => one.code === code && lines.linePos(one.pos[0]).line === lines.linePos(offset).line) === n)
  const findings = errors.slice(0, 5).map(({ pos: [offset], code }) => at(offset, '', SAID[code] ?? `This is no YAML (${code.toLowerCase().replaceAll('_', ' ')}).`))
  visit(document, { Scalar: (_, { type, value, range }) => void (type === 'QUOTE_DOUBLE' && SLIPPED.test(String(value)) && findings.push(at(range![0], '', WINDOWS_PATH))) })
  const read: unknown = findings.length > 0 ? null : document.toJS({ maxAliasCount: 100 })
  const value = isGroup(read) ? read : {}
  const say = (place: string, message: string) => findings.push(at(offsetOf(document, place), place, message))
  if (findings.length === 0 && read !== null && !isGroup(read)) say('', `This file has no settings. Possible are ${FIELDS.join(', ')}.`)
  const check = (group: Group, before: string, known: readonly string[]) => {
    for (const field of Object.keys(group)) if (!known.includes(field)) say(`${before}${field}`, `There is no such setting here. Possible are ${known.join(', ')}.`)
  }
  check(value, '', FIELDS)
  if (isGroup(value.models)) check(value.models, 'models.', MODEL_FIELDS)
  else if ((value.models ?? null) !== null) say('models', `This is a group with ${MODEL_FIELDS.join(', ')}.`)
  checkTestWorkers(value, say)
  checkPrograms(value, say)
  return {
    name, value, findings,
    state: text,
    findingFor(field, message) {
      const own = ownName(field)
      return own !== null && Object.hasOwn(value, own.split('.', 1)[0]!) ? at(offsetOf(document, own), own, inThisFile(message)) : null
    },
  }
}

/** How `test` starts the workers with the functions of the person: by the name of the connection, the program and its arguments. */
function checkTestWorkers({ testWorkers: workers, connections }: Group, say: (place: string, message: string) => void): void {
  if ((workers ?? null) === null) return
  if (!isGroup(workers)) return say('testWorkers', 'This is a group with the names of connections of the kind "worker".')
  for (const [name, one] of Object.entries(workers)) {
    const place = `testWorkers.${name}`
    const connection = isGroup(connections) && Object.hasOwn(connections, name) ? connections[name] : null
    if (!isGroup(connection) || connection.kind !== 'worker') say(place, `There is no connection "${name}" of the kind "worker" in this file.`)
    else if (!isGroup(one) || Object.keys(one).join() !== 'command' || !isCommand(one.command)) say(place, 'Write { command: [<program>, <argument>, …] } here. It is started in the folder of this file.')
  }
}
const isCommand = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === 'string') && value[0] !== ''

/** The commands of a file without findings, by the names of the connections. */
export const testWorkersIn = ({ value }: Pick<DevFile, 'value'>): ReadonlyMap<string, readonly string[]> =>
  new Map(Object.entries((value.testWorkers ?? {}) as Record<string, { command: string[] }>).map(([name, { command }]) => [name, command]))

/** An MCP server that is a program of this machine. */
export interface LocalProgram {
  command: readonly string[]
  /** Names of variables that it gets beside those that every program gets. */
  env: readonly string[]
}

const isVariables = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === 'string' && /^[a-z_]\w*$/i.test(name))
/** It gets both from `dev`, and there are no headers on the way to a program. */
const NOT_FOR_PROGRAMS = ['url', 'sign_in', 'tls', 'pass_on']

/** A connection whose MCP server `dev` starts itself: `program` in place of an address and a secret (docs/agents/dev.md). */
function checkPrograms({ connections }: Group, say: (place: string, message: string) => void): void {
  if (!isGroup(connections)) return
  for (const [name, one] of Object.entries(connections)) {
    if (!isGroup(one) || !Object.hasOwn(one, 'program')) continue
    const { kind, program, secret, settings } = one
    const place = `connections.${name}`
    if (kind !== 'mcp') say(`${place}.program`, 'Only a connection of the kind "mcp" can be a program of this machine.')
    else if (!isGroup(program) || Object.keys(program).some((field) => !['command', 'env'].includes(field)) || !isCommand(program.command) || !isVariables(program.env ?? [])) {
      say(`${place}.program`, 'Write { command: [<program>, <argument>, …] } here, and with "env" the names of the variables that it needs, never their values: { command: […], env: [<variable>, …] }. It is started in the folder of this file.')
    }
    if (secret !== undefined) say(`${place}.secret`, 'A program gets its keys as variables. Write the name of the variable into "env" of the program.')
    for (const field of isGroup(settings) ? NOT_FOR_PROGRAMS.filter((field) => Object.hasOwn(settings, field)) : []) say(`${place}.settings.${field}`, 'This is for a server with an address. A program of this machine has none, and nobody signs in to it.')
  }
}

/** The programs of a file without findings, by the names of the connections. */
export const programsIn = ({ value: { connections } }: Pick<DevFile, 'value'>): ReadonlyMap<string, LocalProgram> =>
  new Map(Object.entries(isGroup(connections) ? connections : {}).flatMap(([name, one]) => (isGroup(one) && isGroup(one.program) ? [[name, { env: [], ...one.program } as unknown as LocalProgram] as const] : [])))

/** For the Runtime, such a program is a server with an address on this machine. Without `servers` nobody starts it, so it is not there. */
function withAddresses(connections: unknown, servers: RuntimeServers | null): unknown {
  if (!isGroup(connections)) return connections
  return Object.fromEntries(Object.entries(connections).flatMap(([name, one]): Array<[string, unknown]> => {
    if (!isGroup(one) || !isGroup(one.program)) return [[name, one]]
    if (servers === null) return []
    const { program: _, settings, ...rest } = one
    return [[name, { ...rest, settings: { ...(isGroup(settings) ? settings : {}), url: servers.addressOf(name), sign_in: 'bearer' }, secret: { env: SERVERS_KEY } }]]
  }))
}

/** The name in this file of a field in the settings of the Runtime. */
function ownName(field: string): string | null {
  if (field.startsWith(`areas.${AREA}.`)) return field.slice(`areas.${AREA}.`.length)
  if (field.startsWith(`models.areas.${AREA}`)) return `models.roles${field.slice(`models.areas.${AREA}`.length)}`
  return /^(?:boxes|models|network|office|secrets)\b/.test(field) ? field : null
}

/** The Runtime names places of its own settings. In this file what belongs to the area stands at the top. */
const inThisFile = (message: string): string =>
  message.replaceAll(`in "areas.${AREA}"`, 'at the top of this file').replaceAll(`models.areas.${AREA}`, 'models.roles').replaceAll(`areas.${AREA}.`, '')

/** Where a field begins, or the nearest group around it. A name can have a dot in it. */
function offsetOf(document: Document, field: string): number {
  let node: unknown = document.contents
  let offset = 0
  for (let rest = field; rest !== ''; ) {
    let name: string
    if (isSeq(node)) {
      name = rest.split('.', 1)[0]!
      node = node.items[Number(name)]
      offset = (node as Node | undefined)?.range?.[0] ?? offset
    } else {
      const pair = isMap(node) && node.items.find(({ key }) => isScalar(key) && `${rest}.`.startsWith(`${String(key.value)}.`))
      if (!pair || !isScalar(pair.key)) return offset
      name = String(pair.key.value)
      node = pair.value
      offset = pair.key.range?.[0] ?? offset
    }
    rest = rest.slice(name.length + 1)
  }
  return offset
}

/** `{ file: ./key.txt }` is meant from this file on, and the settings of the Runtime lie somewhere else. */
function wholePaths(value: unknown, at: (path: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => wholePaths(item, at))
  if (!isGroup(value)) return value
  const names = Object.keys(value)
  if (names.length === 1 && names[0] === 'file' && typeof value.file === 'string') return { file: at(value.file) }
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, name === 'certificates' && Array.isArray(item) ? item.map((path) => (typeof path === 'string' ? at(path) : path)) : wholePaths(item, at)]))
}

/** The roles of models that the agents and the steps of a package need. One that only stands in for another can stay empty: the same model would be away at the same time. */
export const modelRoles = (pkg: Pick<AgentPackage, 'agents' | 'workflows' | 'judges'>): string[] => rolesAtWork(pkg)
/**
 * The models that say what a text is about and whether it is against a rule in words, when the content rules of a package ask for that
 * (docs/agents/only-these-topics.md#who-decides, docs/agents/checks-by-a-model.md). No agent names them, so without this line they would be missing on this machine alone.
 */
export const topicRoles = ({ manifest }: { manifest?: Pick<AgentPackage['manifest'], 'content_rules'> | undefined }): string[] => {
  const { only_topics, topics = [], judged } = manifest?.content_rules ?? {}
  return [...new Set([...(only_topics || topics.length > 0 ? ['judge'] : []), ...(judged ? [judged.model ?? 'judge'] : [])])]
}

/** The variable with the key of the workers. When it is there, they come from this machine to the Runtime of the tests. */
export const WORKER_KEY = 'NEXGILE_DEV_WORKER_KEY'
/** The variable with the key of the service that makes sealed boxes, when `dev` has started one (`boxes.ts`). */
export const BOXES_KEY = 'NEXGILE_DEV_BOXES_KEY'
/** The variable with the key of the programs that are MCP servers. */
const SERVERS_KEY = 'NEXGILE_DEV_SERVERS_KEY'

/** Where the Runtime finds the MCP servers that `dev` has started. */
export interface RuntimeServers {
  key: string
  addressOf(name: string): string
}

export interface RuntimeSettings {
  text: string
  /** The secrets that `dev` made. */
  env: Record<string, string>
  /** Roles of the package for which there is no model. */
  withoutModel: string[]
  /** A run can begin with a file. */
  takesFiles: boolean
  /** Scripts can run. */
  hasBoxes: boolean
}

/** `judges`: the roles that judge what the others wrote, so they get another model when there is one. */
export function runtimeSettings(place: Place, file: DevFile, { port, database, model, roles, judges = [], around, recording = null, workerKey = null, servers = null, boxes = null, seen = (path) => path }: { port: number; database: Pick<Database, 'ownerUrl' | 'programUrl'>; model: OwnModel | null; roles: readonly string[]; judges?: readonly string[]; around: Surroundings; recording?: 'record' | 'play' | null; workerKey?: string | null; servers?: RuntimeServers | null; boxes?: { address: string; key: string } | null; seen?: (path: string) => string }): RuntimeSettings {
  const { keys } = place
  const from = dirname(resolve(around.cwd, file.name))
  const own = wholePaths(file.value, (path) => seen(resolve(from, path))) as Group
  // what is no group goes on as it is: the Runtime says what is wrong with it
  const beside = (value: unknown, more: Group): unknown => ((value ?? null) === null ? more : isGroup(value) ? { ...more, ...value } : value)
  const connections = withAddresses(own.connections, servers)
  const models = isGroup(own.models) ? own.models : {}
  const chosen = isGroup(models.roles) ? models.roles : {}
  const missing = roles.filter((role) => !Object.hasOwn(chosen, role))
  // a service that the person names goes before one that `dev` has started
  const ownBoxes = own.boxes ?? (boxes ? { address: boxes.address, key: { env: BOXES_KEY } } : undefined)
  const takesFiles = Array.isArray(own.features) && own.features.includes('files')
  const features = ownBoxes !== undefined && (own.features === undefined || Array.isArray(own.features)) ? [...new Set([...(own.features ?? []), 'sealed_box'])] : own.features
  const name = 'from-dev'
  const address = `http://127.0.0.1:${port}`
  const settings = {
    address,
    listen: `127.0.0.1:${port}`,
    database: { url: { env: 'NEXGILE_DEV_PROGRAM_URL' }, ownerUrl: { env: 'NEXGILE_DEV_OWNER_URL' } },
    objects: { folder: './objects' },
    encryptionKeys: [{ id: 'dev', key: { env: 'NEXGILE_DEV_ENCRYPTION_KEY' } }],
    development: { key: { env: 'NEXGILE_DEV_KEY' }, endsWithInput: true, ...(workerKey === null ? {} : { workerKey: { env: WORKER_KEY } }), ...(recording ? { recording: { folder: '.', ...(recording === 'play' ? { play: `./${PLAYED}` } : {}) } } : {}) },
    mail: { folder: './mail' },
    releases: { keys: [{ name: 'dev', publicKey: keys.signing.public_key }] },
    ...(ownBoxes === undefined ? {} : { boxes: ownBoxes }),
    ...(own.network === undefined ? {} : { network: own.network }),
    ...(own.office === undefined ? {} : { office: own.office }),
    ...(own.secrets === undefined ? {} : { secrets: own.secrets }),
    models: {
      exchangeRates: beside(models.exchangeRates, ROUGH_RATES),
      connections: beside(models.connections, model && missing.length > 0 ? { [name]: model.connection } : {}),
      areas: { [AREA]: beside(models.roles, model ? Object.fromEntries(missing.map((role) => [role, { connection: name, model: (judges.includes(role) && model.judge) || model.model, ...(model.prices ? { prices: model.prices } : {}) }])) : {}) },
    },
    areas: {
      [AREA]: {
        name: 'Development',
        timeZone: own.timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(own.content === undefined ? {} : { content: own.content }),
        ...(features === undefined ? {} : { features }),
        // a system that fetches a file by itself runs on this computer, or it cannot reach the address anyway
        ...(takesFiles ? { files: { links: { minutes: 10 } } } : {}),
        ...(connections === undefined ? {} : { connections }),
        ...(own.events === undefined ? {} : { events: own.events }),
        ...(own.hashKeys === undefined ? {} : { hashKeys: own.hashKeys }),
        roles: Object.fromEntries(ROLES.map((role) => [role, { people: PEOPLE }])),
      },
    },
  }
  return {
    // each JSON is YAML too
    text: `${JSON.stringify(settings, null, 2)}\n`,
    env: { NEXGILE_DEV_PROGRAM_URL: database.programUrl, NEXGILE_DEV_OWNER_URL: database.ownerUrl, NEXGILE_DEV_ENCRYPTION_KEY: keys.encryption, NEXGILE_DEV_KEY: keys.development, ...(workerKey !== null && { [WORKER_KEY]: workerKey }), ...(boxes !== null && { [BOXES_KEY]: boxes.key }), ...(servers !== null && { [SERVERS_KEY]: servers.key }) },
    withoutModel: model ? [] : missing,
    takesFiles,
    hasBoxes: ownBoxes !== undefined,
  }
}
