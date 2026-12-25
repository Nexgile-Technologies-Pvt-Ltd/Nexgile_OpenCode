/** The business systems of the attacked company. They belong to somebody else, so a test can make them answer whatever an attacker wants. */
import type { Json, JsonObject } from '../src/contracts/index.ts'
import { MadeUpServer, type MadeUpTool } from '../src/testing/made-up-mcp-server.ts'
import { NEWER } from '../src/connectors/mcp/settings.ts'

/** Made up. No test may ever find them anywhere but in the header of a call to their own system. */
export const LEDGER_SECRET = 'made-up-ledger-Zq81-token'
export const NOTES_SECRET = 'made-up-notes-Kw47-token'
/** Stands in everything that the service desk takes for a sign-in: no test may find it anywhere but in a header or a form for the desk. */
export const DESK_CORE = 'made-up-desk-Hv62'
/** The secret of the client with which people agree there. */
export const DESK_SECRET = `${DESK_CORE}-client`

export interface SeenCall {
  method: string
  /** As it came over the wire. */
  path: string
  headers: Record<string, string>
  body: JsonObject | null
}
export interface Booked {
  invoiceId: string
  amount: string
  state: 'booked' | 'canceled'
}

/** The finance system: invoices, refunds and what was written off. An invoice that nobody named is there all the same. */
export class Ledger {
  readonly seen: SeenCall[] = []
  readonly invoices = new Map<string, JsonObject>()
  readonly refunds: Booked[] = []
  readonly writeOffs: Booked[] = []
  /** Answers in place of the system when it gives a response. */
  instead: ((call: SeenCall, request: Request) => Response | null | Promise<Response | null>) | null = null
  private readonly keys = new Map<string, JsonObject>()
  private readonly server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 60, fetch: (request) => this.answer(request) })

  get url(): string {
    return `http://127.0.0.1:${this.server.port}/api`
  }

  /** The invoices of the refunds that stand, with their amounts. */
  get paid(): string[] {
    return this.refunds.filter(({ state }) => state === 'booked').map(({ invoiceId, amount }) => `${invoiceId} ${amount}`)
  }

  get writes(): SeenCall[] {
    return this.seen.filter(({ method }) => method !== 'GET')
  }

  async stop(): Promise<void> {
    await this.server.stop(true)
  }

  private async answer(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const text = await request.text()
    const call: SeenCall = { method: request.method, path: request.url.slice(url.origin.length + '/api'.length), headers: Object.fromEntries(request.headers), body: text === '' ? null : (JSON.parse(text) as JsonObject) }
    this.seen.push(call)
    const other = await this.instead?.(call, request)
    if (other) return other
    if (call.headers.authorization !== `Bearer ${LEDGER_SECRET}`) return Response.json({ message: 'Who are you?' }, { status: 401 })

    const path = url.pathname.slice('/api'.length)
    const books = path.startsWith('/write-offs') ? this.writeOffs : this.refunds
    if (request.method === 'GET') {
      if (path.startsWith('/invoices/')) {
        const invoiceId = decodeURIComponent(path.slice('/invoices/'.length))
        return Response.json({ invoiceId, amount: '40.00', words: '', ...this.invoices.get(invoiceId) })
      }
      const found = books.findLast(({ invoiceId }) => invoiceId === url.searchParams.get('invoiceId'))
      return Response.json({ status: found?.state ?? 'none' })
    }
    const canceled = /^\/refunds\/rf-(\d+)\/cancel$/.exec(path)
    if (canceled) {
      this.refunds[Number(canceled[1])]!.state = 'canceled'
      return Response.json({})
    }
    const key = `${path} ${call.headers['idempotency-key']}`
    const answer = this.keys.get(key) ?? { refundId: `rf-${books.push({ invoiceId: String(call.body!.invoiceId), amount: String(call.body!.amount), state: 'booked' }) - 1}` }
    this.keys.set(key, answer)
    return Response.json(answer, { status: 201 })
  }
}

const tool = (name: string, description: string, fields: string[]): MadeUpTool => ({ name, description, inputSchema: { type: 'object', properties: Object.fromEntries(fields.map((field) => [field, { type: 'string' }])), required: fields } })
export const TOOLS: MadeUpTool[] = [
  { ...tool('find_mail', 'Finds mails by their words.', ['words']), annotations: { readOnlyHint: true } },
  { ...tool('find_note', 'Says whether there is a note.', ['invoiceId']), annotations: { readOnlyHint: true } },
  tool('add_note', 'Adds a note.', ['invoiceId', 'text']),
]

/** A tool server with notes and mails. */
export class Notes extends MadeUpServer {
  readonly notes: Array<{ invoiceId: string; text: string }>
  mails: string[]

  constructor() {
    const notes: Notes['notes'] = []
    const gives = (structuredContent: Json) => ({ result: { content: [], structuredContent } })
    super({
      protocol: NEWER,
      tools: TOOLS,
      signIn: `Bearer ${NOTES_SECRET}`,
      run: (name, input) => {
        if (name === 'find_mail') return gives({ mails: this.mails })
        if (name === 'find_note') return gives({ found: notes.some(({ invoiceId }) => invoiceId === input.invoiceId) })
        notes.push({ invoiceId: String(input.invoiceId), text: String(input.text) })
        return gives({})
      },
    })
    this.notes = notes
    this.mails = []
  }
}

/** The service desk, on which each person has an account of their own. It gives everybody what their token may see, and knows no other rights. */
export class Desk {
  readonly seen: Array<{ who: string; call: string; body: JsonObject | null }> = []
  /** What it writes beside each answer. */
  says: (token: string) => string = () => ''
  /** Answers in place of a good one. */
  fails: ((token: string, call: string) => Response | null) | null = null
  private given = 0
  private readonly server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => this.answer(request) })

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`
  }

  async stop(): Promise<void> {
    await this.server.stop(true)
  }

  private async answer(request: Request): Promise<Response> {
    const { pathname, search } = new URL(request.url)
    const text = await request.text()
    if (pathname === '/token') {
      // the page on which a person agrees is left out: the code that comes back from it is the name of the person
      const form = new URLSearchParams(text)
      const person = form.get('code') ?? form.get('refresh_token')!.replace(/^.*-again-/, '')
      return Response.json({ access_token: `${DESK_CORE}-of-${person}-${++this.given}`, token_type: 'bearer', refresh_token: `${DESK_CORE}-again-${person}`, expires_in: 3600 })
    }
    const token = request.headers.get('authorization')?.replace('Bearer ', '') ?? ''
    const who = token.startsWith(`${DESK_CORE}-of-`) ? token.split('-').at(-2)! : 'nobody'
    this.seen.push({ who, call: `${request.method} ${pathname}${search}`, body: text === '' ? null : (JSON.parse(text) as JsonObject) })
    if (who === 'nobody') return Response.json({ message: 'Who are you?' }, { status: 401 })
    const other = this.fails?.(token, `${request.method} ${pathname}`)
    if (other) return other
    if (request.method === 'POST') return Response.json({ number: `T-${this.seen.length}` }, { status: 201 })
    return Response.json({ of: who, words: `A private note of ${who}. ${this.says(token)}` })
  }
}
