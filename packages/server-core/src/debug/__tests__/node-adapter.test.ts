/**
 * The Node adapter's DAP ↔ V8 Inspector mapping, against a fake inspector and a fake process.
 */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ChildProcess } from 'node:child_process'
import type { CdpLike } from '../cdp-connection'
import type { DapEvent, DapMessage, DapResponse } from '../dap-protocol'
import { NodeDebugAdapter, scriptUrlToPath, urlRegexForPath } from '../node-adapter'

// A script as Node names it on this OS, read by this OS's rules
const HOST: NodeJS.Platform = process.platform === 'win32' ? 'win32' : 'linux'
const APP = HOST === 'win32'
  ? { url: 'file:///C:/work/app.js', path: 'C:\\work\\app.js' }
  : { url: 'file:///work/app.js', path: '/work/app.js' }


class FakeCdp implements CdpLike {
  calls: Array<{ method: string; params: Record<string, unknown> }> = []
  handlers: Record<string, (params: Record<string, unknown>) => unknown> = {}
  private eventListener: ((method: string, params: unknown) => void) | null = null
  private closeListener: (() => void) | null = null
  closed = false
  async send<T>(method: string, params: object = {}): Promise<T> {
    this.calls.push({ method, params: params as Record<string, unknown> })
    const handler = this.handlers[method]
    return (handler ? handler(params as Record<string, unknown>) : {}) as T
  }
  onEvent(listener: (method: string, params: unknown) => void) { this.eventListener = listener }
  onClose(listener: () => void) { this.closeListener = listener }
  close() { this.closed = true }
  /** The program took the inspector with it: what was asked gets no answer */
  drop(): never { this.closeListener?.(); throw new Error('The inspector connection closed') }
  emit(method: string, params: Record<string, unknown>) { this.eventListener?.(method, params) }
  methods() { return this.calls.map(c => c.method) }
}

class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  pid = 1234
  exitCode: number | null = null
  signalCode: string | null = null
  killed = false
  kill() { this.killed = true; this.exit(null) }
  exit(code: number | null) {
    this.exitCode = code
    this.stdout.end()
    this.stderr.end()
    this.emit('exit', code)
    this.emit('close', code)
  }
}

function setup(platform: NodeJS.Platform = 'linux') {
  const cdp = new FakeCdp()
  const child = new FakeChild()
  let spawned: { command: string; args: string[]; env: NodeJS.ProcessEnv } | null = null
  const adapter = new NodeDebugAdapter({
    spawn: (command, args, options) => {
      spawned = { command, args, env: options.env }
      setTimeout(() => child.stderr.write('Debugger listening on ws://127.0.0.1:9229/abc\nFor help, see: https://nodejs.org/en/docs/inspector\n'), 1)
      return child as unknown as ChildProcess
    },
    connect: async (url) => {
      expect(url).toBe('ws://127.0.0.1:9229/abc')
      return cdp
    },
    platform,
  })
  const messages: DapMessage[] = []
  adapter.onMessage(m => messages.push(m))
  let seq = 1
  const request = async (command: string, args?: unknown): Promise<DapResponse> => {
    const s = seq++
    adapter.send({ seq: s, type: 'request', command, arguments: args })
    for (let i = 0; i < 200; i++) {
      const response = messages.find((m): m is DapResponse => m.type === 'response' && m.request_seq === s)
      if (response) return response
      await new Promise(r => setTimeout(r, 2))
    }
    throw new Error(`no response to ${command}`)
  }
  const events = (name: string) => messages.filter((m): m is DapEvent => m.type === 'event' && m.event === name)
  return { cdp, child, adapter, request, events, spawned: () => spawned! }
}

const frame = (id: string, name: string, line: number, scriptId = '7') => ({
  callFrameId: id,
  functionName: name,
  url: '',
  location: { scriptId, lineNumber: line - 1, columnNumber: 2 },
  scopeChain: [
    { type: 'local', object: { type: 'object', objectId: `local-${id}` } },
    { type: 'global', object: { type: 'object', objectId: 'global' } },
  ],
})

async function launched(stopOnEntry = false, platform?: NodeJS.Platform) {
  const t = setup(platform)
  expect((await t.request('initialize', { adapterID: 'node' })).body).toMatchObject({ supportsConfigurationDoneRequest: true })
  const launch = await t.request('launch', { program: '/work/app.js', args: ['--flag'], cwd: '/work', env: { FOO: 'bar' }, runtimeExecutable: '/usr/bin/node', runtimeArgs: ['--x'], stopOnEntry })
  expect(launch.success).toBe(true)
  return t
}

describe('NodeDebugAdapter', () => {
  it('launches node with the inspector, connects and signals initialized', async () => {
    const t = await launched()
    expect(t.spawned().command).toBe('/usr/bin/node')
    expect(t.spawned().args).toEqual(['--x', '--inspect-brk=127.0.0.1:0', '/work/app.js', '--flag'])
    expect(t.spawned().env.FOO).toBe('bar')
    expect(t.cdp.methods()).toEqual(expect.arrayContaining(['Runtime.enable', 'Debugger.enable', 'Debugger.setBlackboxPatterns']))
    expect(t.events('initialized')).toHaveLength(1)
    // Inspector banners are not program output.
    expect(t.events('output').map(e => (e.body as { output: string }).output).join('')).not.toContain('Debugger listening')
    await t.request('configurationDone')
    expect(t.cdp.methods()).toContain('Runtime.runIfWaitingForDebugger')
  })

  it('fails launch when node cannot start', async () => {
    const child = new FakeChild()
    const adapter = new NodeDebugAdapter({
      spawn: () => {
        setTimeout(() => child.emit('error', new Error('spawn node ENOENT')), 1)
        return child as unknown as ChildProcess
      },
      connect: async () => { throw new Error('unreachable') },
    })
    const messages: DapMessage[] = []
    adapter.onMessage(m => messages.push(m))
    adapter.send({ seq: 1, type: 'request', command: 'launch', arguments: { program: '/x.js' } })
    await new Promise(r => setTimeout(r, 20))
    const response = messages.find(m => m.type === 'response') as DapResponse
    expect(response.success).toBe(false)
    expect(response.message).toContain('Could not start Node.js')
  })

  // RUN-13: the cloud runner starts the program through its launcher, so the spawn may take a moment
  describe('a spawn that takes a moment', () => {
    const banner = (child: FakeChild) => setTimeout(() => child.stderr.write('Debugger listening on ws://127.0.0.1:9229/abc\n'), 1)
    const collect = (adapter: NodeDebugAdapter) => {
      const messages: DapMessage[] = []
      adapter.onMessage(m => messages.push(m))
      return messages
    }

    it('launches once the program has started', async () => {
      const child = new FakeChild()
      const cdp = new FakeCdp()
      const adapter = new NodeDebugAdapter({
        spawn: async () => {
          await new Promise(r => setTimeout(r, 20))
          banner(child)
          return child as unknown as ChildProcess
        },
        connect: async () => cdp,
      })
      const messages = collect(adapter)
      adapter.send({ seq: 1, type: 'request', command: 'launch', arguments: { program: '/x.js' } })
      for (let i = 0; i < 200 && !messages.some(m => m.type === 'response'); i++) await new Promise(r => setTimeout(r, 2))
      expect((messages.find(m => m.type === 'response') as DapResponse).success).toBe(true)
      expect(cdp.methods()).toContain('Debugger.enable')
    })

    it('closed while the program was being started: the program is stopped and never connected to', async () => {
      const child = new FakeChild()
      let connected = false
      let started!: () => void
      const gate = new Promise<void>(resolve => { started = resolve })
      const adapter = new NodeDebugAdapter({
        spawn: async () => {
          await gate
          return child as unknown as ChildProcess
        },
        connect: async () => { connected = true; return new FakeCdp() },
      })
      const messages = collect(adapter)
      adapter.send({ seq: 1, type: 'request', command: 'launch', arguments: { program: '/x.js' } })
      await new Promise(r => setTimeout(r, 5))
      adapter.close()
      started()
      await new Promise(r => setTimeout(r, 20))
      expect(child.killed).toBe(true)
      expect(connected).toBe(false)
      // A closed adapter answers nothing more
      expect(messages).toEqual([])
    })

    it('a spawn that fails fails the launch with its reason', async () => {
      const adapter = new NodeDebugAdapter({
        spawn: async () => { throw new Error('No more processes may start.') },
        connect: async () => { throw new Error('unreachable') },
      })
      const messages = collect(adapter)
      adapter.send({ seq: 1, type: 'request', command: 'launch', arguments: { program: '/x.js' } })
      for (let i = 0; i < 200 && !messages.some(m => m.type === 'response'); i++) await new Promise(r => setTimeout(r, 2))
      const response = messages.find(m => m.type === 'response') as DapResponse
      expect(response.success).toBe(false)
      expect(response.message).toBe('No more processes may start.')
    })
  })

  it('resumes past the start pause unless stopOnEntry', async () => {
    const t = await launched()
    t.cdp.emit('Debugger.paused', { reason: 'Break on start', hitBreakpoints: [], callFrames: [frame('f0', '', 1)] })
    expect(t.cdp.methods().filter(m => m === 'Debugger.resume')).toHaveLength(1)
    expect(t.events('stopped')).toHaveLength(0)

    const s = await launched(true)
    s.cdp.emit('Debugger.paused', { reason: 'Break on start', hitBreakpoints: [], callFrames: [frame('f0', '', 1)] })
    expect(s.events('stopped')[0]!.body).toMatchObject({ reason: 'entry', threadId: 1 })
  })

  it('sets breakpoints by URL and replaces a file\'s previous ones', async () => {
    const t = await launched()
    let n = 0
    t.cdp.handlers['Debugger.setBreakpointByUrl'] = (p) => ({ breakpointId: `bp${++n}`, locations: p.lineNumber === 4 ? [{ scriptId: '7', lineNumber: 5 }] : [] })
    const first = await t.request('setBreakpoints', { source: { path: '/work/app.js' }, breakpoints: [{ line: 5 }, { line: 9, condition: 'x > 1' }, { line: 9 }] })
    expect((first.body as { breakpoints: unknown[] }).breakpoints).toEqual([
      { verified: true, line: 6 },
      { verified: true, line: 9 },
      { verified: true, line: 9 },
    ])
    const set = t.cdp.calls.filter(c => c.method === 'Debugger.setBreakpointByUrl')
    expect(set).toHaveLength(2)
    expect(set[1]!.params).toMatchObject({ lineNumber: 8, condition: 'x > 1' })
    expect(new RegExp(set[0]!.params.urlRegex as string).test('file:///work/app.js')).toBe(true)

    await t.request('setBreakpoints', { source: { path: '/work/app.js' }, breakpoints: [] })
    expect(t.cdp.calls.filter(c => c.method === 'Debugger.removeBreakpoint').map(c => c.params.breakpointId)).toEqual(['bp1', 'bp2'])
  })

  it('reports a breakpoint stop with the stack, scopes and expandable variables', async () => {
    const t = await launched(false, HOST)
    t.cdp.emit('Debugger.scriptParsed', { scriptId: '7', url: APP.url })
    t.cdp.emit('Debugger.scriptParsed', { scriptId: '1', url: 'node:internal/modules/cjs/loader' })
    t.cdp.emit('Debugger.paused', { reason: 'other', hitBreakpoints: ['bp1'], callFrames: [frame('f0', 'add', 3), frame('f1', '', 9), frame('f2', 'Module._compile', 100, '1')] })
    expect(t.events('stopped')[0]!.body).toMatchObject({ reason: 'breakpoint', threadId: 1, allThreadsStopped: true })

    const threads = await t.request('threads')
    expect(threads.body).toEqual({ threads: [{ id: 1, name: 'Main Thread' }] })
    const trace = (await t.request('stackTrace', { threadId: 1 })).body as { stackFrames: Array<Record<string, unknown>>; totalFrames: number }
    expect(trace.totalFrames).toBe(3)
    expect(trace.stackFrames[0]).toMatchObject({ id: 1, name: 'add', line: 3, column: 3, source: { name: 'app.js', path: APP.path } })
    expect(trace.stackFrames[1]).toMatchObject({ name: '(anonymous)' })
    expect(trace.stackFrames[2]).toMatchObject({ presentationHint: 'subtle', source: { name: 'node:internal/modules/cjs/loader' } })

    const scopes = ((await t.request('scopes', { frameId: 1 })).body as { scopes: Array<{ name: string; variablesReference: number; expensive: boolean }> }).scopes
    expect(scopes.map(s => [s.name, s.expensive])).toEqual([['Local', false], ['Global', true]])

    t.cdp.handlers['Runtime.getProperties'] = (p) => p.objectId === 'local-f0'
      ? {
        result: [
          { name: 'a', value: { type: 'number', value: 1, description: '1' } },
          { name: 's', value: { type: 'string', value: 'hi' } },
          { name: 'o', value: { type: 'object', className: 'Object', description: 'Object', objectId: 'obj-o', preview: { type: 'object', overflow: false, properties: [{ name: 'x', type: 'number', value: '1' }, { name: 'y', type: 'object', value: 'Object' }] } } },
          { name: 'n', value: { type: 'object', subtype: 'null', value: null } },
          { name: 'f', value: { type: 'function', className: 'Function', description: 'function helper() {}', objectId: 'fn' } },
          { name: '__proto__', value: { type: 'object', objectId: 'proto' } },
          { name: 'g', get: { type: 'function', objectId: 'getter' } },
        ],
        internalProperties: [{ name: '[[Prototype]]', value: { type: 'object', objectId: 'p2' } }],
      }
      : { result: [{ name: 'x', value: { type: 'number', value: 1, description: '1' } }] }
    const vars = ((await t.request('variables', { variablesReference: scopes[0]!.variablesReference })).body as { variables: Array<{ name: string; value: string; type: string; variablesReference: number }> }).variables
    expect(vars.map(v => [v.name, v.value])).toEqual([
      ['a', '1'], ['s', '"hi"'], ['o', '{x: 1, y: {…}}'], ['n', 'null'], ['f', 'ƒ helper()'], ['g', '(…)'],
    ])
    const o = vars.find(v => v.name === 'o')!
    expect(o.variablesReference).toBeGreaterThan(0)
    expect(vars.find(v => v.name === 'f')!.variablesReference).toBe(0)
    const children = ((await t.request('variables', { variablesReference: o.variablesReference })).body as { variables: Array<{ name: string }> }).variables
    expect(children.map(c => c.name)).toEqual(['x'])
    expect(t.cdp.calls.filter(c => c.method === 'Runtime.getProperties').pop()!.params.objectId).toBe('obj-o')
  })

  it('maps stepping and reports step and pause stops', async () => {
    const t = await launched()
    t.cdp.emit('Debugger.paused', { reason: 'other', hitBreakpoints: ['bp'], callFrames: [frame('f0', 'main', 1)] })
    for (const [command, method] of [['next', 'Debugger.stepOver'], ['stepIn', 'Debugger.stepInto'], ['stepOut', 'Debugger.stepOut'], ['continue', 'Debugger.resume'], ['pause', 'Debugger.pause']] as const) {
      expect((await t.request(command, { threadId: 1 })).success).toBe(true)
      expect(t.cdp.methods().pop()).toBe(method)
      // V8 says that the program goes on, and only after that is it asked to stop
      if (command === 'continue') t.cdp.emit('Debugger.resumed', {})
    }
    expect(t.events('continued')).toHaveLength(1)
    t.cdp.emit('Debugger.paused', { reason: 'other', hitBreakpoints: [], callFrames: [frame('f0', 'main', 2)] })
    expect(t.events('stopped').pop()!.body).toMatchObject({ reason: 'pause' })
    await t.request('next', { threadId: 1 })
    t.cdp.emit('Debugger.resumed', {})
    expect(t.events('continued')).toHaveLength(2)
    t.cdp.emit('Debugger.paused', { reason: 'other', hitBreakpoints: [], callFrames: [frame('f0', 'main', 3)] })
    expect(t.events('stopped').pop()!.body).toMatchObject({ reason: 'step' })
    t.cdp.emit('Debugger.paused', { reason: 'exception', hitBreakpoints: [], callFrames: [frame('f0', 'main', 3)] })
    expect(t.events('stopped').pop()!.body).toMatchObject({ reason: 'exception' })
  })

  it('asks the program to stop only when it goes on, when somebody has just told it to', async () => {
    const t = await launched()
    t.cdp.emit('Debugger.paused', { reason: 'other', hitBreakpoints: ['bp'], callFrames: [frame('f0', 'main', 1)] })
    await t.request('continue', { threadId: 1 })
    const stops = t.request('pause', { threadId: 1 })
    await new Promise(r => setTimeout(r, 20))
    expect(t.cdp.methods()).not.toContain('Debugger.pause')
    t.cdp.emit('Debugger.resumed', {})
    expect((await stops).success).toBe(true)
    expect(t.cdp.methods().pop()).toBe('Debugger.pause')
  })

  it('evaluates in the selected frame, or globally, and reports exceptions', async () => {
    const t = await launched()
    t.cdp.emit('Runtime.executionContextCreated', { context: { id: 1, auxData: { isDefault: true } } })
    t.cdp.handlers['Runtime.evaluate'] = () => ({ result: { type: 'number', value: 4, description: '4' } })
    const global = await t.request('evaluate', { expression: '2 + 2', context: 'repl' })
    expect(global.body).toEqual({ result: '4', type: 'number', variablesReference: 0 })
    expect(t.cdp.calls.pop()!.params).toMatchObject({ expression: '2 + 2', contextId: 1 })

    t.cdp.emit('Debugger.paused', { reason: 'other', hitBreakpoints: ['bp'], callFrames: [frame('f0', 'main', 1)] })
    t.cdp.handlers['Debugger.evaluateOnCallFrame'] = (p) => p.expression === 'boom'
      ? { result: { type: 'object' }, exceptionDetails: { text: 'Uncaught', exception: { type: 'object', description: 'ReferenceError: boom is not defined\n    at eval' } } }
      : { result: { type: 'object', className: 'Array', subtype: 'array', description: 'Array(2)', objectId: 'arr', preview: { type: 'object', subtype: 'array', overflow: false, properties: [{ name: '0', type: 'number', value: '1' }, { name: '1', type: 'string', value: 'b' }] } } }
    const local = await t.request('evaluate', { expression: 'list', frameId: 1, context: 'repl' })
    expect(local.body).toMatchObject({ result: 'Array(2) [1, "b"]', type: 'Array' })
    expect((local.body as { variablesReference: number }).variablesReference).toBeGreaterThan(0)
    expect(t.cdp.calls.pop()!.params).toMatchObject({ callFrameId: 'f0', expression: 'list' })
    const failed = await t.request('evaluate', { expression: 'boom', frameId: 1 })
    expect(failed.success).toBe(false)
    expect(failed.message).toBe('ReferenceError: boom is not defined')
  })

  it('lets Node exit when the program finishes and reports exited and terminated', async () => {
    const t = await launched()
    t.cdp.emit('Runtime.executionContextCreated', { context: { id: 1, auxData: { isDefault: true } } })
    t.child.stdout.write('done\n')
    t.cdp.emit('Runtime.executionContextDestroyed', { executionContextId: 1 })
    expect(t.cdp.closed).toBe(true)
    await new Promise(r => setTimeout(r, 5))
    t.child.exit(3)
    expect(t.events('exited')[0]!.body).toEqual({ exitCode: 3 })
    expect(t.events('terminated')).toHaveLength(1)
    expect(t.events('output').map(e => (e.body as { output: string }).output).join('')).toContain('done\n')
    // Requests after the end fail cleanly.
    expect((await t.request('next', { threadId: 1 })).success).toBe(false)
  })

  it('a program that ends before the inspector has answered did run: its output and its exit code are told', async () => {
    const t = await launched()
    t.cdp.handlers['Runtime.runIfWaitingForDebugger'] = () => t.cdp.drop()
    expect((await t.request('configurationDone')).success).toBe(true)
    t.child.stderr.write("Error: Cannot find module '/work/app.js'\n")
    await new Promise(r => setTimeout(r, 5))
    t.child.exit(1)
    expect(t.child.killed).toBe(false)
    expect(t.events('output').map(e => (e.body as { output: string }).output).join('')).toContain('Cannot find module')
    expect(t.events('exited')[0]!.body).toEqual({ exitCode: 1 })
    expect(t.events('terminated')).toHaveLength(1)
  })

  it('an inspector that answers with a mistake while the program waits is told as one', async () => {
    const t = await launched()
    t.cdp.handlers['Runtime.runIfWaitingForDebugger'] = () => { throw new Error('Inspector error') }
    expect(await t.request('configurationDone')).toMatchObject({ success: false, message: 'Inspector error' })
  })

  it('kills the program on disconnect', async () => {
    const t = await launched()
    await t.request('disconnect', { terminateDebuggee: true })
    expect(t.child.killed).toBe(true)
    expect(t.events('terminated')).toHaveLength(1)
  })
})

describe('Node adapter paths', () => {
  it('matches a file by its file URL or plain path', () => {
    const regex = new RegExp(urlRegexForPath('/a b/c.js', 'linux'))
    expect(regex.test('file:///a%20b/c.js')).toBe(true)
    expect(regex.test('/a b/c.js')).toBe(true)
    expect(regex.test('/a b/c.jsx')).toBe(false)
    expect(regex.test('/a b/xc.js')).toBe(false)
  })

  it('matches a file opened through a link by the real path Node gives its program', () => {
    const root = mkdtempSync(join(tmpdir(), 'debug-link-'))
    try {
      mkdirSync(join(root, 'real'))
      writeFileSync(join(root, 'real', 'app.js'), '')
      // 'junction' makes a folder link on Windows without admin rights; other systems ignore it
      symlinkSync(join(root, 'real'), join(root, 'alias'), 'junction')
      const regex = new RegExp(urlRegexForPath(join(root, 'alias', 'app.js')))
      const real = realpathSync.native(join(root, 'real', 'app.js'))
      expect(regex.test(pathToFileURL(real).href)).toBe(true)
      expect(regex.test(join(root, 'alias', 'app.js'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('matches without regard to case on case-insensitive systems', () => {
    const regex = new RegExp(urlRegexForPath('/Users/Me/App.js', 'darwin'))
    expect(regex.test('file:///users/me/app.js')).toBe(true)
  })

  it('turns script URLs into paths, and internals into null', () => {
    expect(scriptUrlToPath('file:///work/a%20b.js', 'linux')).toBe('/work/a b.js')
    expect(scriptUrlToPath('/work/x.js')).toBe('/work/x.js')
    expect(scriptUrlToPath('node:internal/main')).toBeNull()
    expect(scriptUrlToPath('')).toBeNull()
  })

  it('turns a Windows script URL into a Windows path', () => {
    expect(scriptUrlToPath('file:///C:/work/a%20b.js', 'win32')).toBe('C:\\work\\a b.js')
  })
})
