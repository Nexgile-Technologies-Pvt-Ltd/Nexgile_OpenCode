/**
 * A made-up system with an MCP server (docs/specs/other-systems.md): the library of policies of a firm. The protocol is spoken by
 * the SDK's own server over Streamable HTTP, so what the product sends is answered as a real server answers it: as a stream
 * of events, or as JSON (`json`).
 *
 * It has four tools: two that say that they read, one that says that it writes, and one that says nothing of it.
 *
 * With `signIn` (fake-sign-in.ts) each person comes with their own access, and finds only the policies that `sees` names for them.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import type { FakeSignIn } from './fake-sign-in.ts'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

export interface FakePolicy {
  id: string
  title: string
  text: string
}

export interface FakeMcpCall {
  tool: string
  arguments: Record<string, unknown>
  /** The token that the call came with. */
  token: string | null
  /** Whose access it was, where each person signs in. */
  person?: string
}

export interface FakeMcp extends SourceFake {
  readonly host: string
  readonly url: string
  /** Tokens that it takes; `null`: it asks nobody who they are. */
  tokens: Set<string> | null
  /** Where its people sign in; null: it takes `tokens`. */
  readonly signIn: FakeSignIn | null
  /** The policies that a person finds, by id; one who is not here finds all. */
  sees: Map<string, readonly string[]>
  /** The header with the token, lower case: `authorization` (as a Bearer token), or one of its own. */
  header: string
  /** Answers as JSON and not as a stream of events. */
  json: boolean
  /** Its tools are gone, or more of them are there. */
  tools: Set<'search' | 'read_document' | 'change_document' | 'latest_changes'>
  policies: FakePolicy[]
  /** Every call of a tool, in order. */
  calls: FakeMcpCall[]
  /** What the next call of a tool answers in place of its own answer. */
  next: { text?: string; isError?: boolean; blocks?: Array<Record<string, unknown>> } | null
}

export const POLICIES: readonly FakePolicy[] = [
  { id: 'POL-12', title: 'Keeping personal data', text: 'Data of a customer who left is deleted after 24 months. Invoices stay for 10 years.' },
  { id: 'POL-20', title: 'Payment approvals', text: 'A payment of more than 10,000 euros needs two people. Nobody approves a payment that they entered.' },
  { id: 'POL-31', title: 'Working with suppliers', text: 'A supplier is checked once a year.' },
]

const said = (text: string) => ({ content: [{ type: 'text' as const, text }] })

function serverOf(fake: FakeMcp, token: string | null, person: string | null): McpServer {
  const mine = person === null ? undefined : fake.sees.get(person)
  const policies = mine ? fake.policies.filter((p) => mine.includes(p.id)) : fake.policies
  const server = new McpServer({ name: 'policy-library', version: '4.2.0' })
  const used = <A extends Record<string, unknown>>(tool: string, answer: (args: A) => string) => async (args: A) => {
    fake.calls.push({ tool, arguments: args, token, ...(person === null ? {} : { person }) })
    const next = fake.next
    fake.next = null
    if (next) return { content: (next.blocks ?? [{ type: 'text', text: next.text ?? '' }]) as never, ...(next.isError ? { isError: true } : {}) }
    return said(answer(args))
  }
  const line = (p: FakePolicy) => `${p.id} ${p.title}\nhttps://${fake.host}/policies/${p.id}`
  if (fake.tools.has('search')) {
    server.registerTool(
      'search',
      { title: 'Search policies', description: 'Policies that hold these words.', inputSchema: { query: z.string(), limit: z.number().int().optional() }, annotations: { readOnlyHint: true } },
      used('search', ({ query, limit }: { query: string; limit?: number | undefined }) => {
        const words = query.toLowerCase().split(/\s+/)
        const found = policies.filter((p) => words.some((w) => `${p.title} ${p.text}`.toLowerCase().includes(w))).slice(0, limit ?? 10)
        return found.length === 0 ? 'Nothing found.' : found.map(line).join('\n\n')
      }),
    )
  }
  if (fake.tools.has('read_document')) {
    server.registerTool(
      'read_document',
      { title: 'Read a policy', description: 'The text of a policy by its id.', inputSchema: { id: z.string() }, annotations: { readOnlyHint: true } },
      used('read_document', ({ id }: { id: string }) => {
        const policy = policies.find((p) => p.id === id)
        return policy ? `${line(policy)}\n\n${policy.text}` : `There is no policy ${id}.`
      }),
    )
  }
  if (fake.tools.has('change_document')) {
    server.registerTool(
      'change_document',
      { title: 'Change a policy', description: 'Writes a new text into a policy.', inputSchema: { id: z.string(), text: z.string() }, annotations: { readOnlyHint: false } },
      used('change_document', ({ id }: { id: string; text: string }) => `${id} is changed.`),
    )
  }
  if (fake.tools.has('latest_changes')) {
    server.registerTool('latest_changes', { description: 'What changed last.' }, async () => used('latest_changes', () => `${policies[0]?.id ?? 'Nothing'} changed last.`)({}))
  }
  return server
}

export function createFakeMcp(options: { host: string; path?: string; tokens?: readonly string[] | null; policies?: readonly FakePolicy[]; signIn?: FakeSignIn } = { host: 'mcp.fabrikam.test' }): FakeMcp {
  const path = options.path ?? '/mcp'
  const fake: FakeMcp = {
    host: options.host,
    url: `https://${options.host}${path}`,
    tokens: options.tokens === null ? null : new Set(options.tokens ?? []),
    signIn: options.signIn ?? null,
    sees: new Map(),
    header: 'authorization',
    json: false,
    tools: new Set(['search', 'read_document', 'change_document', 'latest_changes']),
    policies: [...(options.policies ?? POLICIES)],
    calls: [],
    next: null,
    answersFor: (host) => host === options.host,
    async handle(request: SourceRequest): Promise<SourceAnswer> {
      const { signIn } = fake
      // RFC 9728: where its people sign in
      if (signIn && request.url.pathname === `/.well-known/oauth-protected-resource${path}`) {
        return { status: 200, body: { resource: fake.url, authorization_servers: [signIn.issuer], scopes_supported: ['policies.read'], bearer_methods_supported: ['header'] } }
      }
      if (request.url.pathname !== path) return { status: 404, body: { error: 'not found' } }
      const given = request.headers[fake.header] ?? null
      const token = fake.header === 'authorization' ? (given?.replace(/^Bearer /, '') ?? null) : given
      const person = signIn?.personOf(token, fake.url) ?? null
      if (signIn ? person === null : fake.tokens && (!token || !fake.tokens.has(token))) return this.failure(401, request)
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: fake.json })
      const server = serverOf(fake, token, person)
      await server.connect(transport)
      try {
        const body = request.body.byteLength > 0 ? new Uint8Array(request.body) : null
        const answer = await transport.handleRequest(new Request(request.url.href, { method: request.method, headers: request.headers, body }))
        const bytes = new Uint8Array(await answer.arrayBuffer())
        const headers = Object.fromEntries(answer.headers)
        delete headers['content-length']
        return { status: answer.status, headers, body: bytes }
      } finally {
        await server.close()
      }
    },
    failure(status) {
      if (status !== 401) return { status, body: { error: 'failed' } }
      const where = fake.signIn ? `, resource_metadata="https://${fake.host}/.well-known/oauth-protected-resource${path}", scope="policies.read"` : ''
      return { status, body: { error: 'invalid_token' }, headers: { 'www-authenticate': `Bearer error="invalid_token"${where}` } }
    },
  }
  return fake
}
