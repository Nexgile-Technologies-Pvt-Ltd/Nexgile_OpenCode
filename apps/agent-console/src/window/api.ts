/** What the page of a talk asks the Runtime (`apps/agent-runtime/src/routes/visitors.ts`). All of it is about one agent and one visitor. */
import type { TalkSettings } from '@nexgile/agent-spec/public-window'
import { noteServerDate } from '@nexgile/ui/server-clock'
import type { OtherRoutes } from '../api/routes.ts'
import type { Source } from '../api/follow-stream.ts'
import { solve } from './riddle.ts'
import type { VisitorSecret } from './visitor.ts'

export type Face = OtherRoutes['visitors.look']['answer']['face']
export type Talk = OtherRoutes['visitors.messages']['answer']
export type Message = Talk['messages'][number]
export type Proof = Talk['proofs'][number]
export type Typed = OtherRoutes['visitors.prove']['answer']
type Said = OtherRoutes['visitors.say']['answer']

/** `line`: the Runtime does not answer. All others are its own words. */
export type Reason = 'line' | 'gone' | 'stopped' | 'used_up' | 'too_fast' | 'limit' | 'later' | 'over' | 'empty' | 'too_long' | 'content' | 'away' | 'wrong'
const REASONS: ReadonlySet<string> = new Set<Reason>(['stopped', 'used_up', 'too_fast', 'limit', 'later', 'over', 'empty', 'too_long', 'content', 'away', 'wrong'])

export class Refusal extends Error {
  constructor(
    readonly reason: Reason,
    /** What the company says itself to whoever wrote this. */
    readonly say: string | null = null,
    /** So long the Runtime wants nobody to ask the same again. */
    readonly seconds: number | null = null,
    /** Under which the log of the Runtime has it, when the mistake was there and not on the way. */
    readonly number: string | null = null,
  ) {
    super(reason)
  }
}

export type LiveEvent =
  | { type: 'turn.began' | 'turn.ended' | 'turn.failed'; number: number; turn: number }
  | { type: 'text'; number: number; turn: number; from: number; text: string }
  | { type: 'state'; turn: number; state: Message['state'] }
  | { type: 'again'; number: number }
  /** Where no stream comes through: the messages as they stand. */
  | { type: 'seen'; talk: Talk }

const PATIENCE_MS = 25_000

export class VisitorApi {
  constructor(
    private readonly settings: Pick<TalkSettings, 'api' | 'door' | 'site'>,
    private readonly language: string,
    private readonly secret: VisitorSecret,
  ) {}

  private url(path: string, query: Record<string, string> = {}): string {
    const { api, door, site } = this.settings
    return new URL(`${api}${path}?${new URLSearchParams({ door, ...(site !== null && { site }), language: this.language, ...query })}`, document.baseURI).href
  }

  private async ask(method: string, path: string, { query, body, signal, isStream = false }: { query?: Record<string, string>; body?: object; signal?: AbortSignal; isStream?: boolean } = {}): Promise<Response> {
    const secret = this.secret.get()
    const late = AbortSignal.timeout(PATIENCE_MS)
    let answer: Response
    try {
      answer = await fetch(this.url(path, query), {
        method,
        credentials: 'omit',
        cache: 'no-store',
        headers: { ...(secret !== null && { 'x-visitor': secret }), ...(body && { 'content-type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
        signal: signal && isStream ? signal : signal ? AbortSignal.any([signal, late]) : late,
      })
    } catch {
      // who asked has given it up, such as a stream that something on the way keeps to itself: that says nothing about the Runtime
      signal?.throwIfAborted()
      throw new Refusal('line')
    }
    noteServerDate(answer.headers.get('date'))
    if (answer.ok) return answer
    const { error } = (await answer.json().catch(() => ({}))) as { error?: { reason?: string; say?: string; requestId?: string } }
    // a no without the words of the Runtime is from something in between, such as a filter of the visitor's network: nobody may read there that a talk is deleted
    const reason = error?.reason !== undefined && REASONS.has(error.reason) ? (error.reason as Reason) : answer.status === 429 ? 'too_fast' : error === undefined || answer.status >= 500 ? 'line' : answer.status === 404 ? 'gone' : 'wrong'
    throw new Refusal(reason, error?.say ?? null, Number(answer.headers.get('retry-after')) || null, answer.status >= 500 ? (error?.requestId ?? null) : null)
  }

  async look(): Promise<{ face: Face; talk: string | null; handedOver: boolean }> {
    return (await this.ask('GET', '')).json()
  }

  async messages(talk: string, before?: number): Promise<Talk> {
    return (await this.ask('GET', `/talks/${talk}`, before === undefined ? {} : { query: { before: String(before) } })).json()
  }

  /** Sends a message, and solves the riddle when there is one. */
  async say(text: string, key: string, talk: string | null): Promise<{ talk: string; turn: number }> {
    this.secret.make()
    return this.solved<Extract<Said, { kind: 'taken' }>>('/messages', { text, key, talk })
  }

  /** Answers what the company says at once to somebody who may hurt themselves, or null. */
  async toPerson(contact: string, message: string, key: string, talk: string | null): Promise<string | null> {
    this.secret.make()
    return (await this.solved<{ kind: string; say?: string }>('/person', { contact, message, key, talk })).say ?? null
  }

  private async solved<Answer extends { kind: string }>(path: string, body: object): Promise<Answer> {
    for (let tries = 0, solution: object = {}; ; tries++) {
      const said = (await (await this.ask('POST', path, { body: { ...body, ...solution } })).json()) as Answer | { kind: 'riddle'; riddle: { text: string; bits: number } }
      if (said.kind !== 'riddle') return said as Answer
      // one is solved, and a harder one comes only when many others came in between
      if (tries > 3) throw new Refusal('later')
      solution = { riddle: await solve((said as { riddle: { text: string; bits: number } }).riddle) }
    }
  }

  async stop(talk: string): Promise<void> {
    await this.ask('POST', `/talks/${talk}/stop`)
  }

  async again(talk: string): Promise<void> {
    await this.ask('POST', `/talks/${talk}/again`)
  }

  async prove(talk: string, proof: string, typed: string): Promise<Typed> {
    return (await this.ask('POST', `/talks/${talk}/proofs/${proof}`, { body: { typed } })).json()
  }

  async codeAgain(talk: string, proof: string): Promise<{ nextAt: string }> {
    return (await this.ask('POST', `/talks/${talk}/proofs/${proof}/again`)).json()
  }

  async forget(): Promise<{ kept: number }> {
    return (await this.ask('DELETE', '/visitor')).json()
  }

  /** For `follow`: the answers while they are written. */
  live(talk: string): Source<LiveEvent> {
    return {
      open: async (last, signal) => (await this.ask('GET', `/talks/${talk}/events`, { query: { after: String(last) }, signal, isStream: true })).body!,
      ask: async (_, signal) => {
        const now = (await (await this.ask('GET', `/talks/${talk}`, { signal })).json()) as Talk
        return { events: [{ type: 'seen', talk: now }], last: now.events }
      },
      means: (error) => (!(error instanceof Refusal) ? 'cut' : error.reason === 'line' ? 'away' : error.reason === 'too_fast' ? 'ask' : 'end'),
    }
  }
}
