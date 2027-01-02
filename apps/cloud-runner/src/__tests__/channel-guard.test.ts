/**
 * RUN-10 step 4: the channel guard. Each refusal code, the once-only and bounded refusal log, a
 * missing principal, overrides, handlers registered around the guard, pushes, platform callers
 * (RUN-01's interim guard, absorbed here) and the cost per call.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CodedError } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { createChannelGuard, guardRpcServer, MAX_REFUSALS_LOGGED, type ChannelTable } from '../channel-guard.ts'
import { setLogWriters } from '../log.ts'
import { TEST_CHANNEL_ENTRIES } from '../test-handlers.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

const person = (role: Principal['role'] = 'editor', sub: string = crypto.randomUUID()): Principal => ({ sub, orgId: 'o', workspaceId: 'w', role, name: 'P', kind: 'person', tokenId: 't' })
const service = (name: string, actSub = 'user-1'): Principal => ({ sub: `platform:${name}`, orgId: 'o', workspaceId: 'w', role: 'platform', name, kind: 'platform', tokenId: 't', actingFor: { sub: actSub } })
const ctx = (principal?: Principal, clientId = 'c1'): RequestContext => ({ clientId, workspaceId: null, webContentsId: null, ...(principal ? { principal } : {}) })

/** A fake RpcServer: records handlers, can call them as WsRpcServer does. */
function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer & { getHandler(c: string): HandlerFn | undefined; call(c: string, x: RequestContext, ...a: unknown[]): Promise<unknown> } = {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`Handler already registered for channel: ${channel}`)
      handlers.set(channel, fn)
    },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
    getHandler: c => handlers.get(c),
    async call(channel, x, ...args) {
      const fn = handlers.get(channel)
      if (!fn) throw new CodedError('CHANNEL_NOT_FOUND', `No handler for: ${channel}`)
      return await fn(x, ...args)
    },
  }
  return server
}

async function codeOf(p: Promise<unknown> | (() => unknown)): Promise<string | null> {
  try {
    await (typeof p === 'function' ? p() : p)
    return null
  } catch (error) {
    return (error as { code?: string }).code ?? 'not-coded'
  }
}

const TABLE: ChannelTable = { ...CLOUD_CHANNELS, ...TEST_CHANNEL_ENTRIES }

describe('channel guard: each refusal', () => {
  const raw = fakeServer()
  const guard = createChannelGuard(TABLE)
  const server = guard.wrap(raw)
  for (const channel of ['sessions:sendMessage', 'sessions:get', 'LLM_Connection:save', 'skills:openFinder', 'audit:export', 'theme:getColorTheme', 'session:event', 'test:echo', 'test:whoami'] as const) {
    server.handle(channel, (_c, ...args) => ({ ok: channel, args }))
  }

  it('calls the handler for an allowed role, with its arguments', async () => {
    expect(await raw.call('sessions:sendMessage', ctx(person('editor')), 's1', 'hi')).toEqual({ ok: 'sessions:sendMessage', args: ['s1', 'hi'] })
    expect(await raw.call('sessions:get', ctx(person('viewer')))).toEqual({ ok: 'sessions:get', args: [] })
    expect(await raw.call('LLM_Connection:save', ctx(person('owner')), {})).toMatchObject({ ok: 'LLM_Connection:save' })
  })

  it('answers FORBIDDEN_ROLE below minRole: a viewer sending a message, an editor saving a connection', async () => {
    expect(await codeOf(raw.call('sessions:sendMessage', ctx(person('viewer')), 's1', 'hi'))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(raw.call('LLM_Connection:save', ctx(person('editor')), {}))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(raw.call('LLM_Connection:save', ctx(person('viewer')), {}))).toBe('FORBIDDEN_ROLE')
  })

  it('answers FORBIDDEN_ROLE to somebody without a right that the call needs, also by its arguments (CTL-3)', async () => {
    const server = createChannelGuard(TABLE)
    const raw = fakeServer()
    const guarded = server.wrap(raw)
    for (const channel of ['sessions:sendMessage', 'sessions:get', 'threads:prAction']) guarded.handle(channel, () => 'done')
    const mia = (...rights: string[]) => ctx({ ...person('editor'), rights })
    expect(await raw.call('sessions:sendMessage', mia('cowork.threads.start'), 's1', 'hi')).toBe('done')
    expect(await codeOf(raw.call('sessions:sendMessage', mia('cowork.approve'), 's1', 'hi'))).toBe('FORBIDDEN_ROLE')
    expect(await raw.call('sessions:get', mia())).toBe('done')
    expect(await raw.call('threads:prAction', mia('cowork.threads.start'), 'w', 'p', 't', 'fix_checks')).toBe('done')
    expect(await codeOf(raw.call('threads:prAction', mia('cowork.threads.start'), 'w', 'p', 't', 'merge_it'))).toBe('FORBIDDEN_ROLE')
    expect(await raw.call('threads:prAction', mia('cowork.threads.start', 'cowork.merge'), 'w', 'p', 't', 'merge_it')).toBe('done')
    // a token without the rights: the place alone decides, as before
    expect(await raw.call('threads:prAction', ctx(person('editor')), 'w', 'p', 't', 'merge_it')).toBe('done')
  })

  it('answers FORBIDDEN_ROLE for a role it does not know', async () => {
    expect(await codeOf(raw.call('sessions:get', ctx({ ...person(), role: 'admin' as never })))).toBe('FORBIDDEN_ROLE')
  })

  it('answers NOT_OFFERED_IN_CLOUD for a handled channel that is not offered (none, planned, web, a push)', async () => {
    for (const channel of ['skills:openFinder', 'audit:export', 'theme:getColorTheme', 'session:event']) {
      expect({ channel, code: await codeOf(raw.call(channel, ctx(person('owner')))) }).toEqual({ channel, code: 'NOT_OFFERED_IN_CLOUD' })
    }
  })

  it('answers AUTH_FAILED without a principal', async () => {
    expect(await codeOf(raw.call('sessions:get', ctx()))).toBe('AUTH_FAILED')
    expect(await codeOf(raw.call('skills:openFinder', ctx()))).toBe('AUTH_FAILED')
  })

  it('leaves a channel with no handler to the server (CHANNEL_NOT_FOUND)', async () => {
    expect(await codeOf(raw.call('window:openWorkspace', ctx(person('owner'))))).toBe('CHANNEL_NOT_FOUND')
    expect(() => guard.authorizeRequest(ctx(person('owner')), 'window:openWorkspace')).not.toThrow()
  })

  it('refuses a person on a callers: platform channel, and a platform caller outside its service', async () => {
    expect(await codeOf(raw.call('test:echo', ctx(person('owner'))))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(await codeOf(raw.call('sessions:sendMessage', ctx(service('test')), 's', 'x'))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(await codeOf(raw.call('test:whoami', ctx(service('test'))))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(await raw.call('test:echo', ctx(service('test')), 1)).toEqual({ ok: 'test:echo', args: [1] })
  })

  it('throws coded errors whose message names the channel, never the arguments', async () => {
    try {
      await raw.call('sessions:sendMessage', ctx(person('viewer')), 'secret-session', 'secret words')
    } catch (error) {
      expect(error).toBeInstanceOf(CodedError)
      expect((error as Error).message).toContain('sessions:sendMessage')
      expect((error as Error).message).toContain('editor')
      expect((error as Error).message).not.toContain('secret')
    }
    expect(lines.join('\n')).not.toContain('secret')
  })
})

describe('channel guard: somebody with whom one chat was shared (SHW-4)', () => {
  const CHAT = '261231-quiet-lake'
  const guest = (name = 'shared-chats'): Principal => ({ ...service(name), actingFor: { sub: 'user-1', chat: CHAT } })
  const raw = fakeServer()
  // every service may do everything here, so that only the one chat holds
  const all = Object.keys(TABLE)
  const guard = createChannelGuard(TABLE, { services: { 'shared-chats': { channels: all, pushes: all } } })
  const server = guard.wrap(raw)
  for (const channel of all) server.handle(channel, () => 'done')

  it('opens two calls of the whole table, for that chat', async () => {
    const open: string[] = []
    for (const channel of all) {
      for (const args of [[], [CHAT], [{ chatId: CHAT }], ['w', CHAT]]) {
        const code = await codeOf(raw.call(channel, ctx(guest()), ...args))
        if (code === null) open.push(channel)
        else expect(code).toBe(['sharedChats:say', 'sharedChats:answer'].includes(channel) ? 'FORBIDDEN_ROLE' : 'NOT_OFFERED_IN_CLOUD')
      }
    }
    expect(open.sort()).toEqual(['sharedChats:answer', 'sharedChats:say'])
  })

  it('refuses another chat, and gives such a caller no push', async () => {
    expect(await codeOf(raw.call('sharedChats:say', ctx(guest()), { chatId: '261231-other-lake' }))).toBe('FORBIDDEN_ROLE')
    expect(all.filter(channel => guard.canReceivePush(guest(), channel))).toEqual([])
  })

  it('refuses what is on their list to a caller whose token names no chat', async () => {
    expect(await codeOf(raw.call('sharedChats:say', ctx(service('shared-chats')), { chatId: CHAT }))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(raw.call('sharedChats:look', ctx(service('shared-chats')), { chatId: CHAT }))).toBeNull()
  })
})

describe('channel guard: refusal log', () => {
  it('logs a refusal once per client and channel, with channel, code and principal.sub', async () => {
    const raw = fakeServer()
    const server = guardRpcServer(raw, TABLE)
    server.handle('LLM_Connection:save', () => true)
    const editor = person('editor', 'user-7')
    for (let i = 0; i < 5; i++) await codeOf(raw.call('LLM_Connection:save', ctx(editor, 'tab-1'), { key: 'value-not-logged' }))
    await codeOf(raw.call('LLM_Connection:save', ctx(editor, 'tab-2'), {}))
    const refused = lines.filter(l => l.includes(' rpc.refused '))
    expect(refused).toHaveLength(2)
    expect(JSON.parse(refused[0]!.split(' rpc.refused ')[1]!)).toEqual({ channel: 'LLM_Connection:save', code: 'FORBIDDEN_ROLE', sub: 'user-7' })
    expect(lines.join('\n')).not.toContain('value-not-logged')
  })

  it('keeps at most 10,000 client and channel pairs: 20,000 refusals on distinct names leave 10,000', () => {
    const guard = createChannelGuard(TABLE)
    guard.wrap(fakeServer())
    const svc = service('test')
    for (let i = 0; i < 20_000; i++) {
      try { guard.authorizeRequest(ctx(svc, 'one-client'), `made-up:channel-${i}`) } catch { /* refused */ }
    }
    expect(MAX_REFUSALS_LOGGED).toBe(10_000)
    expect(guard.refusalLogSize()).toBe(10_000)
    // The oldest were dropped, so the first name is logged again when it comes back.
    const before = lines.filter(l => l.includes(' rpc.refused ')).length
    try { guard.authorizeRequest(ctx(svc, 'one-client'), 'made-up:channel-0') } catch { /* refused */ }
    expect(lines.filter(l => l.includes(' rpc.refused ')).length).toBe(before + 1)
    expect(guard.refusalLogSize()).toBe(10_000)
  })

  it('cuts a long made-up channel name in the log line', () => {
    const guard = createChannelGuard(TABLE)
    guard.wrap(fakeServer())
    try { guard.authorizeRequest(ctx(service('test')), `x:${'a'.repeat(5_000)}`) } catch { /* refused */ }
    const line = lines.find(l => l.includes(' rpc.refused '))!
    expect(line.length).toBeLessThan(400)
  })
})

describe('channel guard: overrides', () => {
  it('registers an override instead of core\'s handler, giving it core\'s handler', async () => {
    const raw = fakeServer()
    const server = guardRpcServer(raw, TABLE, { overrides: { 'sessions:get': core => async (c, ...a) => ({ wrapped: await core(c, ...a) }) } })
    server.handle('sessions:get', () => 'core')
    expect(await raw.call('sessions:get', ctx(person('viewer')))).toEqual({ wrapped: 'core' })
    // the guard still runs first
    expect(await codeOf(raw.call('sessions:get', ctx()))).toBe('AUTH_FAILED')
  })

  it('names an override whose channel was never registered', () => {
    const guard = createChannelGuard(TABLE)
    const server = guard.wrap(fakeServer(), { 'sessions:get': core => core, 'not:registered': core => core })
    server.handle('sessions:get', () => 1)
    expect(guard.unusedOverrides()).toEqual(['not:registered'])
  })

  it('does not take an override from Object.prototype', async () => {
    const raw = fakeServer()
    const guard = createChannelGuard({ ...TABLE, constructor: { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'x' } as CloudChannelEntry })
    guard.wrap(raw, {}).handle('constructor', () => 'plain')
    expect(await raw.call('constructor', ctx(person('viewer')))).toBe('plain')
  })
})

describe('channel guard: before the handler lookup (authorizeRequest)', () => {
  it('refuses a handler registered on the server around the guard', async () => {
    const raw = fakeServer()
    const guard = createChannelGuard(TABLE)
    const server = guard.wrap(raw)
    server.handle('sessions:get', () => 1)
    raw.handle('sessions:delete', () => 'unchecked')
    expect(await codeOf(() => guard.authorizeRequest(ctx(person('owner')), 'sessions:delete'))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(await codeOf(() => guard.authorizeRequest(ctx(person('owner')), 'sessions:get'))).toBeNull()
  })

  it('logs each allowed platform call with service, channel and act.sub, never the arguments (RUN-01)', async () => {
    const raw = fakeServer()
    guardRpcServer(raw, TABLE).handle('test:echo', () => true)
    await raw.call('test:echo', ctx(service('test', 'user-42')), 'not-in-the-log')
    const line = lines.find(l => l.includes('runner.platform_request'))!
    expect(JSON.parse(line.split(' runner.platform_request ')[1]!)).toEqual({ service: 'test', channel: 'test:echo', actingFor: 'user-42', result: 'allowed' })
    expect(lines.join('\n')).not.toContain('not-in-the-log')
  })

  it('hears of an answer that somebody gives from outside, and of nothing else', async () => {
    const raw = fakeServer()
    let heard = 0
    const server = createChannelGuard(TABLE, { onAnswer: () => { heard++ } }).wrap(raw)
    for (const channel of ['allWork:answer', 'allWork:tell', 'threads:answerWait']) server.handle(channel, () => heard)
    expect(await raw.call('allWork:answer', ctx(service('all-work')))).toBe(1)
    expect(await raw.call('threads:answerWait', ctx(service('push')))).toBe(2)
    expect(await codeOf(() => raw.call('allWork:answer', ctx(person())))).toBe('NOT_OFFERED_IN_CLOUD')
    await raw.call('allWork:tell', ctx(service('all-work')))
    expect(heard).toBe(2)
  })

  it('refuses an unknown service, and names that look like object properties', async () => {
    const guard = createChannelGuard(TABLE)
    guard.wrap(fakeServer())
    for (const name of ['unknown', 'constructor', '__proto__', 'toString', 'hasOwnProperty', '']) {
      expect(await codeOf(() => guard.authorizeRequest(ctx(service(name), name || 'empty'), 'test:echo'))).toBe('NOT_OFFERED_IN_CLOUD')
    }
    expect(lines.some(l => l.includes('"result":"refused"'))).toBe(true)
  })

  it('uses another services map when given one', async () => {
    const raw = fakeServer()
    const table: ChannelTable = { ...TABLE, 'sessions:sendMessage': { ...TABLE['sessions:sendMessage']! } }
    const guard = createChannelGuard(table, { services: { chat: { channels: ['sessions:sendMessage'], pushes: ['session:event'] } } })
    guard.wrap(raw).handle('sessions:sendMessage', () => 'sent')
    expect(await raw.call('sessions:sendMessage', ctx(service('chat')))).toBe('sent')
    expect(await codeOf(raw.call('sessions:sendMessage', ctx(service('test'))))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(guard.canReceivePush(service('chat'), 'session:event')).toBe(true)
    expect(guard.canReceivePush(service('chat'), 'test:tick')).toBe(false)
  })
})

describe('channel guard: pushes', () => {
  const guard = createChannelGuard({ ...TABLE, 'x:platformPush': { host: 'runner', status: 'planned', issue: 'SAG-01', callers: 'platform', kind: 'push', note: 'x' } })

  it('sends a platform caller only its service\'s pushes', () => {
    expect(guard.canReceivePush(service('test'), 'test:tick')).toBe(true)
    expect(guard.canReceivePush(service('test'), 'test:other')).toBe(false)
    expect(guard.canReceivePush(service('test'), 'session:event')).toBe(false)
    expect(guard.canReceivePush(service('unknown'), 'test:tick')).toBe(false)
    expect(guard.canReceivePush(service('__proto__'), 'test:tick')).toBe(false)
  })

  it('sends a person every push but a callers: platform one', () => {
    expect(guard.canReceivePush(person(), 'test:other')).toBe(true)
    expect(guard.canReceivePush(person(), 'test:tick')).toBe(true)
    expect(guard.canReceivePush(person(), 'session:event')).toBe(true)
    expect(guard.canReceivePush(person(), 'x:platformPush')).toBe(false)
    expect(guard.canReceivePush(undefined, 'test:other')).toBe(true)
  })
})

describe('channel guard: cost', () => {
  it('adds under 0.1 ms per call (10,000 calls)', async () => {
    const raw = fakeServer()
    const server = guardRpcServer(raw, TABLE)
    const plain: HandlerFn = () => 1
    server.handle('sessions:get', plain)
    const viewer = ctx(person('viewer'))
    const guardedFn = raw.getHandler('sessions:get')!
    for (let i = 0; i < 1_000; i++) guardedFn(viewer) // warm up
    const n = 10_000
    let t = performance.now()
    for (let i = 0; i < n; i++) plain(viewer)
    const base = performance.now() - t
    t = performance.now()
    for (let i = 0; i < n; i++) guardedFn(viewer)
    const guarded = performance.now() - t
    const perCallMs = (guarded - base) / n
    expect(perCallMs).toBeLessThan(0.1)
    console.log(`guard: ${(perCallMs * 1000).toFixed(2)} µs per call over ${n} calls`)
  })
})

describe('threads on machines of their own (MCH-2)', () => {
  const raw = fakeServer()
  const pushed: unknown[][] = []
  const routed: string[] = []
  const guard = createChannelGuard(TABLE, {
    route: (channel, here) => (c, ...args) => {
      if (args[0] !== 'elsewhere') return here(c, ...args) as unknown
      routed.push(channel)
      return 'from there'
    },
    onPush: (...args) => { pushed.push(args) },
  })
  const server = guard.wrap(raw, { 'sessions:get': fn => (c, ...args) => ['overridden', fn(c, ...args)] })
  server.handle('sessions:get', () => 'here')
  server.handle('sessions:cancel', () => 'here')

  it('a call goes elsewhere only after its rights were checked here', async () => {
    expect(await codeOf(raw.call('sessions:cancel', ctx(person('viewer')), 'elsewhere'))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(raw.call('sessions:cancel', ctx(), 'elsewhere'))).toBe('AUTH_FAILED')
    expect(routed).toEqual([])
    expect(await raw.call('sessions:cancel', ctx(person('editor')), 'elsewhere')).toBe('from there')
    expect(await raw.call('sessions:get', ctx(person('viewer')))).toEqual(['overridden', 'here'])
  })

  it('a call that comes over the line has the same checks and the same handler', async () => {
    expect(await guard.call(ctx(person('viewer')), 'sessions:get', [])).toEqual(['overridden', 'here'])
    expect(await codeOf(guard.call(ctx(person('viewer')), 'sessions:cancel', ['x']))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(guard.call(ctx(), 'sessions:cancel', ['x']))).toBe('AUTH_FAILED')
    expect(await codeOf(guard.call(ctx(person('owner')), 'not:here', []))).toBe('CHANNEL_NOT_FOUND')
    expect(guard.handlerOf('sessions:cancel')!(ctx(), 'elsewhere')).toBe('here')
    expect(guard.handlerOf('not:here')).toBeUndefined()
  })

  it('what is sent to the pages is heard beside them', () => {
    server.push('session:event', { to: 'client', clientId: 'c1' }, { a: 1 })
    expect(pushed).toEqual([['session:event', { to: 'client', clientId: 'c1' }, [{ a: 1 }]]])
  })
})
