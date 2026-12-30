/** A made-up server of each kind, a connection that leads to it, and a workbench that has prepared some commits. */
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { createGitHost, type RepositoryOnHost, RepositoryInMemory } from '../../../git-in-tests/index.ts'
import type { TestRepository } from '@nexgile/agent-spec/schema'
import type { Fetch } from '../../../http/index.ts'
import { createGitConnector, type PreparedChange } from '../connector.ts'
import { type GitServer, USUAL_AUTHOR_EMAIL } from '../settings.ts'
import { FACES } from './faces.ts'

export const NOW = new Date('2027-02-01T09:00:00Z')
export const TOKEN = 'a-token-that-nobody-may-see'
export const FILES = { 'src/price.js': 'export const price = 1.9\n', 'README.md': 'A shop.\n', '.github/workflows/test.yml': 'on: push\n' }
export const SHOP: TestRepository = {
  name: 'acme/shop', files: FILES,
  issues: [{ number: '214', title: 'A lamp costs too much', text: '190 in place of 119' }],
  checks: [{ name: 'tests', red_first: 1, words: 'price.test.js: 119 was expected' }],
  comments: [{ author: 'mia', text: 'Why not 1.19 in one place?', file: 'src/price.js', line: 1 }, { author: 'tom', text: 'Thank you.' }],
}
export interface Call { method: string; url: string; authorization: string | null }

/** What a workbench has made of a repository: the same files, and new commits by an agent. */
export class Bench {
  readonly git: RepositoryInMemory
  readonly prepared = new Map<string, PreparedChange>()
  constructor(files: Readonly<Record<string, string>> = FILES) {
    this.git = new RepositoryInMemory(files, 'main', NOW)
  }
  commit(branch: string, files: Readonly<Record<string, string>>, { by = USUAL_AUTHOR_EMAIL, message = 'Repair', base = this.git.refs.get('refs/heads/main')! }: { by?: string; message?: string; base?: string } = {}): string {
    const id = this.git.change(branch, files, message, NOW, { by: { name: 'Repair clerk', email: by } })
    const commits: string[] = []
    for (let at = id; at !== base; at = this.git.commit(at).parents[0]!) commits.push(at)
    const [before, after] = [this.git.filesOf(base), this.git.filesOf(id)]
    this.prepared.set(id, {
      commits, rests: [base], authors: [...new Set(commits.map((one) => this.git.commit(one).author.email))], holds: [],
      files: Object.keys(after).filter((name) => before[name] !== after[name]), objects: () => Promise.resolve(this.git.objectsBetween(base, id)),
    })
    return id
  }
}
export function worldOf(server: GitServer, { settings = {}, spec = SHOP, secret = TOKEN, bench = new Bench(spec.files) }: { settings?: JsonObject; spec?: TestRepository; secret?: string | null; bench?: Bench } = {}) {
  let clock = NOW.getTime()
  const now = () => new Date(clock)
  const host = createGitHost([spec], { now })
  const calls: Call[] = []
  const face = FACES[server]
  /** Stands before the server: a test can hold up a call, lose its answer or answer in its place. */
  const before: { on: ((request: Request) => Response | 'lose' | null | Promise<Response | 'lose' | null>) | null } = { on: null }
  const serve = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    if (server === 'other' && url.pathname.startsWith('/api/')) throw new Error('Nobody asks this server for more than its repositories.')
    if (!face) return host.fetch(request.url, { method: request.method, headers: request.headers, ...(request.method === 'POST' && { body: await request.arrayBuffer() }) })
    const git = face.git(url.pathname)
    if (git !== null) {
      const what = /(info\/refs|git-upload-pack|git-receive-pack)$/.exec(url.pathname)![1]!
      return host.fetch(`https://git.example.test/${git}.git/${what}${url.search}`, { method: request.method, headers: request.headers, ...(request.method === 'POST' && { body: await request.arrayBuffer() }) })
    }
    const found = face.find(url.pathname)
    const at = found && host.repository(found.name)
    if (!at) return Response.json({ message: 'Not Found' }, { status: 404 })
    const answer = face.answer({ at, name: found.name, method: request.method, path: found.rest, query: url.searchParams, body: request.method === 'POST' ? ((await request.json()) as JsonObject) : {} })
    return answer instanceof Response ? answer : Response.json(answer, { status: request.method === 'POST' ? 201 : 200 })
  }
  const fetch: Fetch = async (input, init) => {
    const request = new Request(input as string, init as RequestInit)
    calls.push({ method: request.method, url: request.url, authorization: request.headers.get('authorization') })
    if (secret !== null && request.headers.get('authorization') === null) return new Response('Who are you?', { status: 401 })
    const early = (await before.on?.(request)) ?? null
    if (early instanceof Response) return early
    const answer = await serve(request)
    if (early === 'lose') throw Object.assign(new Error('The line broke.'), { code: 'ECONNRESET' })
    return answer
  }
  const all: JsonObject = { server, url: face?.url ?? 'https://git.example.test', repositories: ['acme/shop'], ...settings }
  const connection = { settings: all, secret }
  const connector = createGitConnector({
    connectionOf: () => Promise.resolve(connection), fetch, now,
    changes: { of: ({ runId, commit }) => Promise.resolve(runId === 'run-1' ? (bench.prepared.get(commit) ?? null) : null) },
  })
  /** With an action, the gateway says how its key is sent. */
  const isWrite = ({ git }: JsonObject): boolean => ['push', 'open_pull_request', 'answer_review'].includes(git as string)
  const callOf = (operation: JsonObject, input: JsonObject, more: Partial<ToolCall> = {}): ToolCall => ({
    areaId: 'shop', connection: 'code', operation: isWrite(operation) ? { ...operation, key_sent_as: 'none' } : operation, input: { repository: spec.name, ...input }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, from: { runId: 'run-1', requestKey: 'k' }, ...more,
  })
  return {
    connector, bench, calls, before, connection, callOf,
    shop: host.repository(spec.name) as RepositoryOnHost,
    pass: (ms: number) => void (clock += ms),
    read: (operation: JsonObject, input: JsonObject = {}, more?: Partial<ToolCall>): Promise<ToolOutcome> => connector.read(callOf(operation, input, more)),
    write: (operation: JsonObject, input: JsonObject = {}, more?: Partial<ToolCall>): Promise<ToolOutcome> => connector.write(callOf(operation, input, { attemptId: 'attempt-1', ...more })),
    /** The call that opens a pull request for a commit. */
    opening: (commit: string, more: JsonObject = {}): JsonObject => ({ branch: 'agent/lamp', into: 'main', commit, title: 'Right price', text: 'It was 1.9.', ...more }),
  }
}
export const OPEN = { git: 'open_pull_request' }
export const PUSH = { git: 'push' }
export const ANSWER = { git: 'answer_review' }

export type Done = Extract<ToolOutcome, { kind: 'done' }>
export function done<Output>(outcome: ToolOutcome): Output {
  if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
  return outcome.output as Output
}
export const codeOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)
