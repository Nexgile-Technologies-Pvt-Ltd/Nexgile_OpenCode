/** The way between the Runtime and an MCP server that is a program of this machine. The Runtime is played by `fetch` here; the real one, with the official servers, is in apps/agent-runtime. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Surroundings } from '../../command.ts'
import { LocalServers } from '../local-servers.ts'
import { openPlace, type Place } from '../place.ts'
import { readDevFile } from '../settings.ts'

const PROGRAM = join(import.meta.dir, 'stdio-program.ts')
const LIMITS = { silentMs: 300, readyMs: 10_000, tellMs: 5_000, againMs: 200, idleMs: 60_000 }
const META = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }

let cwd: string
let place: Place
let open: LocalServers[] = []
let around: Surroundings
beforeAll(async () => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'dev servers ')))
  mkdirSync(join(cwd, 'pkg'))
  around = { cwd, env: { ...process.env, MY_KEY: 'x', ANTHROPIC_API_KEY: 'hidden-word' }, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal }
  place = await openPlace(join(cwd, 'pkg'), around)
})
afterEach(async () => {
  await Promise.all(open.map((servers) => servers.close()))
  open = []
})
afterAll(() => rmSync(cwd, { recursive: true, force: true }))

const fileWith = (connections: Record<string, unknown>) => {
  writeFileSync(join(cwd, 'pkg/.nexgile-dev.yaml'), JSON.stringify({ connections }))
  return readDevFile(join(cwd, 'pkg'), undefined, around)
}
const program = (kind: string, more: { env?: string[]; starts?: string } = {}) => ({ kind: 'mcp', program: { command: [process.execPath, PROGRAM, kind, ...(more.starts ? [more.starts] : [])], ...(more.env && { env: more.env }) } })

const isGone = async (pid: number): Promise<boolean> => {
  for (let left = 200; left > 0; left--) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await Bun.sleep(10)
  }
  return false
}

const begin = async (connections: Record<string, unknown>, limits: Partial<typeof LIMITS> = {}) => {
  const told: string[] = []
  const servers = new LocalServers(place, around, (line) => told.push(line), { ...LIMITS, ...limits })
  open.push(servers)
  const file = fileWith(connections)
  expect(file.findings).toEqual([])
  await servers.open(file)
  await servers.use(file)
  await servers.ready(new AbortController().signal)
  const send = (name: string, { session, headers, ...init }: { method?: string; body?: string; signal?: AbortSignal; headers?: Record<string, string>; session?: string } = {}) =>
    fetch(servers.addressOf(name), { method: 'POST', ...init, headers: { authorization: `Bearer ${servers.key}`, ...(session && { 'mcp-session-id': session }), ...headers } })
  let lastId = 100
  const ask = async (name: string, method: string, params: Record<string, unknown> = {}, session?: string, signal?: AbortSignal) => {
    const id = ++lastId
    const response = await send(name, { body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), ...(session && { session }), ...(signal && { signal }) })
    const answer: any = response.status === 200 ? await response.json() : null
    if (answer) expect(answer.id).toBe(id)
    return { status: response.status, session: response.headers.get('mcp-session-id'), answer }
  }
  const greet = async (name: string) => (await ask(name, 'initialize', { protocolVersion: '2025-11-25', capabilities: {} })).session!
  const call = async (name: string, tool: string, input: unknown = {}, session?: string, signal?: AbortSignal) =>
    (await ask(name, 'tools/call', { name: tool, arguments: input, ...(session ? {} : META) }, session, signal)).answer?.result?.structuredContent
  return { told, servers, send, ask, greet, call }
}

test('a server of the newer version: one process for everybody, and each gets the answer to their own question', async () => {
  const { told, call, ask } = await begin({ files: program('newer') })
  expect(told).toEqual([expect.stringMatching(/^Program: "files" answers\. What it writes beside its answers is in \S*mcp-files\.log$/)])
  expect((await ask('files', 'server/discover', META)).answer.result.supportedVersions).toEqual(['2026-07-28'])
  const values = await Promise.all([30, 10, 20].map((ms) => call('files', 'later', { ms, value: ms })))
  expect(values).toEqual([{ value: 30 }, { value: 10 }, { value: 20 }])
  const [one, other] = [await call('files', 'count'), await call('files', 'count')]
  expect(other).toEqual({ ...one, answers: 2 })
  // what is no message is for whoever looks for a mistake
  expect(readFileSync(place.path('mcp-files.log'), 'utf8').split('\n').toSorted()).toEqual(['', 'It writes here what it does.', 'Welcome to the made-up server.'])
})

test('an older server: it is told from the newer one, and each session is a process of its own', async () => {
  for (const kind of ['older', 'silent', 'fragile']) {
    const { told, call, ask, greet, send } = await begin({ files: program(kind) })
    expect(told).toEqual([expect.stringContaining('"files" answers')])
    // with this no, a client begins as the older version wants it
    expect((await ask('files', 'server/discover', META)).answer.error.code).toBe(-32601)
    const [one, other] = [await greet('files'), await greet('files')]
    expect((await send('files', { session: one, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).status).toBe(202)
    const [first, second] = [await call('files', 'count', {}, one), await call('files', 'count', {}, other)]
    expect([first.answers, second.answers]).toEqual([1, 1])
    expect(first.pid).not.toBe(second.pid)
    // a session that is over is over, and the other one goes on
    expect((await send('files', { method: 'DELETE', session: one })).status).toBe(204)
    expect((await ask('files', 'tools/call', { name: 'count' }, one)).status).toBe(404)
    expect((await call('files', 'count', {}, other)).answers).toBe(2)
    expect(await isGone(first.pid)).toBe(true)
  }
}, 20_000)

test('a question of an older server comes with the answer to its call, or in the stream beside it', async () => {
  const { send, greet, call } = await begin({ desk: program('older') })
  const session = await greet('desk')
  const asked = (id: number, name: string) => send('desk', { session, body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } }) })
  const response = await asked(1, 'ask')
  expect(response.headers.get('content-type')).toBe('text/event-stream')
  const reader = response.body!.getReader()
  const next = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value).slice('data: '.length))
  expect(await next()).toEqual({ jsonrpc: '2.0', id: 'q-1', method: 'elicitation/create', params: { message: 'Which floor?' } })
  await send('desk', { session, body: JSON.stringify({ jsonrpc: '2.0', id: 'q-1', result: { action: 'accept', content: { floor: 2 } } }) })
  expect(await next()).toMatchObject({ id: 1, result: { structuredContent: { said: { action: 'accept' } } } })

  // while two calls run, nobody can say to which one it belongs
  const beside = new AbortController()
  const never = send('desk', { session, signal: beside.signal, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'never' } }) }).catch(() => 'given up')
  const refused: unknown = await (await asked(3, 'ask')).json()
  expect(refused).toMatchObject({ id: 3, result: { structuredContent: {} } })
  const ear = await send('desk', { method: 'GET', session })
  const question = asked(4, 'ask')
  expect(new TextDecoder().decode((await ear.body!.getReader().read()).value)).toContain('Which floor?')
  await send('desk', { session, body: JSON.stringify({ jsonrpc: '2.0', id: 'q-1', result: { action: 'cancel' } }) })
  expect(((await (await question).json()) as Record<string, any>).result.structuredContent).toEqual({ said: { action: 'cancel' } })

  // whoever goes away in the middle of a call has called it off
  beside.abort()
  expect(await never).toBe('given up')
  for (let left = 100; left > 0 && (await call('desk', 'count', {}, session)).calledOff.length === 0; left--) await Bun.sleep(10)
  expect((await call('desk', 'count', {}, session)).calledOff).toHaveLength(1)
})

test('whoever goes away before they are greeted leaves no process behind', async () => {
  const starts = join(cwd, 'greeted')
  const { ask, greet } = await begin({ desk: program('slow', { starts }) })
  const gone = new AbortController()
  const greeting = ask('desk', 'initialize', {}, undefined, gone.signal).catch(() => 'given up')
  await Bun.sleep(50)
  gone.abort()
  expect(await greeting).toBe('given up')
  const [first] = readFileSync(starts, 'utf8').trim().split('\n')
  expect(await isGone(Number(first))).toBe(true)
  expect(await greet('desk')).toBeString()
})

test('a program gets the variables that every program needs, those that its connection names, and no other key', async () => {
  const { call } = await begin({ files: program('newer', { env: ['MY_KEY'] }), other: program('newer') })
  const names = await call('files', 'env')
  expect(names).toContain('PATH')
  expect(names).toContain('MY_KEY')
  expect(names).not.toContain('ANTHROPIC_API_KEY')
  expect(await call('other', 'env')).not.toContain('MY_KEY')
})

test('only who has the key gets in, and only to a program of the file', async () => {
  const { servers, send } = await begin({ files: program('newer') })
  for (const authorization of ['', 'Bearer', `Bearer ${servers.key}x`, servers.key]) expect((await send('files', { headers: { authorization }, body: '{}' })).status).toBe(401)
  expect((await send('others', { body: '{}' })).status).toBe(404)
  for (const body of ['no message', '[]', '{}', '{"method":"x"}']) expect((await send('files', { body })).status).toBe(400)
  expect((await send('files', { method: 'GET' })).status).toBe(405)
  expect((await send('files', { method: 'DELETE' })).status).toBe(405)
  expect((await send('files', { session: 'made-up', body: '{}' })).status).toBe(404)
})

test('one that ends in the middle of a call: the connection breaks, the person reads why, and the next call starts it again', async () => {
  const starts = join(cwd, 'starts')
  const { told, call, greet, ask } = await begin({ files: program('newer', { starts }), desk: program('older') })
  expect(await call('files', 'end').catch(() => 'broken off')).toBe('broken off')
  expect(told.filter((line) => line.startsWith('The program'))).toEqual([expect.stringMatching(/^The program of "files" has ended by itself with 7: The disk is full\. Everything that it wrote is in \S+mcp-files\.log\. It is started again when a run needs it\.$/)])
  expect((await call('files', 'count')).answers).toBe(1)
  expect(readFileSync(starts, 'utf8').trim().split('\n')).toHaveLength(2)
  // with an older one the session is over, so nothing of the next call was done
  const session = await greet('desk')
  expect(await call('desk', 'end', {}, session).catch(() => 'broken off')).toBe('broken off')
  expect((await ask('desk', 'tools/call', { name: 'count' }, session)).status).toBe(404)
  expect((await call('desk', 'count', {}, await greet('desk'))).answers).toBe(1)
})

test('one that does not start: the person reads why, once, and it is tried again later', async () => {
  const { told, ask } = await begin({ files: program('broken'), other: { kind: 'mcp', program: { command: ['no-such-program-here'] } } })
  expect(told.toSorted()).toEqual([
    expect.stringMatching(/^The program of "files" has ended by itself with 3: There is no such folder: \/nowhere\. Everything that it wrote is in \S+\. It is started again when a run needs it\.$/),
    'The program of "other" cannot be started: there is no program "no-such-program-here". It is started again when a run needs it.',
  ])
  expect((await ask('files', 'tools/list', META)).status).toBe(503)
  expect(told).toHaveLength(2)
  await Bun.sleep(LIMITS.againMs)
  expect((await ask('files', 'tools/list', META)).status).toBe(503)
  expect(told).toHaveLength(3)
})

test('one that is no MCP server, and one that takes long, are named to the person', async () => {
  const { told } = await begin({ files: { kind: 'mcp', program: { command: [process.execPath, '-e', 'process.stdin.resume()'] } } }, { silentMs: 100, readyMs: 700, tellMs: 200 })
  expect(told).toEqual(['Waiting for the program of "files" ...', expect.stringMatching(/^The program of "files" runs and gives no answer\. Is it an MCP server that speaks over its standard input and output\? Everything/)])
})

test('another file: a program in other words starts anew, one that is gone ends, and the others go on', async () => {
  const { servers, call, send } = await begin({ files: program('newer'), desk: program('newer'), old: program('newer') })
  const [files, desk, old] = await Promise.all(['files', 'desk', 'old'].map((name) => call(name, 'count')))
  expect(servers.areOther(fileWith({ files: program('newer'), desk: program('newer'), old: program('newer') }))).toBe(false)
  const next = fileWith({ files: program('newer'), desk: program('newer', { env: ['MY_KEY'] }) })
  expect(servers.areOther(next)).toBe(true)
  await servers.use(next)
  expect(await call('files', 'count')).toEqual({ ...files, answers: 2 })
  expect((await call('desk', 'count')).pid).not.toBe(desk.pid)
  expect((await send('old', { body: '{}' })).status).toBe(404)
  for (const { pid } of [desk, old]) expect(await isGone(pid)).toBe(true)
  await servers.close()
  expect(await isGone(files.pid)).toBe(true)
})

test('a session that nobody uses any more ends by itself', async () => {
  const { greet, call, ask } = await begin({ desk: program('older') }, { idleMs: 200 })
  const session = await greet('desk')
  const { pid } = await call('desk', 'count', {}, session)
  // a call that runs is a use, however long it takes
  expect(await call('desk', 'later', { ms: 500, value: 1 }, session)).toEqual({ value: 1 })
  await Bun.sleep(600)
  expect((await ask('desk', 'tools/call', { name: 'count' }, session)).status).toBe(404)
  expect(await isGone(pid)).toBe(true)
})

test('a variable that is not there is a mistake at its place in the file, and nothing is open without a program', async () => {
  const servers = new LocalServers(place, around, () => {})
  open.push(servers)
  const file = fileWith({ files: program('newer', { env: ['MY_KEY', 'NOT_THERE'] }) })
  expect(servers.wrongIn(file)).toEqual([expect.objectContaining({ place: 'connections.files.program.env', line: 1, message: 'The variable NOT_THERE is empty or not set.' })])
  await servers.open(fileWith({ ledger: { kind: 'http', settings: { url: 'http://127.0.0.1:1' } } }))
  expect(() => servers.addressOf('files')).toThrow()
  expect(existsSync(place.path('mcp-ledger.log'))).toBe(false)
})
