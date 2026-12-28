/**
 * The program that the test tool of the protocol starts, once for each of its cases, to see how the MCP client of the Runtime works. It has no
 * test of its own and is no part of a run of tests, because the tool is a program of somebody else that has to be fetched:
 *
 *   bunx @modelcontextprotocol/conformance client --command "bun packages/agent-runtime/src/connectors/mcp/__tests__/conformance-client.ts" --suite all
 *
 * docs/agents/mcp.md has the results. A person who agrees on a page is played here: the made-up service sends the browser back at once.
 */
import { createHash, createPrivateKey, randomBytes, sign as signed } from 'node:crypto'
import type { ReadTool } from '@nexgile/agent-spec/mcp'
import type { JsonObject } from '../../../contracts/index.ts'
import { askForTokens, type Signer } from '../../token-service.ts'
import { McpClient } from '../client.ts'
import { AsksBack, RightsMissing, SignInNeeded } from '../failures.ts'
import { McpSettingsSchema } from '../settings.ts'
import { type Challenge, clientByDocument, clientInOf, findSignIn, issuerProblem, type KnownClient, register, scopeFor, scopesOf, waysToBeKnown } from '../sign-in/index.ts'

const url = process.argv.at(-1)!
const scenario = process.env.MCP_CONFORMANCE_SCENARIO ?? ''
const context = JSON.parse(process.env.MCP_CONFORMANCE_CONTEXT ?? '{}') as JsonObject & { client_id?: string; client_secret?: string; private_key_pem?: string; signing_algorithm?: string; toolCalls?: Array<{ name: string; arguments: JsonObject }> }

/** The document of the client at its own address, as the tool expects it. */
const DOCUMENT = 'https://conformance-test.local/client-metadata.json'
const REDIRECT = 'http://127.0.0.1:41999/callback'
const HOME = 'https://runtime.test'
const MOST_SIGN_INS = 3
const isProgram = scenario.startsWith('auth/client-credentials')

let token: string | null = null
let asked: string[] = []
let signIns = 0
/** A client belongs to the service that knows it. */
const clients = new Map<string, KnownClient>()

const signal = (): AbortSignal => AbortSignal.timeout(20_000)
const mcp = (): McpClient => new McpClient({ fetch, settings: McpSettingsSchema.parse({ url, sign_in: token === null ? 'none' : 'bearer' }), secret: token, system: 'the server', mayAsk: true })

const signer: Signer = ({ clientId, issuer }) => {
  const key = createPrivateKey(context.private_key_pem!)
  const at = Math.floor(Date.now() / 1000)
  const part = (value: JsonObject): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  const text = `${part({ alg: 'ES256', typ: 'JWT' })}.${part({ iss: clientId, sub: clientId, aud: issuer, jti: randomBytes(12).toString('hex'), iat: at, exp: at + 300 })}`
  return `${text}.${signed('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

async function signIn(challenge: Challenge): Promise<void> {
  if (++signIns > MOST_SIGN_INS) throw new Error('The server wants a sign-in again and again')
  const service = await findSignIn({ fetch, url, challenge })
  const scope = scopeFor(challenge.error === 'insufficient_scope' ? { ...service, scopes: challenge.scopes } : service, { before: asked, toRenew: !isProgram })
  asked = scopesOf(scope ?? undefined)
  const own = { fetch, redirectUri: REDIRECT, home: HOME, scope }
  let client = clients.get(service.issuer)
  if (!client && context.client_id) client = { clientId: context.client_id, clientIn: context.private_key_pem ? 'signed' : clientInOf(service, context.client_secret !== undefined), secret: context.client_secret ?? null }
  if (!client) {
    const [way] = waysToBeKnown(service, isProgram ? 'program' : 'person', { document: DOCUMENT, redirectUri: REDIRECT })
    if (way === undefined) throw new Error('No way to be known at the service')
    client = way === 'document' ? clientByDocument(service, DOCUMENT) : await register(service, isProgram ? 'program' : 'person', own)
  }
  clients.set(service.issuer, client)
  const settings = { token_url: service.tokenUrl, client_id: client.clientId, client_in: client.clientIn, issuer: service.issuer, resource: service.resource }
  const ask = (grant: Record<string, string>) => askForTokens({ settings, secret: client.secret, system: 'the server' }, grant, { fetch, now: () => new Date(), sign: signer })
  if (isProgram) return void (token = (await ask({ grant_type: 'client_credentials', ...(scope !== null && { scope }) })).access)

  if (service.authorizeUrl === null) throw new Error('The service has no page that takes PKCE')
  const [verifier, state] = [randomBytes(32).toString('base64url'), randomBytes(16).toString('base64url')]
  const page = new URL(service.authorizeUrl)
  const query = { response_type: 'code', client_id: client.clientId, redirect_uri: REDIRECT, ...(scope !== null && { scope }), resource: service.resource, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }
  for (const [name, value] of Object.entries(query)) page.searchParams.set(name, value)
  const back = new URL((await fetch(page, { redirect: 'manual' })).headers.get('location')!)
  if (back.searchParams.get('state') !== state) throw new Error('The answer belongs to another question')
  const problem = issuerProblem({ expected: service.issuer, tellsIssuer: service.tellsIssuer, said: back.searchParams.get('iss') })
  if (problem !== null) throw new Error(problem)
  token = (await ask({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier })).access
}

/** Does it, and signs in when the server wants that. */
async function done<T>(work: (client: McpClient) => Promise<T>, client?: McpClient): Promise<T> {
  for (;;) {
    try {
      return await work(client ?? mcp())
    } catch (error) {
      if (error instanceof SignInNeeded) await signIn(error.challenge)
      else if (error instanceof RightsMissing && error.challenge.error === 'insufficient_scope') await signIn(error.challenge)
      else throw error
      client = undefined
    }
  }
}

/** A made-up value for each field that has to be there. */
function valuesFor({ properties = {}, required = [] }: JsonObject): JsonObject {
  const made: Record<string, unknown> = { string: 'made up', number: 2, integer: 2, boolean: true, array: [], object: {} }
  return Object.fromEntries((required as string[]).map((name) => [name, made[String((properties as Record<string, JsonObject>)[name]?.type)] ?? 'made up'])) as JsonObject
}

function callsFor(tools: ReadonlyArray<ReadTool['definition']>): Array<{ name: string; arguments: JsonObject }> {
  // this case looks at a schema that comes back through another tool
  const echo = scenario === 'json-schema-2020-12-preservation' && tools.find(({ name }) => name.includes('echo'))
  if (echo) return [{ name: echo.name, arguments: { schema: tools.find((tool) => tool !== echo)!.inputSchema } }]
  return tools.map(({ name, inputSchema }) => ({ name, arguments: valuesFor(inputSchema as JsonObject) }))
}

/** What a person would write into the form of a question: the values that the server suggests. */
const answersOf = (requests: Record<string, JsonObject>): Record<string, JsonObject> =>
  Object.fromEntries(Object.entries(requests).map(([key, { params }]) => {
    const { properties = {} } = ((params as JsonObject).requestedSchema ?? {}) as { properties?: Record<string, JsonObject> }
    return [key, { action: 'accept', content: Object.fromEntries(Object.entries(properties).map(([name, field]) => [name, field.default ?? (field.type === 'boolean' ? true : 'made up')])) as JsonObject }]
  }))

async function main(): Promise<void> {
  const client = scenario.startsWith('auth/') ? undefined : mcp()
  const tools = await done((one) => one.list(signal()), client)
  const usable = tools.filter(({ problem }) => problem === null)
  for (const { name, arguments: input } of context.toolCalls ?? callsFor(usable.map(({ definition }) => definition))) {
    const tool = usable.find(({ definition }) => definition.name === name)
    if (!tool) continue
    const rounds: Array<{ requests: Record<string, JsonObject>; state: string | null; responses: Record<string, JsonObject> }> = []
    for (;;) {
      try {
        await done((one) => one.call(tool, input, { signal: signal(), rounds }), client)
        break
      } catch (error) {
        if (!(error instanceof AsksBack) || rounds.length === 5) throw error
        rounds.push({ ...error.asked, responses: answersOf(error.asked.requests) })
      }
    }
  }
  if (scenario === 'http-standard-headers') {
    for (const { address } of await client!.resources(signal())) await client!.resource(address, { signal: signal() })
    for (const { name } of await client!.prompts(signal())) await client!.prompt(name, {}, { signal: signal() })
  }
  await client?.end()
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error)
    process.exit(1)
  },
)
