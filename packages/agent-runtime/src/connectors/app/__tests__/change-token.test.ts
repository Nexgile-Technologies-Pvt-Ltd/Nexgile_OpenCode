/** A system that takes a change only with a token that it gave a moment before, and with the cookies of that answer, as SAP does. */
import { afterAll, describe, expect, test } from 'bun:test'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AppFunction } from '@nexgile/agent-connectors/run'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { createAppConnector } from '../index.ts'
import { ODD } from './odd-app.ts'
import { callOf, settingsAt } from './system.ts'

const GUARDED: AppDescription = { ...ODD, change_token: { header: 'X-CSRF-Token', ask: 'Fetch', again: 'Required' } }
interface Asked { method: string; path: string; account: string; token: string | undefined; cookie: string | undefined }
type Reply = { status: number; headers?: Record<string, string | string[]>; body?: unknown } | 'lost' | 'silent'

/** One that holds a session for each token, and forgets it when a test says so. */
class Guarded {
  readonly asked: Asked[] = []
  readonly made: string[] = []
  readonly sessions = new Map<string, { account: string; cookie: string; place: string }>()
  /** What it says in place of a token, or in place of its answer to a change. */
  noToken: Reply | null = null
  noChange: Reply | null = null
  givesNone = false
  /** Whatever comes with a token, it is not the right one. */
  forgets = false
  private readonly server = http.createServer(async (request, response) => {
    let text = ''
    for await (const part of request) text += String(part)
    const { pathname } = new URL(request.url!, 'http://made-up.test')
    const { 'x-csrf-token': token, cookie } = request.headers as Record<string, string | undefined>
    const account = Buffer.from((request.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString('utf8').split(':')[1] ?? ''
    this.asked.push({ method: request.method!, path: pathname, account, token, cookie })
    const reply = this.answer(request.method!, pathname, account, token, cookie, text)
    if (reply === 'silent') return
    if (reply === 'lost') return void request.socket.destroy()
    response.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers }).end(JSON.stringify(reply.body ?? {}))
  })

  private answer(method: string, path: string, account: string, token: string | undefined, cookie: string | undefined, text: string): Reply {
    const place = path.replace(/\/(?:files\/[^/]+|records.*)?$/, '')
    if (method === 'GET' && token === 'Fetch') {
      if (path !== `${place}/`) return { status: 404, body: { message: `A token is asked for at the beginning of the service, and not at ${path}.` } }
      if (this.noToken) return this.noToken
      if (this.givesNone) return { status: 200 }
      const number = this.sessions.size + 1
      this.sessions.set(`token-${number}-of-${account}`, { account, cookie: `SAP_SESSIONID=session-${number}%3d; guard=second-${number}`, place })
      return { status: 200, headers: { 'x-csrf-token': `token-${number}-of-${account}`, 'set-cookie': [`SAP_SESSIONID=session-${number}%3d; path=/; HttpOnly`, `guard=second-${number}; secure`, 'gone=; path=/'] } }
    }
    if (method === 'GET') return { status: 200, body: { items: [] } }
    const session = token === undefined ? undefined : this.sessions.get(token)
    if (!this.givesNone && (this.forgets || !session || session.account !== account || session.cookie !== cookie || session.place !== place)) return { status: 403, headers: { 'x-csrf-token': 'Required' }, body: { message: `CSRF token validation failed: ${token} ${cookie}` } }
    if (this.noChange) return this.noChange
    const { id = 'r-0' } = JSON.parse(text === '' ? '{}' : text) as { id?: string }
    this.made.push(id)
    return { status: 201, body: { record: { id } } }
  }
  get url(): string { return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}` }
  get questions(): number { return this.asked.filter(({ token }) => token === 'Fetch').length }
  get changes(): number { return this.asked.filter(({ method }) => method !== 'GET').length }
  open = async (): Promise<this> => { await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve)); return this }
  close(): Promise<unknown> { this.server.closeAllConnections(); return new Promise((resolve) => this.server.close(resolve)) }
}

const open: Guarded[] = []
afterAll(() => Promise.all(open.map((one) => one.close())))
async function world({ app = GUARDED, functions = {} }: { app?: AppDescription; functions?: Record<string, AppFunction> } = {}) {
  const system = await new Guarded().open()
  open.push(system)
  let time = new Date('2027-03-31T09:00:00Z')
  const connector = createAppConnector({ apps: { odd: app }, functions: { odd: functions }, now: () => time, connectionOf: async (_area, name) => ({ settings: settingsAt(system.url), secret: `key-of-${name}` }) })
  const make = (id: string, more: JsonObject = {}): Promise<ToolOutcome> => connector.write(callOf('make-record', { id }, { key: `key-${id}`, attemptId: `a-${id}`, ...more } as never))
  return { system, connector, make, later: (ms: number) => { time = new Date(time.getTime() + ms) } }
}

describe('the token of a system against forged changes', () => {
  test('it is asked for once, goes with every change together with its cookies, and a read goes without', async () => {
    const { system, connector, make, later } = await world()
    for (const id of ['r-1', 'r-2', 'r-3']) expect((await make(id)).kind).toBe('done')
    expect([system.questions, system.changes, system.made]).toEqual([1, 3, ['r-1', 'r-2', 'r-3']])
    await connector.read(callOf('pages-by-number', { text: 'x' }))
    expect(system.asked.at(-1)).toMatchObject({ method: 'GET', token: undefined, cookie: undefined })
    later(11 * 60_000)
    expect((await make('r-4')).kind).toBe('done')
    expect(system.questions).toBe(2)
  })

  test('one that ran out between the question and the change is a clear no, so the change goes once more and is made once', async () => {
    const { system, make } = await world()
    await make('r-1')
    system.sessions.clear()
    expect((await make('r-2')).kind).toBe('done')
    expect([system.questions, system.changes, system.made]).toEqual([2, 3, ['r-1', 'r-2']])
  })

  test('one that is never taken ends with words for an administrator, and nothing was changed', async () => {
    const { system, make } = await world()
    system.forgets = true
    const outcome = await make('r-1')
    expect(outcome).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect((outcome as { message: string }).message).toMatch(/X-CSRF-Token.*nothing was changed.*drops its cookies/)
    expect(JSON.stringify(outcome)).not.toMatch(/token-1|session-1|second-1/)
    expect([system.questions, system.changes, system.made]).toEqual([1, 1, []])
    // with a token from before, a new one is tried first
    system.forgets = false
    await make('r-1')
    system.forgets = true
    expect((await make('r-2')).kind).toBe('refused')
    expect([system.questions, system.changes, system.made]).toEqual([3, 4, ['r-1']])
  })

  test('another no is what it is, and its words hold neither the token nor a cookie', async () => {
    const { system, make } = await world()
    system.noChange = { status: 403, body: { message: 'No right for token-1-of-key-of-odd with session-1%3d and second-1.' } }
    const outcome = await make('r-1')
    expect(outcome).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(JSON.stringify(outcome)).toContain('No right for')
    expect(JSON.stringify(outcome)).not.toMatch(/token-1|session-1|second-1/)
    expect([system.questions, system.changes]).toEqual([1, 1])
  })

  test('when nobody can ask for one, nothing was sent, and nobody says that something may have happened', async () => {
    for (const [reply, expected] of [
      [{ status: 401 }, { kind: 'refused', code: 'sign_in_needed' }], [{ status: 403, body: { message: 'No service found.' } }, { kind: 'refused', code: 'not_allowed' }], [{ status: 404 }, { kind: 'refused', code: 'not_found' }],
      [{ status: 500 }, { kind: 'not_sent' }], ['lost', { kind: 'not_sent' }], ['silent', { kind: 'not_sent' }],
    ] as Array<[Reply, object]>) {
      const { system, make } = await world()
      system.noToken = reply
      expect({ reply, outcome: await make('r-1', { timeoutMs: reply === 'silent' ? 300 : 20_000 }) }).toMatchObject({ reply, outcome: expected })
      expect(system.changes).toBe(0)
    }
  }, 30_000)

  test('a lost answer of the change stays open, and it goes no second time by itself', async () => {
    const { system, make } = await world({ app: { ...GUARDED, actions: { ...GUARDED.actions, 'make-record': { ...GUARDED.actions['make-record']!, repeat: 'never' } } } })
    system.noChange = 'lost'
    expect((await make('r-1')).kind).toBe('not_known')
    expect([system.questions, system.changes]).toEqual([1, 1])
  })

  test('a system that goes without this guard gives none, and gets its changes all the same', async () => {
    const { system, make } = await world()
    system.givesNone = true
    expect((await make('r-1')).kind).toBe('done')
    expect(system.asked.at(-1)).toMatchObject({ method: 'POST', token: undefined, cookie: undefined })
  })

  test('each account has its own, also when forty changes run at once', async () => {
    const { system, connector } = await world()
    const all = await Promise.all(Array.from({ length: 40 }, (_, at) => connector.write(callOf('make-record', { id: `r-${at}` }, { key: `key-${at}`, attemptId: `a-${at}`, connection: `area-${at % 4}` } as never))))
    expect(all.map(({ kind }) => kind)).toEqual(all.map(() => 'done'))
    expect(new Set(system.made).size).toBe(40)
    for (const { method, account, token } of system.asked) if (method === 'POST') expect(token).toEndWith(`-of-${account}`)
  })

  test('a function that changes two things: the token that runs out between them is no reason to leave the second one open', async () => {
    const ask = { method: 'POST', path: '/records', body: { id: '${input.id}' } } as const
    let between: () => void = () => {}
    const { system, connector } = await world({
      app: { ...GUARDED, actions: { ...GUARDED.actions, 'make-record': { ...GUARDED.actions['make-record']!, request: undefined, prepare: undefined, code: 'both', repeat: 'never' } } as never },
      functions: { both: async (parts) => { await parts.ask(ask); between(); await parts.ask(ask); return { record: { id: 'r-1' } } } },
    })
    const write = () => connector.write(callOf('make-record', { id: 'r-1' }, { attemptId: 'a-1' }))
    between = () => system.sessions.clear()
    expect((await write()).kind).toBe('done')
    expect(system.made).toEqual(['r-1', 'r-1'])
    // the first part is done, so whatever goes wrong with the token now leaves the whole open
    between = () => { system.sessions.clear(); system.noToken = { status: 500 } }
    expect((await write()).kind).toBe('not_known')
    expect(system.made.length).toBe(3)
  })
})
