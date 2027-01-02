/**
 * Tries a connection to a database, an HTTP service, an MCP server, an agent of another platform, a system of the catalogue, ServiceNow,
 * SharePoint or the web, and a read of a package with it, before an agent uses them. It reads the way the Runtime reads, needs no settings and no
 * running Runtime, and changes nothing. docs/agents/databases.md, http.md, mcp.md, other-agents.md, ready-connections.md, servicenow.md,
 * sharepoint.md and web.md are the guides.
 *
 *     try-read --connection warehouse.yaml                                            what the account may do
 *     try-read --connection warehouse.yaml --read ontology/reads/order.yaml --input '{"orderId":"A-1"}'
 *     try-read --connection tools.yaml [--tool get_order | --prompt house_style]      what an MCP server offers, with digests
 *     try-read --connection freight.yaml [--skill find-shipment]                      what the card of an agent says, with digests
 */
import { parseArgs } from 'node:util'
import { stringify } from 'yaml'
import { personSignInOf, rightsLacking } from '@nexgile/agent-runtime/connectors'
import { type A2aSettings, notAllowed, skillsSeen, type SignatureState, USUAL_SECONDS } from '@nexgile/agent-runtime/connectors/a2a'
import { type ConnectionTest, type JsonObject, type ToolConnector, WAKE_WITHIN_MS } from '@nexgile/agent-runtime/contracts'
import { skillKey } from '@nexgile/agent-spec/a2a'
import { parseJson } from '@nexgile/agent-spec/json-text'
import { isGitCall, ReadSchema, fitData, pathText, type Read } from '@nexgile/agent-spec/schema'
import { checkPlace, placesOfRead } from '@nexgile/agent-spec/places'
import { written } from '@nexgile/agent-spec/signs'
import { openConnectionFile, yamlIn, type OpenedConnection } from './connection-file.ts'
import { count, WrongCall } from './draft-map-file.ts'
import type { Output } from './main.ts'
import { promptForPackage, skillForPackage, toolForPackage } from './mcp-package-text.ts'

export const TRY_READ_USAGE = `Usage: try-read --connection <file> [--tool <name> | --skill <name> | --prompt <name> [--input <json>] | --read <file> [--input <json>] [--for <person>]]
  --connection <file>  A YAML file with "settings:" as in docs/agents/databases.md, and
                       "password: { env: NAME }" or "password: { file: /path }".
                       For an MCP server "kind: mcp" and "settings:" as in docs/agents/mcp.md, for an HTTP service
                       "kind: http" and "settings:" as in docs/agents/http.md, for ServiceNow "kind: servicenow"
                       and "settings:" as in docs/agents/servicenow.md, and for each of these three
                       "secret: { env: NAME }" or "secret: { file: /path }".
                       For an agent of another platform "kind: a2a" and "settings:" as in docs/agents/other-agents.md,
                       and its secret in the same way.
                       For a system of the catalogue "kind: app" and "settings:" as in docs/agents/ready-connections.md,
                       and as the secret its key, or an access token when somebody agrees on a page of the system.
                       For SharePoint "kind: sharepoint" and "settings:" as in docs/agents/sharepoint.md, and as the
                       secret an access token of the person who reads
                       For the web "kind: web" and "settings:" as in docs/agents/web.md, and as the secret the key of
                       the search. Without "search", there is none
  --tool <name>        Everything about one tool of an MCP server. Without it, all tools are named with their digests, and
                       with them the texts and the prompts of the server
  --skill <name>       Everything about one skill of an agent of another platform. Without it, all skills of its card are
                       named with their digests, and with what the settings say of them
  --prompt <name>      One prompt of an MCP server as a package names it, with its digest. With --input, these values are
                       fixed: the server gets them now, such as '{"tone":"friendly"}'. Every other value stays open
  --read <file>        A read of a package, such as ontology/reads/order.yaml. Without it, only the connection is tested, with
                       one line for each question. The test of a database tries to make a table, which has to be refused.
                       That of an HTTP service reads what "test_path" of its settings names. A read of an agent of another
                       platform asks that agent, which begins a task for it
  --input <json>       The input of the read, such as '{"orderId":"A-1"}'
  --for <person>       In the name of this person, such as mia@example.com. For databases only`

const TIMEOUT_MS = 10_000
/** A search by a model, or a site that is slow. */
const PAGE_MS = 60_000
/** A command knows one connection, and no area. */
const ONE = { areaId: '', connection: 'connection', forPerson: null }
/** The system knows by the token who it is. */
const OF_THE_TOKEN = 'the person of the token'
interface Options {
  connection: string
  tool?: string
  skill?: string
  prompt?: string
  read?: string
  input?: string
  for?: string
}
interface Tried {
  /** What it reads from, in words. */
  what: string
  reads(read: Read): boolean
  /** Why the settings do not let this read through, or null. */
  refuses?(read: Read): string | null
  /** What the connection of the package puts into each call. */
  own?: JsonObject
  /** Longer than usual, when an answer takes its time. */
  timeoutMs?: number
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
  const { what, reads, refuses, own, timeoutMs = TIMEOUT_MS, forPerson = null, connector, look } = triedIn(options, output, env, signal)
  try {
    const read = options.read === undefined ? null : readIn(options.read)
    if (read && 'question' in read.call) throw new WrongCall(`${options.read} answers questions, and what one may ask stands in the whole package. Ask it in a conversation: "nexgile-agents dev", or "Try it" in Studio.`)
    if (read && !reads(read)) throw new WrongCall(`${options.read} does not read from ${what}.`)
    const input = inputFor(read, options.input)
    const why = (read && refuses?.(read)) ?? null
    if (why !== null) throw new WrongCall(`${options.connection}: ${why}`)
    if (!(await look())) return 1
    if (!read) return 0

    const answer = await connector.read({ areaId: '', connection: 'connection', operation: { ...(read.call as JsonObject), ...own }, input, outputSchema: (read.output ?? null) as unknown as JsonObject | null, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs, wakeMs: WAKE_WITHIN_MS }, signal)
    if (answer.kind !== 'done') {
      output.err(`${answer.message} (${answer.code})`)
      return 1
    }
    output.out(JSON.stringify(answer.output, null, 2))
    const rows = Array.isArray(answer.output) ? answer.output.length : answer.output === null ? 0 : 1
    output.err(`${count(rows, 'row')}, read at ${answer.at}.${answer.more ? ' There are more.' : ''}`)
    if (answer.used) output.err(`Said before: ${bytes(answer.used.statedBytes)}. Read: ${bytes(answer.used.readBytes)}.${answer.used.documents === undefined ? '' : ` Documents looked at: ${answer.used.documents}.`} Time: ${(answer.used.ms / 1000).toFixed(1)} s.`)
    for (const note of answer.notes) output.err(`Note: ${note}`)
    return 0
  } finally {
    await connector.close?.()
  }
}

const bytes = (of: number | null): string => (of === null ? 'unknown' : of === 1 ? '1 byte' : `${of.toLocaleString('en-US')} bytes`)

/** The file, when it is of this kind. */
type Opened<Kind extends OpenedConnection['kind']> = Extract<OpenedConnection, { kind: Kind }>

const NAMES: Record<OpenedConnection['kind'], string> = { a2a: 'an agent of another platform', sql: 'a database', app: 'a ready connection', git: 'a server of Git repositories', http: 'an HTTP service', mcp: 'an MCP server', servicenow: 'ServiceNow', sftp: 'a server for files', sharepoint: 'SharePoint', web: 'the web' }

function triedIn(options: Options, output: Output, env: Record<string, string | undefined>, signal?: AbortSignal): Tried {
  const opened = openConnectionFile(options.connection, env)
  const { path, kind } = opened
  if (options.for !== undefined && kind !== 'sql') throw new WrongCall(`--for is for databases. To ${NAMES[kind]} the secret says who is reading: put the access of this person into the file.`)
  if ((options.tool ?? options.prompt) !== undefined && kind !== 'mcp') throw new WrongCall(`${options.tool === undefined ? '--prompt' : '--tool'} is for an MCP server, and ${path} is ${NAMES[kind]}.`)
  if (options.skill !== undefined && kind !== 'a2a') throw new WrongCall(`--skill is for an agent of another platform, and ${path} is ${NAMES[kind]}.`)
  switch (kind) {
    case 'a2a': return otherAgentIn(opened, options, output, signal)
    case 'sql': return databaseIn(opened, options, output)
    case 'app': return appIn(opened, options, output, signal)
    case 'git': return repositoriesIn(opened, options, output, signal)
    case 'http': return serviceIn(opened, options, output, signal)
    case 'sftp': return filesIn(opened, options, output, signal)
    case 'sharepoint': return documentsIn(opened, options, output, signal)
    case 'web': return pagesIn(opened, options, output, signal)
    case 'servicenow': return serviceNowIn(opened, options, output, signal)
    case 'mcp': return serverIn(opened, options, output, signal)
  }
}

function databaseIn({ kind, connector }: Opened<'sql'>, options: Options, output: Output): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => 'table' in call || ('query' in call && 'limit' in call),
    forPerson: options.for,
    connector,
    async look() {
      if (options.read === undefined) return sayTest(await connector.test(ONE), output)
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

const STATES = { yes: 'yes', no: 'NO', not_tested: '-' } as const

/** One line for each question, so that it is known where to look: the network, the certificate, the account or its rights. */
function sayTest({ ok, version, warnings, steps, code, message }: ConnectionTest, output: Output): boolean {
  if (version !== null) output.err(`Connected: ${plain(version)}.`)
  for (const warning of warnings) output.err(`Look at this: ${plain(warning)}`)
  if (steps.length === 0) output.err(`${plain(message ?? '')} (${code})`)
  for (const step of steps) output.err(`${STATES[step.state].padEnd(3)} ${plain(step.message)}${step.code === undefined ? '' : ` (${step.code})`}`)
  return ok
}

function appIn({ kind, connector, settings }: Opened<'app'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  const forPerson = personSignInOf(settings) ? OF_THE_TOKEN : undefined
  return {
    what: NAMES[kind],
    reads: ({ call }) => 'action' in call,
    own: { app: settings.app! },
    forPerson,
    connector,
    async look() {
      if (options.read !== undefined) return true
      const isGood = sayTest(await connector.test({ ...ONE, forPerson: forPerson ?? null, signal }), output)
      if (isGood) output.err('Name a read with --read to see what it gives.')
      return isGood
    },
  }
}

function serviceIn({ kind, connector }: Opened<'http'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => 'method' in call,
    connector,
    async look() {
      if (options.read !== undefined) return true
      const isGood = sayTest(await connector.test({ ...ONE, signal }), output)
      if (isGood) output.err('Name a read with --read to see what the service answers.')
      return isGood
    },
  }
}

function serviceNowIn({ kind, connector }: Opened<'servicenow'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => ('table' in call && !('change' in call)) || isFileRead(call),
    connector,
    async look() {
      if (options.read !== undefined) return true
      const isGood = sayTest(await connector.test({ ...ONE, signal }), output)
      if (isGood) output.err('Name a read with --read to see what it gives.')
      return isGood
    },
  }
}

const isFileRead = (call: object): boolean => 'files_in' in call || 'fetch' in call

function filesIn({ kind, connector }: Opened<'sftp'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => isFileRead(call),
    connector,
    async look() {
      if (options.read !== undefined) return true
      const isGood = sayTest(await connector.test({ ...ONE, signal }), output)
      if (isGood) output.err('Name a read with --read to see what it gives.')
      return isGood
    },
  }
}

function documentsIn({ kind, connector }: Opened<'sharepoint'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => 'search' in call || isFileRead(call),
    forPerson: OF_THE_TOKEN,
    connector,
    async look() {
      if (options.read !== undefined) return true
      const isGood = sayTest(await connector.test({ ...ONE, forPerson: OF_THE_TOKEN, signal }), output)
      if (isGood) output.err('Name a read with --read to see what this person finds.')
      return isGood
    },
  }
}

function repositoriesIn({ kind, connector }: Opened<'git'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => isGitCall(call),
    connector,
    async look() {
      if (options.read !== undefined) return true
      const isGood = sayTest(await connector.test({ ...ONE, signal }), output)
      if (isGood) output.err('Name a read with --read to see what it gives.')
      return isGood
    },
  }
}

function pagesIn({ kind, connector }: Opened<'web'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => 'search' in call || 'ask_web' in call || 'page' in call || 'browse' in call,
    timeoutMs: PAGE_MS,
    connector,
    async look() {
      if (options.read !== undefined) return true
      const isGood = sayTest(await connector.test({ ...ONE, signal }), output)
      if (isGood) output.err('Name a read with --read to see what it finds.')
      return isGood
    },
  }
}

function serverIn({ kind, connection, connector }: Opened<'mcp'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  return {
    what: NAMES[kind],
    reads: ({ call }) => 'tool' in call || 'resource' in call || 'prompt' in call,
    connector,
    async look() {
      if (options.read !== undefined) return true
      if (options.prompt !== undefined) return await onePrompt(connector, connection, options.prompt, inputFor(null, options.input), output, signal)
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
        const more = await connector.survey(connection, signal)
        for (const { address, title, name } of more.ok ? more.texts : []) output.out(`${plain(address)}  text  ${plain(title ?? name)}`)
        for (const { name, values } of more.ok ? more.prompts : []) output.out(`${plain(name)}  prompt${values.length === 0 ? '' : `  ${plain(values.map((value) => value.name).join(', '))}`}`)
        if (more.ok && more.texts.length + more.prompts.length > 0) output.err(`${count(more.texts.length, 'text')} and ${count(more.prompts.length, 'prompt')}. With --prompt <name> you see one prompt with its digest.`)
        return true
      }
      const named = tools.filter(({ definition }) => definition.name === options.tool)
      if (named.length === 0) {
        output.err(`The server has no tool with the name "${plain(options.tool)}".`)
        return false
      }
      for (const one of named) {
        const { text, problem } = toolForPackage([one])!
        output.out(text)
        if (problem !== null) output.err(`It cannot be used: ${plain(problem)}`)
      }
      output.err('The hints are what the server says about itself. Nobody has checked them.')
      return true
    },
  }
}

const SIGNED: Record<SignatureState, string> = {
  none: 'The card is not signed: nobody can tell whether somebody has changed it on the way.',
  right: 'The card is signed, and the signature is right.',
  wrong: 'The card is signed, and the signature is wrong: somebody has changed it. It is not used.',
  unknown: 'The card is signed, and its signature cannot be checked: its key cannot be read, or lies with somebody else.',
}

function otherAgentIn({ kind, connection, connector }: Opened<'a2a'>, options: Options, output: Output, signal?: AbortSignal): Tried {
  const settings = connection.settings as unknown as A2aSettings
  return {
    what: NAMES[kind],
    reads: ({ call }) => 'skill' in call,
    refuses: ({ call }) => notAllowed(settings, 'read', call as unknown as JsonObject),
    // its settings say how long a question stays on the line
    timeoutMs: ((settings.seconds ?? USUAL_SECONDS) + 30) * 1_000,
    connector,
    async look() {
      if (options.read !== undefined) return true
      const answer = await connector.look('', 'connection', signal)
      if (!answer.ok) {
        output.err(`${answer.message} (${answer.code})`)
        return false
      }
      const { card, signature, at } = answer
      const seen = await skillsSeen(card)
      const ofSkill = (id: string) => seen.find(({ definition }) => definition.name === skillKey(id))!
      if (options.skill !== undefined) {
        if (!card.skills.some(({ id }) => id === options.skill)) {
          output.err(`The card has no skill with the name "${plain(options.skill)}".`)
          return false
        }
        const { text, problem } = skillForPackage(options.skill, ofSkill(options.skill))
        output.out(text)
        output.err(problem === null ? 'This is what the agent says about itself. Nobody has checked it. Read the whole text before you take its digest.' : `It cannot be used: ${plain(problem)}`)
        return true
      }
      for (const id of new Set(card.skills.map((skill) => skill.id))) {
        const { digest, problem } = ofSkill(id)
        const way = settings.skills?.[id]
        output.out(`${plain(id)}  ${digest ?? '-'}  ${problem === null ? (way ?? 'not allowed') : `cannot be used: ${plain(problem)}`}`)
      }
      output.err(`${plain(card.name)}${card.provider ? ` of ${plain(card.provider.name)}` : ''}, version ${plain(card.version)}. ${SIGNED[signature]}`)
      if (card.needs.length > 0) output.err(`It wants extensions of the protocol that the Runtime does not have: ${card.needs.map(plain).join(', ')}.`)
      output.err(`${count(card.skills.length, 'skill')}, read at ${at}. With --skill <name> you see everything about one of them.`)
      return signature !== 'wrong' && card.needs.length === 0
    },
  }
}

/** One prompt in the form in which a package names it. Every value that is not given now is filled in each case, from a field with the same name. */
async function onePrompt(connector: Opened<'mcp'>['connector'], connection: Opened<'mcp'>['connection'], name: string, given: JsonObject, output: Output, signal?: AbortSignal): Promise<boolean> {
  if (Object.values(given).some((value) => typeof value !== 'string')) throw new WrongCall('The values of a prompt are texts: --input \'{"tone":"friendly"}\'')
  const fixed = given as Record<string, string>
  const offer = await connector.survey(connection, signal)
  const listed = offer.ok ? offer.prompts.find((one) => one.name === name) : undefined
  if (offer.ok && !listed) {
    output.err(`The server has no prompt with the name "${plain(name)}".`)
    return false
  }
  const open = (listed?.values ?? []).map((value) => value.name).filter((one) => !Object.hasOwn(fixed, one))
  const ask = { name, fixed, open }
  const answer = offer.ok ? await connector.prompt(connection, ask, signal) : offer
  if (!answer.ok) {
    output.err(`${answer.message} (${answer.code})`)
    return false
  }
  const { text, problem } = promptForPackage(ask, answer.prompt)
  output.out(text)
  if (problem !== null) output.err(`It cannot be used: ${plain(problem)}`)
  else output.err('The server got a sign such as {{language}} in place of each open value, and never sees the value itself. Read the whole text before you take its digest.')
  return true
}

/** Signs that a server can use to change what a terminal shows are written out: "[U+001B]". */
const plain = (text: string): string => written(text)

function optionsOf(args: string[]): Options {
  let values
  try {
    values = parseArgs({ args, options: { connection: { type: 'string' }, tool: { type: 'string' }, skill: { type: 'string' }, prompt: { type: 'string' }, read: { type: 'string' }, input: { type: 'string' }, for: { type: 'string' } } }).values
  } catch {
    throw new WrongCall(TRY_READ_USAGE)
  }
  const { connection, ...rest } = values
  const asked = [rest.read, rest.tool, rest.skill, rest.prompt].filter((name) => name !== undefined).length
  if (connection === undefined || asked > 1 || (rest.input !== undefined && rest.read === undefined && rest.prompt === undefined) || (rest.for !== undefined && rest.read === undefined)) throw new WrongCall(TRY_READ_USAGE)
  return { connection, ...rest }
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
    value = parseJson(text)
  } catch {
    throw new WrongCall('--input is no JSON. Write it in single quotes: --input \'{"orderId":"A-1"}\'')
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new WrongCall('--input has to be an object, such as {"orderId":"A-1"}.')
  if (!read?.input) return value as JsonObject
  const fitted = fitData(read.input, value as JsonObject)
  if (!fitted.ok) throw new WrongCall(['--input does not fit the read:', ...fitted.problems.map((problem) => `- ${pathText(problem.path)}: ${problem.message}`)].join('\n'))
  return fitted.value as JsonObject
}
