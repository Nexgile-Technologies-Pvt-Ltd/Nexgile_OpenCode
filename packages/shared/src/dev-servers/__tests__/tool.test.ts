import { describe, expect, it } from 'bun:test'
import { SEPARATE_NETWORKS_NOTE, runDevServerTool, parseDevServerRequest, isReadOnlyDevServerInput, devServerStartCommand } from '../tool.ts'
import { bindDevServerHost, devServerName, isDevServerToolName, sameDevServerCommand, type DevServerFns, type DevServerInfo } from '../types.ts'

function server(overrides: Partial<DevServerInfo> = {}): DevServerInfo {
  return {
    id: 's1:task:1',
    sessionId: 's1',
    name: 'Nexgile: npm run dev',
    command: 'npm run dev',
    cwd: '/work/app',
    running: true,
    exitCode: null,
    pid: 4242,
    startedAt: 1,
    sandboxed: false,
    ...overrides,
  }
}

function fakeFns(servers: DevServerInfo[], options: { reused?: boolean } = {}) {
  const calls: string[] = []
  const fns: DevServerFns = {
    async start(request) {
      calls.push(`start ${request.command} ${request.cwd ?? ''}`.trim())
      const started = server({ command: request.command, name: devServerName(request.command) })
      return { server: started, reused: options.reused ?? false, output: { server: started, text: 'VITE ready on http://localhost:5173', lineCount: 1, truncated: false } }
    },
    async list() { return servers },
    async output(id, opts) {
      calls.push(`output ${id} ${opts?.maxLines}`)
      const s = servers.find(x => x.id === id)!
      return { server: s, text: 'GET / 200', lineCount: 1, truncated: false }
    },
    async stop(id) {
      calls.push(`stop ${id}`)
      return { ...servers.find(x => x.id === id)!, running: false, exitCode: 143 }
    },
  }
  return { fns, calls }
}

describe('dev server names and matching', () => {
  it('names terminals "Nexgile: <command>", on one line and cut when long', () => {
    expect(devServerName('  npm   run dev ')).toBe('Nexgile: npm run dev')
    const long = devServerName(`node ${'x'.repeat(100)}`)
    expect(long.startsWith('Nexgile: node xxx')).toBe(true)
    expect(long.endsWith('…')).toBe(true)
    expect(long.length).toBe('Nexgile: '.length + 60)
    expect(sameDevServerCommand('npm  run dev', ' npm run dev')).toBe(true)
    expect(sameDevServerCommand('npm run dev', 'npm run build')).toBe(false)
  })

  it('recognizes the tool under its MCP name', () => {
    expect(isDevServerToolName('dev_server')).toBe(true)
    expect(isDevServerToolName('mcp__session__dev_server')).toBe(true)
    expect(isDevServerToolName('my_dev_server')).toBe(false)
  })

  it('parses requests and tells read-only actions apart', () => {
    expect(parseDevServerRequest({ action: 'start', command: ' npm start ', lines: 12.7 })).toEqual({ action: 'start', command: 'npm start', cwd: undefined, id: undefined, lines: 12 })
    expect(() => parseDevServerRequest({ action: 'launch' })).toThrow('"action" must be one of')
    expect(isReadOnlyDevServerInput({ action: 'list' })).toBe(true)
    expect(isReadOnlyDevServerInput({ action: 'output' })).toBe(true)
    expect(isReadOnlyDevServerInput({ action: 'stop' })).toBe(false)
    expect(devServerStartCommand({ action: 'start', command: 'npm start' })).toBe('npm start')
    expect(devServerStartCommand({ action: 'start' })).toBe('')
    expect(devServerStartCommand({ action: 'list' })).toBeNull()
  })

  it('binds a host to a session', async () => {
    const seen: unknown[][] = []
    const host = {
      start: async (...args: unknown[]) => { seen.push(['start', ...args]); return null as never },
      list: async (...args: unknown[]) => { seen.push(['list', ...args]); return [] },
      output: async (...args: unknown[]) => { seen.push(['output', ...args]); return null },
      stop: async (...args: unknown[]) => { seen.push(['stop', ...args]); return null },
    }
    const fns = bindDevServerHost(host, 's9')
    await fns.start({ command: 'x' })
    await fns.list()
    await fns.output('id', { maxLines: 5 })
    await fns.stop('id')
    expect(seen).toEqual([['start', 's9', { command: 'x' }], ['list', 's9'], ['output', 's9', 'id', { maxLines: 5 }], ['stop', 's9', 'id']])
    expect(fns.separateNetworks).toBeUndefined()
    expect(bindDevServerHost({ ...host, separateNetworks: () => true }, 's9').separateNetworks!()).toBe(true)
  })
})

describe('runDevServerTool', () => {
  it('needs the desktop app', async () => {
    const result = await runDevServerTool({ input: { action: 'list' }, fns: undefined })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('desktop app')
  })

  it('starts a command and returns its first output', async () => {
    const { fns, calls } = fakeFns([])
    const result = await runDevServerTool({ input: { action: 'start', command: 'npm run dev', cwd: 'web' }, fns })
    expect(result.isError).toBe(false)
    expect(calls).toEqual(['start npm run dev web'])
    expect(result.text).toContain('Started "Nexgile: npm run dev" (s1:task:1)')
    expect(result.text).toContain('VITE ready on http://localhost:5173')
    expect(result.text).toContain('"output" with id "s1:task:1"')
  })

  it('names the shell that runs the command, so the agent writes it in that syntax', async () => {
    const started = server()
    const fns: DevServerFns = {
      ...fakeFns([]).fns,
      async start() { return { server: started, reused: false, output: null, shell: 'Windows PowerShell' } },
    }
    const result = await runDevServerTool({ input: { action: 'start', command: 'npm run dev' }, fns })
    expect(result.text).toContain("The terminal's shell is Windows PowerShell: write dev_server commands in its syntax")
    // Without a shell (the sandbox, a reused terminal) nothing is said
    const plain = await runDevServerTool({ input: { action: 'start', command: 'npm run dev' }, fns: fakeFns([]).fns })
    expect(plain.text).not.toContain("terminal's shell")
  })

  it('says when it reused a running terminal', async () => {
    const { fns } = fakeFns([], { reused: true })
    const result = await runDevServerTool({ input: { action: 'start', command: 'npm run dev' }, fns })
    expect(result.text).toContain('is already running')
    expect(result.text).toContain('nothing new was started')
  })

  it('requires a command to start', async () => {
    const { fns } = fakeFns([])
    expect((await runDevServerTool({ input: { action: 'start' }, fns })).isError).toBe(true)
  })

  it('lists the session\'s dev servers', async () => {
    const { fns } = fakeFns([server(), server({ id: 's1:task:2', name: 'Nexgile: api', command: 'api', running: false, exitCode: 1, sandboxed: true })])
    const result = await runDevServerTool({ input: { action: 'list' }, fns })
    expect(result.text).toContain('- s1:task:1: "Nexgile: npm run dev" · running · pid 4242 · in /work/app')
    expect(result.text).toContain('- s1:task:2: "Nexgile: api" · exited (code 1)')
    expect(result.text).toContain('sandboxed')
    const empty = await runDevServerTool({ input: { action: 'list' }, fns: fakeFns([]).fns })
    expect(empty.text).toBe('No dev servers in this session.')
  })

  it('where every command has a network of its own, says so before the agent takes a server of the terminal for not running', async () => {
    // Seen with StackStorm/st2 (#1116): the user's server ran in the terminal, `ss` in Bash showed nothing, the agent
    // said "nothing was listening" and started a second one on the same port
    const { fns } = fakeFns([])
    const separate = { ...fns, separateNetworks: () => true }
    const none = await runDevServerTool({ input: { action: 'list' }, fns: separate })
    expect(none.text).toBe(`No dev servers in this session.\n\n${SEPARATE_NETWORKS_NOTE}`)
    expect(none.text).toContain('those that the user started in this chat\'s terminal, which are not in this list')
    expect((await runDevServerTool({ input: { action: 'list' }, fns: { ...fakeFns([server()]).fns, separateNetworks: () => true } })).text).toEndWith(SEPARATE_NETWORKS_NOTE)
    expect((await runDevServerTool({ input: { action: 'start', command: 'npm run dev' }, fns: separate })).text).toEndWith(SEPARATE_NETWORKS_NOTE)
    // On the desktop, and in a runner without a sandbox, the commands and the servers share the machine's network
    for (const shared of [fns, { ...fns, separateNetworks: () => false }]) {
      expect((await runDevServerTool({ input: { action: 'list' }, fns: shared })).text).toBe('No dev servers in this session.')
    }
  })

  it('reads output by id, by command, or of the only running server', async () => {
    const servers = [server(), server({ id: 's1:task:2', name: 'Nexgile: api', command: 'api', running: false, exitCode: 0 })]
    const { fns, calls } = fakeFns(servers)
    expect((await runDevServerTool({ input: { action: 'output', id: 's1:task:2', lines: 5000 }, fns })).text).toContain('"Nexgile: api" (s1:task:2)')
    expect((await runDevServerTool({ input: { action: 'output', command: 'npm  run dev' }, fns })).text).toContain('GET / 200')
    await runDevServerTool({ input: { action: 'output' }, fns })
    expect(calls).toEqual(['output s1:task:2 1000', 'output s1:task:1 60', 'output s1:task:1 60'])
    const missing = await runDevServerTool({ input: { action: 'output', id: 'nope' }, fns })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('No dev server matches id "nope"')
  })

  it('stops a running server and leaves a stopped one alone', async () => {
    const servers = [server(), server({ id: 's1:task:2', name: 'Nexgile: api', command: 'api', running: false, exitCode: 0 })]
    const { fns, calls } = fakeFns(servers)
    const stopped = await runDevServerTool({ input: { action: 'stop', id: 's1:task:1' }, fns })
    expect(stopped.text).toBe('Stopped "Nexgile: npm run dev" (s1:task:1).')
    const already = await runDevServerTool({ input: { action: 'stop', command: 'api' }, fns })
    expect(already.text).toContain('is not running')
    expect(calls).toEqual(['stop s1:task:1'])
  })

  it('reports host failures as tool errors', async () => {
    const fns: DevServerFns = { ...fakeFns([]).fns, start: async () => { throw new Error('This command was not run: the sandbox is required') } }
    const result = await runDevServerTool({ input: { action: 'start', command: 'npm run dev' }, fns })
    expect(result).toEqual({ text: 'dev_server start failed: This command was not run: the sandbox is required', isError: true })
  })
})
