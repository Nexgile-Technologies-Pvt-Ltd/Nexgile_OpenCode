/**
 * Tries a connection to a database, an HTTP service, an MCP server, ServiceNow or SharePoint, and a read of a package with it, before an agent
 * uses them. It reads the way the Runtime reads, needs no settings and no running Runtime, and changes nothing. docs/agents/databases.md,
 * http.md, mcp.md, servicenow.md and sharepoint.md are the guides.
 *
 *     try-read --connection warehouse.yaml                                            what the account may do
 *     try-read --connection warehouse.yaml --read ontology/reads/order.yaml --input '{"orderId":"A-1"}'
 *     try-read --connection tools.yaml [--tool get_order]                             the tools of an MCP server and their digests
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { parse as parseYaml, stringify } from 'yaml'
import { z } from 'zod'
import { createHttpConnector, httpSettingsProblem } from '@nexgile/agent-runtime/connectors/http'
import { createMcpConnector, mcpSettingsProblem } from '@nexgile/agent-runtime/connectors/mcp'
import { createServiceNowConnector, serviceNowSettingsProblem } from '@nexgile/agent-runtime/connectors/servicenow'
import { createSharePointConnector, sharePointSettingsProblem } from '@nexgile/agent-runtime/connectors/sharepoint'
import { createSqlConnector, settingsProblem } from '@nexgile/agent-runtime/connectors/sql'
import type { JsonObject, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { ReadSchema, fitData, pathText, type Read } from '@nexgile/agent-spec/schema'
import { checkPlace, placesOfRead } from '@nexgile/agent-spec/places'
import { count, WrongCall } from './draft-map-file.ts'
import type { Output } from './main.ts'

const USAGE = `Usage: try-read --connection <file> [--tool <name> | --read <file> [--input <json>] [--for <person>]]
  --connection <file>  A YAML file with "settings:" as in docs/agents/databases.md, and
                       "password: { env: NAME }" or "password: { file: /path }".
                       For an MCP server "kind: mcp" and "settings:" as in docs/agents/mcp.md, for an HTTP service
                       "kind: http" and "settings:" as in docs/agents/http.md, for ServiceNow "kind: servicenow"
                       and "settings:" as in docs/agents/servicenow.md, and for each of these three
                       "secret: { env: NAME }" or "secret: { file: /path }".
                       For SharePoint "kind: sharepoint" and "settings:" as in docs/agents/sharepoint.md, and as the
                       secret an access token of the person who reads
  --tool <name>        Everything about one tool of an MCP server. Without it, all tools are named with their digests
  --read <file>        A read of a package, such as ontology/reads/order.yaml. Without it, only the connection is checked
  --input <json>       The input of the read, such as '{"orderId":"A-1"}'
  --for <person>       In the name of this person, such as mia@example.com. For databases only`

const TIMEOUT_MS = 10_000
const PlaceSchema = z.union([z.strictObject({ env: z.string().min(1) }), z.strictObject({ file: z.string().min(1) })])
type Place = z.infer<typeof PlaceSchema>
const SettingsSchema = z.record(z.string(), z.json())
const DatabaseFile = z.strictObject({ kind: z.literal('sql').optional(), settings: SettingsSchema, password: PlaceSchema })
const ServerFile = z.strictObject({ kind: z.enum(['http', 'mcp', 'servicenow', 'sharepoint']), settings: SettingsSchema, secret: PlaceSchema.optional() })

interface Options {
  connection: string
  tool?: string
  read?: string
  input?: string
  for?: string
}
/** What is tried: a database, an HTTP service, an MCP server, ServiceNow or SharePoint. */
interface Tried {
  /** What it reads from, in words. */
  what: string
  reads(read: Read): boolean
  /** For whom it reads; left out: with the account of the connection. */
  forPerson?: string
  connector: ToolConnector & { close?(): unknown }
  /** Prints what a person has to know about the connection. False when nothing can be read with it. */
  look(): Promise<boolean>
}

export async function tryRead(args: string[], output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<number> {
  try {
    return await run(args, output, env, signal)
  } catch (error) {
    if (!(error instanceof WrongCall)) throw error
    output.err(error.message)
    return 2
  }
}

async function run(args: string[], output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Promise<number> {
  const options = optionsOf(args)
  const { what, reads, forPerson = null, connector, look } = triedIn(options, output, env, signal)
  try {
    const read = options.read === undefined ? null : readIn(options.read)
    if (read && !reads(read)) throw new WrongCall(`${options.read} does not read from ${what}.`)
    const input = inputFor(read, options.input)
    if (!(await look())) return 1
    if (!read) return 0

    const answer = await connector.read({ areaId: '', connection: 'connection', operation: read.call as JsonObject, input, outputSchema: (read.output ?? null) as unknown as JsonObject | null, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: TIMEOUT_MS }, signal)
    if (answer.kind !== 'done') {
      output.err(`${answer.message} (${answer.code})`)
      return 1
    }
    output.out(JSON.stringify(answer.output, null, 2))
    const rows = Array.isArray(answer.output) ? answer.output.length : answer.output === null ? 0 : 1
    output.err(`${count(rows, 'row')}, read at ${answer.at}.${answer.more ? ' There are more.' : ''}`)
    for (const note of answer.notes) output.err(`Note: ${note}`)
    return 0
  } finally {
    await connector.close?.()
  }
}

function triedIn(options: Options, output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Tried {
  const { connection: path } = options
  const file = yamlIn(path)
  const kind = typeof file === 'object' && file !== null && 'kind' in file ? file.kind : undefined
  if (kind === 'http') return serviceIn(path, file, options, output, env)
  if (kind === 'sharepoint') return documentsIn(path, file, options, output, env)
  if (kind === 'servicenow') return serviceNowIn(path, file, options, output, env, signal)
  return kind === 'mcp' ? serverIn(path, file, options, output, env, signal) : databaseIn(path, file, options, output, env)
}

function databaseIn(path: string, given: unknown, options: Options, output: Output, env: Record<string, string | undefined>): Tried {
  const file = DatabaseFile.safeParse(given)
  // the message names the field and never a value: somebody may have written the password itself
  if (!file.success) throw new WrongCall(`${path}: it needs "settings:" and "password: { env: NAME }" or "password: { file: /path }".`)
  const problem = settingsProblem(file.data.settings)
  if (problem !== null) throw new WrongCall(`${path}: ${problem}`)
  if (options.tool !== undefined) throw new WrongCall(`--tool is for an MCP server, and ${path} is a database.`)
  const connection = { settings: file.data.settings as JsonObject, password: secretAt(file.data.password, env) }
  const connector = createSqlConnector({ connectionOf: () => Promise.resolve(connection) })
  return {
    what: 'a database',
    reads: ({ call }) => 'table' in call || ('query' in call && 'limit' in call),
    forPerson: options.for,
    connector,
    async look() {
      const account = await connector.inspect('', 'connection')
      if (!account.ok) {
        output.err(`${account.message} (${account.code})`)
        return false
      }
      const { version, refusal, warnings } = account.report
      output.err(`Connected: ${version}.`)
      for (const warning of warnings) output.err(`Look at this: ${warning}`)
      if (refusal !== null) output.err(refusal)
      return refusal === null
    },
  }
}

/** What a kind of connection is called, and what is wrong with its settings. */
const SERVERS = {
  http: { name: 'an HTTP service', problemOf: httpSettingsProblem },
  mcp: { name: 'an MCP server', problemOf: mcpSettingsProblem },
  servicenow: { name: 'ServiceNow', problemOf: serviceNowSettingsProblem },
  sharepoint: { name: 'SharePoint', problemOf: sharePointSettingsProblem },
}

/** The settings and the secret of a file with one of these kinds. */
function connectionIn(kind: keyof typeof SERVERS, path: string, given: unknown, options: Options, env: Record<string, string | undefined>): { settings: JsonObject; secret: string | null } {
  const file = ServerFile.safeParse(given)
  if (!file.success) throw new WrongCall(`${path}: it needs "kind: ${kind}", "settings:" and "secret: { env: NAME }" or "secret: { file: /path }".`)
  const { settings, secret: place } = file.data
  const { name, problemOf } = SERVERS[kind]
  const problem = problemOf(settings)
  if (problem !== null) throw new WrongCall(`${path}: ${problem}`)
  if (!place && settings.sign_in !== 'none') throw new WrongCall(`${path}: "sign_in" needs a secret. Write "secret: { env: NAME }" or "secret: { file: /path }".`)
  if (options.for !== undefined) throw new WrongCall(`--for is for databases. To ${name} the secret says who is reading: put the access of this person into the file.`)
  if (options.tool !== undefined && kind !== 'mcp') throw new WrongCall(`--tool is for an MCP server, and ${path} is ${name}.`)
  return { settings: settings as JsonObject, secret: place ? secretAt(place, env) : null }
}

function serviceIn(path: string, given: unknown, options: Options, output: Output, env: Record<string, string | undefined>): Tried {
  const connection = connectionIn('http', path, given, options, env)
  return {
    what: SERVERS.http.name,
    reads: ({ call }) => 'method' in call,
    connector: createHttpConnector({ connectionOf: () => Promise.resolve(connection) }),
    async look() {
      // no address is the same in all of them, so only a read shows whether the service answers
      if (options.read === undefined) output.err('The settings are right. Nothing was called: name a read with --read to see what the service answers.')
      return true
    },
  }
}

/** The least that every read needs: the account signs in and may read which columns there are. */
const NAMES_OF_TASK: JsonObject = { table: 'sys_dictionary', columns: { column: 'element' }, where: [{ column: 'name', is: 'equals', value: 'task' }], order: [{ column: 'element', direction: 'up' }], limit: 1 }

function serviceNowIn(path: string, given: unknown, options: Options, output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Tried {
  const connection = connectionIn('servicenow', path, given, options, env)
  const connector = createServiceNowConnector({ connectionOf: () => Promise.resolve(connection) })
  return {
    what: SERVERS.servicenow.name,
    reads: ({ call }) => 'table' in call && !('change' in call),
    connector,
    async look() {
      if (options.read !== undefined) return true
      const answer = await connector.read({ areaId: '', connection: 'connection', operation: NAMES_OF_TASK, input: {}, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: TIMEOUT_MS }, signal)
      if (answer.kind !== 'done') output.err(`${answer.message} (${answer.code})`)
      else output.err('Connected. The account may read the names of tables and columns, which every read needs. Name a read with --read to see what it gives.')
      return answer.kind === 'done'
    },
  }
}

function documentsIn(path: string, given: unknown, options: Options, output: Output, env: Record<string, string | undefined>): Tried {
  const connection = connectionIn('sharepoint', path, given, options, env)
  return {
    what: SERVERS.sharepoint.name,
    reads: ({ call }) => 'search' in call,
    // Microsoft knows who it is by the token
    forPerson: 'the person of the token',
    connector: createSharePointConnector({ connectionOf: () => Promise.resolve(connection) }),
    look() {
      if (options.read === undefined) output.err('The settings are right. Nothing was called: name a read with --read to see what this person finds.')
      return Promise.resolve(true)
    },
  }
}

function serverIn(path: string, given: unknown, options: Options, output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Tried {
  const connection = connectionIn('mcp', path, given, options, env)
  const connector = createMcpConnector({ connectionOf: () => Promise.resolve(connection) })
  return {
    what: SERVERS.mcp.name,
    reads: ({ call }) => 'tool' in call,
    connector,
    async look() {
      if (options.read !== undefined) return true
      const answer = await connector.look('', 'connection', signal)
      if (!answer.ok) {
        output.err(`${answer.message} (${answer.code})`)
        return false
      }
      const { tools, at } = answer
      if (options.tool === undefined) {
        for (const { definition, digest, problem } of tools) {
          const why = tools.some((other) => other.definition.name === definition.name && other.digest !== digest) ? 'There is another tool with this name.' : problem
          output.out(`${plain(definition.name)}  ${digest ?? '-'}${why === null ? '' : `  cannot be used: ${plain(why)}`}`)
        }
        output.err(`${count(tools.length, 'tool')}, read at ${at}. With --tool <name> you see everything about one of them.`)
        return true
      }
      const named = tools.filter(({ definition }) => definition.name === options.tool)
      if (named.length === 0) {
        output.err(`The server has no tool with the name "${plain(options.tool)}".`)
        return false
      }
      for (const { definition, digest, problem } of named) {
        const { name, title, description, inputSchema, outputSchema, hints } = definition
        output.out(plain(stringify({ call: { tool: name, digest }, title, description, input: inputSchema, output: outputSchema, hints }, { lineWidth: 0 })))
        if (problem !== null) output.err(`It cannot be used: ${plain(problem)}`)
      }
      output.err('The hints are what the server says about itself. Nobody has checked them.')
      return true
    },
  }
}

/** Signs that a server can use to change what a terminal shows are written out: "[U+001B]". */
const plain = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, (sign) => (sign === '\n' ? sign : `[U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`))

function optionsOf(args: string[]): Options {
  let values
  try {
    values = parseArgs({ args, options: { connection: { type: 'string' }, tool: { type: 'string' }, read: { type: 'string' }, input: { type: 'string' }, for: { type: 'string' } } }).values
  } catch {
    throw new WrongCall(USAGE)
  }
  const { connection, ...rest } = values
  if (connection === undefined || (rest.read === undefined ? rest.input !== undefined || rest.for !== undefined : rest.tool !== undefined)) throw new WrongCall(USAGE)
  return { connection, ...rest }
}

function yamlIn(path: string): unknown {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    throw new WrongCall(`${path} cannot be read.`)
  }
  try {
    return parseYaml(text)
  } catch {
    throw new WrongCall(`${path} is no YAML.`)
  }
}

function secretAt(place: Place, env: Record<string, string | undefined>): string {
  let secret: string | undefined
  if ('env' in place) secret = env[place.env]
  else {
    try {
      // a file made with an editor ends with a line feed, which no password has
      secret = readFileSync(place.file, 'utf8').replace(/\r?\n$/, '')
    } catch {
      throw new WrongCall(`${place.file} cannot be read.`)
    }
  }
  if (!secret) throw new WrongCall('env' in place ? `The variable ${place.env} is empty or not set.` : `${place.file} is empty.`)
  return secret
}

function readIn(path: string): Read {
  const result = ReadSchema.safeParse(yamlIn(path))
  if (!result.success) throw new WrongCall([`${path} is no read of a package:`, ...result.error.issues.slice(0, 10).map((issue) => `- ${pathText(issue.path as Array<string | number>)}: ${issue.message}`)].join('\n'))
  const mistakes = placesOfRead(result.data).flatMap((place) => checkPlace(place).errors)
  if (mistakes.length > 0) throw new WrongCall([`${path}:`, ...mistakes.slice(0, 10).map((mistake) => `- ${pathText(mistake.path)}: ${mistake.message}`)].join('\n'))
  return result.data
}

function inputFor(read: Read | null, text = '{}'): JsonObject {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new WrongCall('--input is no JSON. Write it in single quotes: --input \'{"orderId":"A-1"}\'')
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new WrongCall('--input has to be an object, such as {"orderId":"A-1"}.')
  if (!read?.input) return value as JsonObject
  const fitted = fitData(read.input, value as JsonObject)
  if (!fitted.ok) throw new WrongCall(['--input does not fit the read:', ...fitted.problems.map((problem) => `- ${pathText(problem.path)}: ${problem.message}`)].join('\n'))
  return fitted.value as JsonObject
}
