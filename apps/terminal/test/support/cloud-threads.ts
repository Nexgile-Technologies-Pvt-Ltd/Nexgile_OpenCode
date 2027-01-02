/**
 * The made-up API for threads. What it answers is held against the same shapes as the real one, because the program's own client refuses anything else.
 * A test moves a thread on (`change`, `say`, `ask`), and whoever waits for a change hears of it at once.
 */
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import { COWORK_THREAD_ROUTES, type CoworkThreadAsk, type CoworkThreadMessage, type CoworkThreadPatch, type CoworkThreadPlace } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { madeUpThread } from './repos'

export const ACME = { id: '01936f3c-7a2b-7c4d-8e5f-60718293a401', slug: 'acme-dev', name: 'Acme' }
export const GLOBEX = { id: '01936f3c-7a2b-7c4d-8e5f-60718293a402', slug: 'globex-dev', name: 'Globex' }
export const SHOP = { id: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1', fullName: 'acme/shop', defaultBranch: 'main' }

export interface Asked {
  route: string
  query: Record<string, string>
  body: unknown
  key: string | null
  authorization: string | null
}

interface Place {
  organisation: CoworkThreadPlace['organisation']
  refused: CoworkThreadPlace['refused']
  repository: CoworkThreadPlace['repository']
  /** The addresses by which it is found */
  remotes: RegExp
}

export class MadeUpThreads {
  places: Place[] = [{ organisation: ACME, refused: null, repository: SHOP, remotes: /acme\/shop|host\.git/ }]
  threads: Array<{ orgId: string; thread: CoworkThread; messages: CoworkThreadMessage[]; asks: CoworkThreadAsk[]; patch: Partial<CoworkThreadPatch> }> = []
  readonly asked: Asked[] = []
  /** Its own no for the next calls of a route: the status, a code and words, or nothing at all (`away`) */
  readonly refusals = new Map<string, () => Response | 'away' | null>()
  mayAnswer = true
  state: { state: CoworkThreadPatch['state']; notice: string | null } = { state: 'read', notice: null }
  /** What an answer does to the thread */
  onAnswer: (answer: string) => void = () => {}
  onStart: (thread: CoworkThread) => void = () => {}
  private readonly waiting = new Set<() => void>()
  private readonly keys = new Map<string, string>()
  private count = 0

  add(more: Partial<CoworkThread> = {}, orgId = ACME.id): CoworkThread {
    const thread = madeUpThread({ id: this.nextId(), ...more })
    this.threads.push({ orgId, thread, messages: [], asks: [], patch: {} })
    return thread
  }

  nextId(): string { return `0198a1b2-c3${(0x10 + ++this.count).toString(16)}-7e5f-8a6b-1c2d3e4f5a6b` }

  of(id: string) { return this.threads.find((one) => one.thread.id === id)! }

  change(id: string, more: Partial<CoworkThread>): void {
    const one = this.of(id)
    one.thread = { ...one.thread, ...more, version: one.thread.version + 1 }
    for (const wake of this.waiting) wake()
  }

  say(id: string, from: CoworkThreadMessage['from'], text: string, more: Partial<CoworkThreadMessage> = {}): string {
    const { messages } = this.of(id)
    const message: CoworkThreadMessage = { id: `m${messages.length + 1}`, from, name: null, door: null, text, cut: false, interim: false, at: '2026-12-31T12:00:00.000Z', ...more }
    messages.push(message)
    return message.id
  }

  ask(id: string, ask: Partial<CoworkThreadAsk> & { what: string }): void {
    this.of(id).asks.push({ id: `ask-${crypto.randomUUID().slice(0, 8)}`, action: 'run', reason: null, edit: null, inApp: false, ...ask })
    this.change(id, { state: 'needs_you', question: { needs: 'approval', text: 'It asks for your yes', choices: [] } })
  }

  asks(route: string): Asked[] { return this.asked.filter((one) => one.route === route) }

  /** Every call of a route gets this no, until it is taken away. */
  refuse(route: string, status: number, code: string, message: string): void {
    this.refusals.set(route, () => no(status, code, message))
  }

  async answer(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const found = Object.values(COWORK_THREAD_ROUTES).map((route) => ({ route, match: request.method === route.method ? new RegExp(`^${route.path.replaceAll(/:\w+/g, '([^/]+)')}$`).exec(url.pathname) : null })).find((one) => one.match)
    if (!found) return no(404, 'not_found', 'There is no such route')
    const { route, match } = found
    const [orgId = '', threadId = '', askId = ''] = match!.slice(1).map(decodeURIComponent)
    const text = await request.text()
    const body = text ? JSON.parse(text) as Record<string, unknown> : undefined
    const key = request.headers.get('idempotency-key')
    this.asked.push({ route: route.id, query: Object.fromEntries(url.searchParams), body, key, authorization: request.headers.get('authorization') })
    const refusal = this.refusals.get(route.id)?.()
    if (refusal === 'away') return new Response('bad gateway', { status: 502 })
    if (refusal) return refusal
    if (route.id === 'threads.places') {
      const remotes = url.searchParams.getAll('remote')
      return Response.json({ items: this.places.map(({ remotes: known, organisation, refused, repository }) => ({ organisation, refused, repository: remotes.some((one) => known.test(one)) ? repository : null })) })
    }
    if (!this.places.some((one) => one.organisation.id === orgId)) return no(404, 'not_found', 'There is no such organisation')
    if (route.id === 'threads.list') {
      const begins = url.searchParams.get('id')?.toLowerCase() ?? ''
      const states = url.searchParams.get('state')?.split(',')
      return Response.json({ items: this.threads.filter((one) => one.orgId === orgId && one.thread.id.startsWith(begins) && (!states || states.includes(one.thread.state))).map((one) => one.thread).slice(0, Number(url.searchParams.get('limit') ?? 25)), nextCursor: null })
    }
    if (route.id === 'threads.start') {
      const before = key === null ? undefined : this.keys.get(key)
      if (before) return Response.json({ ...this.of(before).thread, created: false, otherWorkspaces: [] }, { status: 202 })
      const thread = this.add({ title: String(body!.title ?? body!.task).slice(0, 80), state: 'queued', link: null, startedAt: null, endedAt: null, costUsd: 0 }, orgId)
      if (key !== null) this.keys.set(key, thread.id)
      this.say(thread.id, 'person', String(body!.task), { door: 'cli' })
      setTimeout(() => this.onStart(thread), 20)
      return Response.json({ ...thread, created: true, otherWorkspaces: [] }, { status: 202 })
    }
    const one = this.threads.find((candidate) => candidate.orgId === orgId && candidate.thread.id === threadId)
    if (!one) return no(404, 'not_found', 'There is no such thread')
    const inside = { ...this.state, thread: one.thread }
    switch (route.id) {
      case 'threads.read':
        if (url.searchParams.has('waitFor') && Number(url.searchParams.get('version')) === one.thread.version) {
          await new Promise<void>((done) => {
            const wake = () => { this.waiting.delete(wake); done() }
            this.waiting.add(wake)
            request.signal.addEventListener('abort', wake)
          })
        }
        return Response.json(one.thread)
      case 'threads.messages': {
        const after = url.searchParams.get('after')
        const limit = Number(url.searchParams.get('limit'))
        const rest = this.state.state === 'read' ? one.messages.slice(after === null ? 0 : one.messages.findIndex((message) => message.id === after) + 1) : []
        const items = rest.slice(0, limit)
        return Response.json({ ...inside, items, nextCursor: rest.length > limit ? items.at(-1)!.id : null })
      }
      case 'threads.send': {
        const answer = body!.answer as string | undefined
        if (answer !== undefined && one.thread.question === null) return no(409, 'conflict', 'The thread asks nothing now')
        if (answer !== undefined) this.onAnswer(answer)
        return Response.json({ ...one.thread, message: { id: this.nextId(), state: 'taken', createdAt: '2026-12-31T12:00:00.000Z' } }, { status: 202 })
      }
      case 'threads.asks': return Response.json({ ...inside, items: one.asks, mayAnswer: this.mayAnswer })
      case 'threads.answer': {
        if (!one.asks.some((ask) => ask.id === askId)) return no(409, 'conflict', 'The thread does not ask that any more')
        one.asks = one.asks.filter((ask) => ask.id !== askId)
        this.onAnswer(String(body!.answer))
        return Response.json({ ...one.thread, answered: body!.answer })
      }
      case 'threads.stop': {
        const stopped = !['finished', 'failed', 'stopped'].includes(one.thread.state)
        if (stopped) this.change(threadId, { state: 'stopped', error: { code: 'stopped_by_person', message: 'Somebody stopped it' } })
        return Response.json({ ...one.thread, stopped })
      }
      case 'threads.patch': return Response.json({ ...inside, base: 'main', baseCommit: null, sent: null, patch: null, tooLarge: false, ...one.patch })
      case 'threads.changes': return Response.json({ ...inside, base: 'main', items: this.state.state === 'read' ? [{ path: 'src/export.ts', status: 'modified', added: 3, removed: 1, binary: false }, { path: 'logo.png', status: 'added', added: 0, removed: 0, binary: true }] : [], more: false })
      default: return no(404, 'not_found', 'Not made up')
    }
  }
}

const no = (status: number, code: string, message: string): Response => Response.json({ error: { code, message, requestId: 'req_made_up' } }, { status })
