/**
 * Two organisations with projects of Studio, and a runner on which a test plays the model of the assistant (STU-3). The model of a test
 * calls the assistant's tools as a real one does: over `/mcp`, with the token that its answer was given.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_DOCUMENT_TYPES, StudioAnswerDelta, StudioAnswerDone, StudioChat, StudioChatDocument, StudioChatSent, StudioDraftAnswer, StudioPackage, StudioProject, StudioSaved, StudioVersionList, type StudioChatMessage, type StudioDraft, type StudioFileInput,
} from '@nexgile/platform-client'
import { checkSpecAgentJobRequest, type SpecAgentJobRequest, type SpecAgentJobResult } from '@nexgile/shared/specs'
import { checkSpecAgentChatRequest, SPEC_AGENT_CHAT_NO_ROOM, type SpecAgentChatEvent, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import type { RateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { assistantTurnsIdle, resetAssistantTurnsForTests } from '../turns.ts'

export { REFUND }
export const ACTION = 'ontology/actions/book-refund.yaml'
export const WORKFLOW = 'workflows/refund.yaml'
export const READER = 'agents/letter-reader.yaml'
/** A file of the refund package with one text of it different. */
export function edited(path: string, from: string | RegExp, to: string, files = REFUND): StudioFileInput {
  const { content } = files.find((file) => file.path === path)!
  const after = content.replace(from, to)
  expect(after).not.toBe(content)
  return { path, content: after }
}

const ENGINE = 'engine-ws-studio'
const ALLOWED = { allowed: true, remaining: 1, resetAt: 0 }
const NO_LIMITS: RateLimitStore = { hit: () => Promise.resolve(ALLOWED), peek: () => Promise.resolve(ALLOWED) }
const USAGE = { inputTokens: 900, outputTokens: 80, costUsd: 0.02, model: 'made-up-model', toolCalls: 1 }

export interface ToolSaid {
  isError: boolean
  result: any
  text: string
}

/** What a test's model has of its answer. */
export interface ModelTurn {
  req: SpecAgentChatRequest
  tools: Client
  call(name: string, input?: Record<string, unknown>): Promise<ToolSaid>
  /** The next event. With `seq`: one that the runner sends once more. */
  push(event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'> & { seq?: number }): void
  say(text: string): void
  /** Ends the answer with this text. */
  done(text?: string, more?: Partial<SpecAgentChatEvent>): void
}
export type Model = (turn: ModelTurn) => Promise<void> | void

/** A question about the documents of a chat, as the runner gets it. */
export interface Question {
  jobId: string
  /** The instructions, and what is read. */
  instructions: string
  text: string
  maxCostUsd: number
  /** The connection and the model, when it is not the one that the workspace has. */
  asks?: string
}
/** What the model of a test answers to it: JSON, a text, or how the job ends without an answer. */
export type Reader = (question: Question, number: number) => unknown
export class JobEnds extends Error {
  constructor(readonly error: NonNullable<SpecAgentJobResult['error']>, readonly detail?: string) {
    super(error)
  }
}

export interface AssistantWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  app: WorldApp
  runner: FakeRunnerCalls
  /** How often the runner says that the turn before is still running. */
  busy: number
  /** How often it says that other answers take its memory. */
  noRoom: number
  cfg: SpecsAgentConfig
  requests: SpecAgentChatRequest[]
  /** The answers that the runner was told to stop. */
  stopped: string[]
  /** What the model does with the next answers. */
  model: Model
  /** What the model answers to questions about documents, which cost 0.03 USD each. */
  reader: Reader
  questions: Question[]
  /** The questions that the runner was told to stop. */
  stoppedQuestions: string[]
  /** What went wrong in a model of a test. */
  broken: unknown[]
  url(project: string, rest?: string, orgId?: string): string
  call(who: Person, method: string, project: string, rest?: string, body?: unknown): Promise<Answer>
  project(files?: StudioFileInput[]): Promise<string>
  save(project: string, files: StudioFileInput[], deleted?: string[]): Promise<number>
  files(project: string): Promise<Map<string, string>>
  versions(project: string): Promise<StudioVersionList['versions']>
  /** Sends a message (a new chat without `chatId`), which has to be taken. */
  send(who: Person, project: string, text: string, chatId?: string, documents?: string[]): Promise<{ chatId: string; answerId: string }>
  /** Gives a file to the assistant. */
  upload(who: Person, project: string, name: string, bytes: string | Uint8Array, contentType?: string): Promise<Answer>
  /** The same, which has to be taken. */
  give(who: Person, project: string, name: string, bytes: string | Uint8Array): Promise<StudioChatDocument>
  /** The same as `send`, and waits until the answer has ended. */
  ask(who: Person, project: string, text: string, model: Model, chatId?: string, documents?: string[]): Promise<{ chatId: string; answer: StudioChatMessage }>
  messages(who: Person, project: string, chatId: string): Promise<StudioChatMessage[]>
  ended(who: Person, project: string, chatId: string, answerId: string): Promise<StudioChatMessage>
  draft(who: Person, project: string, chatId: string): Promise<StudioDraft | null>
  stream(who: Person, project: string, chatId: string, lastEventId?: string): Promise<AnswerStream>
  client(token: string): Promise<Client>
  inA<T>(work: (tx: OrgTx) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export interface AnswerStream {
  status: number
  deltas: StudioAnswerDelta[]
  done: StudioChatMessage[]
  ids: string[]
  isOver: boolean
  close(): Promise<void>
}

export async function until<T>(what: string, read: () => Promise<T> | T, fits: (value: T) => boolean, timeoutMs = 20_000): Promise<T> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (fits(value)) return value
    if (Date.now() > end) throw new Error(`waited too long for ${what}`)
    await Bun.sleep(20)
  }
}

/** `withoutLimits`: as many requests as somebody wants, for a run that measures the assistant and not the service. */
export async function assistantWorld(tag: string, { withoutLimits = false } = {}): Promise<AssistantWorld> {
  resetAssistantTurnsForTests()
  const w = await orgsWorld()
  const c = await twoOrgs(w, tag)
  const A = c.orgA.id
  const cfg: SpecsAgentConfig = { ...w.deps.config.specsAgent, chatMaxCostUsd: 0.5, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 600_000, chatTurnsPerPersonPerDay: 500, orgDailyCostUsd: 1_000 }
  const runner = createFakeRunnerCalls()
  const workspaces = new Map<string, Promise<string>>()
  const madeWorkspace = async (orgId: string): Promise<string> => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider)
      values (${id}, ${orgId}, ${`studio-${id.slice(-6)}`}, ${c.members.A.owner.userId}, 'studio_agent', 'running', 'running', 'fake')`
    return id
  }
  const createStudioWorkspace = async (orgId: string) => {
    if (!workspaces.has(orgId)) workspaces.set(orgId, madeWorkspace(orgId))
    return { id: await workspaces.get(orgId)! }
  }
  const app = w.app({ config: { specsAgent: cfg }, deps: { runnerCalls: { ...runner.deps, openConnections: () => 0, close: () => {} }, runners: Object.assign(Object.create(w.deps.runners), { createStudioWorkspace }), ...(withoutLimits && { rateLimitStore: NO_LIMITS }) } })
  const clients: Client[] = []
  const streams: AnswerStream[] = []

  const world: AssistantWorld = {
    w, c, A, app, runner, cfg,
    requests: [], stopped: [], broken: [], busy: 0, noRoom: 0, questions: [], stoppedQuestions: [],
    reader: () => ({ rules: [], objects: [], roles: [], dates: [], same: [], against: [], exceptions: [] }),
    model: (turn) => turn.done('Understood.'),
    url: (project, rest = '', orgId = A) => `/api/v1/orgs/${orgId}/studio/projects/${project}/assistant${rest}`,
    call: (who, method, project, rest = '', body) => app.call(who, method, world.url(project, rest), body),
    async project(files = REFUND) {
      const made = await app.call(c.members.A.editor, 'POST', `/api/v1/orgs/${A}/studio/projects`, { title: 'Refunds', files })
      expect([made.status, made.text.slice(0, 500)]).toEqual([201, expect.any(String)])
      return StudioProject.parse(made.body).id
    },
    async save(project, files, deleted = []) {
      const base = (await world.versions(project))[0]!.version
      const saved = await app.call(c.members.A.owner, 'POST', `/api/v1/orgs/${A}/studio/projects/${project}/versions`, { base, files, deleted })
      expect([saved.status, saved.text.slice(0, 500)]).toEqual([200, expect.any(String)])
      return StudioSaved.parse(saved.body).version.version
    },
    async files(project) {
      const { version } = (await world.versions(project))[0]!
      const answer = await app.call(c.members.A.viewer, 'GET', `/api/v1/orgs/${A}/studio/projects/${project}/versions/${version}/package`)
      return new Map(StudioPackage.parse(answer.body).files.map(({ path, content }) => [path, content]))
    },
    versions: async (project) => StudioVersionList.parse((await app.call(c.members.A.viewer, 'GET', `/api/v1/orgs/${A}/studio/projects/${project}/versions`)).body).versions,
    async upload(who, project, name, bytes, contentType = STUDIO_DOCUMENT_TYPES[name.split('.').at(-1) as keyof typeof STUDIO_DOCUMENT_TYPES]) {
      const res = await app.fetch(`${BASE}${world.url(project, `/documents?name=${encodeURIComponent(name)}`)}`, { method: 'POST', headers: { ...authHeaders(who, new URL(BASE).origin), 'content-type': contentType }, body: Buffer.from(bytes as Uint8Array) })
      const text = await res.text()
      return { status: res.status, headers: res.headers, text, body: JSON.parse(text) }
    },
    async give(who, project, name, bytes) {
      const given = await world.upload(who, project, name, bytes)
      expect([given.status, given.text.slice(0, 500)]).toEqual([201, expect.any(String)])
      return StudioChatDocument.parse(given.body)
    },
    async send(who, project, text, chatId, documents) {
      const sent = await world.call(who, 'POST', project, chatId ? `/chats/${chatId}/messages` : '/chats', { text, ...(documents && { documents }) })
      expect([sent.status, sent.text.slice(0, 500)]).toEqual([201, expect.any(String)])
      const { chat, answer } = StudioChatSent.parse(sent.body)
      return { chatId: chat.id, answerId: answer.id }
    },
    async ask(who, project, text, model, chatId, documents) {
      world.model = model
      const sent = await world.send(who, project, text, chatId, documents)
      const answer = await world.ended(who, project, sent.chatId, sent.answerId)
      expect(world.broken).toEqual([])
      return { chatId: sent.chatId, answer }
    },
    async messages(who, project, chatId) {
      const answer = await world.call(who, 'GET', project, `/chats/${chatId}`)
      expect(answer.status).toBe(200)
      return StudioChat.parse(answer.body).messages
    },
    ended: async (who, project, chatId, answerId) =>
      (await until('the answer to end', async () => (await world.messages(who, project, chatId)).find(({ id }) => id === answerId), (answer) => answer !== undefined && answer.status !== 'streaming'))!,
    async draft(who, project, chatId) {
      const answer = await world.call(who, 'GET', project, `/chats/${chatId}/draft`)
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
      return StudioDraftAnswer.parse(answer.body).draft
    },
    async stream(who, project, chatId, lastEventId) {
      const res = await app.fetch(`${BASE}${world.url(project, `/chats/${chatId}/events`)}`, { headers: { cookie: who.cookie, accept: 'text/event-stream', ...(lastEventId && { 'last-event-id': lastEventId }) } })
      const stream: AnswerStream = { status: res.status, deltas: [], done: [], ids: [], isOver: false, close: async () => {} }
      if (res.status !== 200) return stream
      const reader = (res.body as ReadableStream<Uint8Array>).getReader()
      stream.close = () => reader.cancel().catch(() => {})
      streams.push(stream)
      void (async () => {
        const decoder = new TextDecoder()
        let waiting = ''
        for (;;) {
          const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
          if (done) break
          waiting += decoder.decode(value, { stream: true })
          const parts = waiting.split('\n\n')
          waiting = parts.pop()!
          for (const part of parts) {
            const field = (name: string) => part.split('\n').find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2)
            const data = field('data')
            if (data === undefined) continue
            stream.ids.push(field('id')!)
            if (field('event') === 'done') stream.done.push(StudioAnswerDone.parse(JSON.parse(data)).message)
            else stream.deltas.push(StudioAnswerDelta.parse(JSON.parse(data)))
          }
        }
        stream.isOver = true
      })()
      return stream
    },
    async client(token) {
      const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
      clients.push(client)
      return client
    },
    inA: (work) => w.t.db.withOrg(A, work),
    async close() {
      await Promise.all(streams.map((stream) => stream.close()))
      await assistantTurnsIdle()
      await Promise.all(clients.map((client) => client.close().catch(() => {})))
      await w.close()
    },
  }

  const turns = new Map<string, ModelTurn>()
  runner.onCall('workspaces:get', () => [{ id: ENGINE, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', async (args) => {
    if (world.noRoom-- > 0) throw new RunnerCallError('runner_error', SPEC_AGENT_CHAT_NO_ROOM, 'HANDLER_ERROR')
    if (world.busy-- > 0) throw new RunnerCallError('runner_error', 'A turn of this chat is still running', 'HANDLER_ERROR')
    const req = checkSpecAgentChatRequest(args[1])
    world.requests.push(req)
    const tools = await world.client(req.mcp!.token)
    let seq = 0
    const turn: ModelTurn = {
      req, tools,
      async call(name, input = {}) {
        const said = await tools.callTool({ name, arguments: input })
        return { isError: said.isError === true, result: said.structuredContent, text: (said.content as Array<{ text?: string }>).map(({ text }) => text ?? '').join('\n') }
      },
      push: (event) => void runner.push('specs:agentChatEvent', [ENGINE, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }]),
      say: (text) => turn.push({ kind: 'delta', text }),
      done: (text = 'Done.', more = {}) => turn.push({ kind: 'done', text, usage: USAGE, toolsUnreachable: false, ...more }),
    }
    turns.set(req.messageId, turn)
    // the runner answers that it has taken the message, and the model works after that
    setTimeout(() => void Promise.resolve(world.model(turn)).catch((error: unknown) => {
      world.broken.push(error)
      turn.push({ kind: 'error', error: 'turn_failed' })
    }), 5)
    return { sessionId: `session-${world.requests.length}`, continued: false, toolsReachable: true }
  })
  runner.onCall('specs:agentChatCancel', (args) => {
    world.stopped.push(args[2] as string)
    turns.get(args[2] as string)?.push({ kind: 'error', error: 'canceled', usage: { ...USAGE, costUsd: 0.007 } })
    return { stopped: true, usage: { ...USAGE, costUsd: 0.007 } }
  })
  const running = new Set<string>()
  const finishQuestion = (req: SpecAgentJobRequest, result: Partial<SpecAgentJobResult>) => {
    if (!running.delete(req.jobId)) return
    runner.push('specs:agentJobFinished', [ENGINE, { jobId: req.jobId, sessionId: `job-${req.jobId}`, ok: result.reply !== undefined, usage: { inputTokens: 3_000, outputTokens: 700, costUsd: 0.03, model: 'made-up-reader' }, ...result }])
  }
  runner.onCall('specs:runAgentJob', (args) => {
    const req = checkSpecAgentJobRequest(args[1])
    // a question has nothing but its words, and maybe which model is asked: no folder, no tool
    const { llmConnection, model, ...rest } = req
    expect(Object.keys(rest).sort()).toEqual(['jobId', 'maxCostUsd', 'prompt', 'timeoutMs'])
    const [instructions, text] = req.prompt.split('\n\n# What you read\n\n') as [string, string]
    const question: Question = { jobId: req.jobId, instructions, text, maxCostUsd: req.maxCostUsd, ...(model !== undefined && { asks: `${llmConnection} ${model}` }) }
    running.add(req.jobId)
    world.questions.push(question)
    const number = world.questions.length
    setTimeout(async () => {
      try {
        const said = await world.reader(question, number)
        finishQuestion(req, { reply: typeof said === 'string' ? said : JSON.stringify(said) })
      } catch (error) {
        if (!(error instanceof JobEnds)) world.broken.push(error)
        finishQuestion(req, error instanceof JobEnds ? { error: error.error, ...(error.detail && { detail: error.detail }) } : { error: 'turn_failed' })
      }
    }, 5)
    return { sessionId: `job-${req.jobId}` }
  })
  runner.onCall('specs:cancelAgentJob', (args) => {
    world.stoppedQuestions.push(args[1] as string)
    finishQuestion({ jobId: args[1] as string } as SpecAgentJobRequest, { error: 'canceled', usage: { inputTokens: 10, outputTokens: 0, costUsd: 0.001, model: 'made-up-reader' } })
    return { stopped: true }
  })
  await shareAiConnection(app, c.members.A.owner, A)
  return world
}
