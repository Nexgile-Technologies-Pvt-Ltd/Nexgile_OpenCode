/**
 * Tries a connection to a database, and a read of a package with it, before an agent uses them. It reads the way the Runtime reads, needs no
 * settings and no running Runtime, and changes nothing. docs/agents/databases.md is the guide.
 *
 *     try-read --connection warehouse.yaml                                            what the account may do
 *     try-read --connection warehouse.yaml --read ontology/reads/order.yaml --input '{"orderId":"A-1"}'
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import { createSqlConnector, settingsProblem } from '@nexgile/agent-runtime/connectors/sql'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { ReadSchema, fitData, pathText, type Read } from '@nexgile/agent-spec/schema'
import { checkPlace, placesOfRead } from '@nexgile/agent-spec/places'
import { count, WrongCall } from './draft-map-file.ts'
import type { Output } from './main.ts'

const USAGE = `Usage: try-read --connection <file> [--read <file> [--input <json>] [--for <person>]]
  --connection <file>  A YAML file with "settings:" as in docs/agents/databases.md, and
                       "password: { env: NAME }" or "password: { file: /path }"
  --read <file>        A read of a package, such as ontology/reads/order.yaml. Without it, only the account is checked
  --input <json>       The input of the read, such as '{"orderId":"A-1"}'
  --for <person>       In the name of this person, such as mia@example.com`

const TIMEOUT_MS = 10_000
const ConnectionFile = z.strictObject({ settings: z.record(z.string(), z.json()), password: z.union([z.strictObject({ env: z.string().min(1) }), z.strictObject({ file: z.string().min(1) })]) })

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
  const connection = connectionIn(options.connection, env)
  const read = options.read === undefined ? null : readIn(options.read)
  const input = inputFor(read, options.input)
  const connector = createSqlConnector({ connectionOf: () => Promise.resolve(connection) })
  try {
    const account = await connector.inspect('', 'connection')
    if (!account.ok) {
      output.err(`${account.message} (${account.code})`)
      return 1
    }
    const { version, refusal, warnings } = account.report
    output.err(`Connected: ${version}.`)
    for (const warning of warnings) output.err(`Look at this: ${warning}`)
    if (refusal !== null) {
      output.err(refusal)
      return 1
    }
    if (!read) return 0

    const answer = await connector.read({ areaId: '', connection: 'connection', operation: read.call as JsonObject, input, outputSchema: (read.output ?? null) as unknown as JsonObject | null, forPerson: options.for ?? null, attemptId: null, key: null, expectVersion: null, timeoutMs: TIMEOUT_MS }, signal)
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
    connector.close()
  }
}

function optionsOf(args: string[]): { connection: string; read?: string; input?: string; for?: string } {
  let values
  try {
    values = parseArgs({ args, options: { connection: { type: 'string' }, read: { type: 'string' }, input: { type: 'string' }, for: { type: 'string' } } }).values
  } catch {
    throw new WrongCall(USAGE)
  }
  const { connection, ...rest } = values
  if (connection === undefined || (rest.read === undefined && (rest.input !== undefined || rest.for !== undefined))) throw new WrongCall(USAGE)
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

function connectionIn(path: string, env: Record<string, string | undefined>): { settings: JsonObject; password: string } {
  const file = ConnectionFile.safeParse(yamlIn(path))
  // the message names the field and never a value: somebody may have written the password itself
  if (!file.success) throw new WrongCall(`${path}: it needs "settings:" and "password: { env: NAME }" or "password: { file: /path }".`)
  const problem = settingsProblem(file.data.settings)
  if (problem !== null) throw new WrongCall(`${path}: ${problem}`)
  const { password: place } = file.data
  let password: string | undefined
  if ('env' in place) password = env[place.env]
  else {
    try {
      // a file made with an editor ends with a line feed, which no password has
      password = readFileSync(place.file, 'utf8').replace(/\r?\n$/, '')
    } catch {
      throw new WrongCall(`${place.file} cannot be read.`)
    }
  }
  if (!password) throw new WrongCall('env' in place ? `The variable ${place.env} is empty or not set.` : `${place.file} is empty.`)
  return { settings: file.data.settings as JsonObject, password }
}

function readIn(path: string): Read {
  const result = ReadSchema.safeParse(yamlIn(path))
  if (!result.success) throw new WrongCall([`${path} is no read of a package:`, ...result.error.issues.slice(0, 10).map((issue) => `- ${pathText(issue.path as Array<string | number>)}: ${issue.message}`)].join('\n'))
  const mistakes = placesOfRead(result.data).flatMap((place) => checkPlace(place).errors)
  if (mistakes.length > 0) throw new WrongCall([`${path}:`, ...mistakes.slice(0, 10).map((mistake) => `- ${pathText(mistake.path)}: ${mistake.message}`)].join('\n'))
  if (!('table' in result.data.call || ('query' in result.data.call && 'limit' in result.data.call))) throw new WrongCall(`${path} does not read from a database.`)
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
