import { describe, expect, it } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { ChatEditor } from '../../../sessions/session-manager/editor'
import type { HandlerDeps } from '../../handler-deps'
import { endRunsOfClient, registerTerminalProgramHandlers } from '../terminal-program'

type Handler = (ctx: { clientId: string }, ...args: unknown[]) => Promise<unknown>

function engine(more: Partial<HandlerDeps> = {}, invokeClient: (clientId: string, channel: string, ...args: unknown[]) => Promise<unknown> = async () => null) {
  const handlers = new Map<string, Handler>()
  const stopped: string[] = []
  const envs: Array<[string, unknown]> = []
  const warned: string[] = []
  const limits: Array<[string, number | null]> = []
  const readers: Array<[string, string | null]> = []
  const editors = new Map<string, ChatEditor>()
  registerTerminalProgramHandlers({ invokeClient, handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as unknown as RpcServer, {
    sessionManager: {
      setSessionShellEnv: (id: string, env: unknown) => { envs.push([id, env]); return id !== 'gone' },
      setStepLimit: (id: string, steps: number | null) => { limits.push([id, steps]); return true },
      setAnswerReader: (id: string, reader: string | null) => { readers.push([id, reader]) },
      setSessionEditor: (id: string, editor: ChatEditor) => { editors.set(id, editor); return true },
      takeSessionEditor: (id: string, editor: ChatEditor) => { if (editors.get(id) === editor) editors.delete(id) },
      cancelProcessing: async (id: string) => { stopped.push(id); if (id === 'stuck') throw new Error('no such chat') },
    },
    platform: { logger: { warn: (message: string) => warned.push(message) } },
    ...more,
  } as unknown as HandlerDeps)
  const ask = (channel: string, client: string, ...args: unknown[]) => handlers.get(channel)!({ clientId: client }, ...args)
  return { stopped, envs, warned, limits, readers, editors, shell: (client: string, ...args: unknown[]) => ask(RPC_CHANNELS.terminalProgram.SHELL, client, ...args), handOver: (...args: unknown[]) => ask(RPC_CHANNELS.terminalProgram.HAND_OVER, 'a', ...args), folderParts: (...args: unknown[]) => ask(RPC_CHANNELS.terminalProgram.FOLDER_PARTS, 'a', ...args) }
}

describe('what the program for the terminal asks of the engine (CLI-1)', () => {
  it('stops a run with the client that started it, and no other chat', async () => {
    const { shell, stopped } = engine()
    expect(await shell('a', 'run-1', {}, { endsWithClient: true })).toBe(true)
    expect(await shell('a', 'run-2', {}, { endsWithClient: true })).toBe(true)
    expect(await shell('a', 'chat', {})).toBe(true)
    expect(await shell('b', 'run-3', {}, { endsWithClient: true })).toBe(true)
    endRunsOfClient('a')
    expect(stopped).toEqual(['run-1', 'run-2'])
    endRunsOfClient('a')
    endRunsOfClient('nobody')
    expect(stopped).toHaveLength(2)
    endRunsOfClient('b')
    expect(stopped).toEqual(['run-1', 'run-2', 'run-3'])
  })

  it('limits the steps of a run, and takes the limit away when the chat is opened again', async () => {
    const { shell, limits } = engine()
    await shell('a', 'run', {}, { endsWithClient: true, maxSteps: 3 })
    await shell('a', 'gone', {}, { maxSteps: 3 })
    await shell('b', 'run', {})
    expect(limits).toEqual([['run', 3], ['run', null]])
  })

  it('says who reads the last message of a run, and no longer when its program is gone: the chat may go on in a window', async () => {
    const { shell, readers } = engine()
    await shell('a', 'run', {}, { endsWithClient: true, answerReader: 'program' })
    await shell('b', 'other', {}, { endsWithClient: true })
    expect(readers).toEqual([['run', 'program'], ['other', null]])
    endRunsOfClient('a')
    endRunsOfClient('b')
    expect(readers.slice(2)).toEqual([['run', null]])
    await expect(shell('a', 'run', {}, { answerReader: 'everybody' })).rejects.toThrow()
  })

  it('stops the others too when one cannot be stopped, and remembers nothing of a chat that is not there', async () => {
    const { shell, stopped, warned } = engine()
    await shell('c', 'stuck', {}, { endsWithClient: true })
    await shell('c', 'run', {}, { endsWithClient: true })
    expect(await shell('c', 'gone', { PATH: '/x' }, { endsWithClient: true })).toBe(false)
    endRunsOfClient('c')
    await Promise.resolve()
    expect(stopped).toEqual(['stuck', 'run'])
    expect(warned.join()).toContain('Could not stop stuck')
  })

  it.each([
    ['no chat', ['', {}]],
    ['a number in the environment', ['chat', { PATH: 5 }]],
    ['more variables than a system has', ['chat', Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`V${i}`, '']))]],
    ['a value that no system passes on', ['chat', { BIG: 'x'.repeat(262_145) }]],
    ['a limit of no steps', ['chat', {}, { maxSteps: 0 }]],
    ['an editor that does something else', ['chat', {}, { editor: { readsFiles: true, writesFiles: true, deletesFiles: true } }]],
    ['an option that does not exist', ['chat', {}, { runsForever: true }]],
  ])('refuses %s', async (_name, args) => {
    const { shell, envs } = engine()
    await expect(shell('d', ...args)).rejects.toThrow()
    expect(envs).toEqual([])
  })

  it('gives a chat the editor behind the client, until the client says otherwise or is gone (CLI-3)', async () => {
    const asked: unknown[][] = []
    const { shell, editors } = engine({}, async (...call) => { asked.push(call); return call[1] === 'client:editor:read' ? (call[3] === '/w/closed.ts' ? undefined : 'typed') : null })
    await shell('a', 'one', {}, { editor: { readsFiles: true, writesFiles: true } })
    await shell('a', 'two', {}, { editor: { readsFiles: true, writesFiles: false } })
    await shell('a', 'three', {}, { editor: { readsFiles: false, writesFiles: true } })
    await shell('a', 'gone', {}, { editor: { readsFiles: true, writesFiles: true } })
    await shell('a', 'four', {})
    expect([...editors.keys()]).toEqual(['one', 'two'])
    expect(editors.get('two')!.text!.write).toBeUndefined()
    const text = editors.get('one')!.text!
    expect(await text.read('/w/a.ts')).toBe('typed')
    expect(await text.read('/w/closed.ts')).toBeNull()
    await text.write!('/w/a.ts', 'new')
    expect(asked).toEqual([['a', 'client:editor:read', 'one', '/w/a.ts'], ['a', 'client:editor:read', 'one', '/w/closed.ts'], ['a', 'client:editor:write', 'one', '/w/a.ts', 'new']])

    // The same chat in another editor: what the first one took with it is its own
    await shell('b', 'one', {}, { editor: { readsFiles: true, writesFiles: true } })
    await shell('a', 'two', {})
    expect([...editors.keys()]).toEqual(['one'])
    endRunsOfClient('a')
    expect(editors.has('one')).toBe(true)
    endRunsOfClient('b')
    expect(editors.size).toBe(0)
  })

  it('shows the commands of a chat in the terminals of that editor, and goes on where one does not open (CLI-3)', async () => {
    const asked: unknown[][] = []
    const { shell, editors } = engine({}, async (...call) => { asked.push(call); throw new Error('No more terminals.') })
    await shell('a', 'one', {}, { editor: { readsFiles: false, writesFiles: false, hasTerminals: true } })
    await shell('a', 'two', {}, { editor: { readsFiles: true, writesFiles: false, hasTerminals: false } })
    expect(Object.keys(editors.get('one')!)).toEqual(['show'])
    expect(Object.keys(editors.get('two')!)).toEqual(['text'])
    const command = { callId: 'b', cwd: '/w', folder: '/tmp/x' }
    editors.get('one')!.show!(command)
    await Bun.sleep(0)
    expect(asked).toEqual([['a', 'client:editor:terminal', 'one', command]])
    endRunsOfClient('a')
    expect(editors.size).toBe(0)
  })

  it('gives a chat the servers of that editor, with and without its texts (CLI-3)', async () => {
    const { shell, editors } = engine()
    const servers = [{ name: 'Shop', command: '/bin/shop', args: ['--fast'], env: { KEY: 'x' } }, { name: 'Wiki', url: 'https://wiki.test/mcp', headers: { Authorization: 'Bearer x' } }]
    await shell('a', 'one', {}, { editorServers: servers })
    expect(editors.get('one')).toEqual({ servers })
    await shell('a', 'one', {}, { editor: { readsFiles: true, writesFiles: false }, editorServers: servers })
    expect(editors.get('one')).toMatchObject({ servers, text: {} })
    await shell('a', 'one', {}, { editorServers: [] })
    expect(editors.size).toBe(0)
    await shell('a', 'one', {}, { editorServers: servers })
    endRunsOfClient('a')
    expect(editors.size).toBe(0)
    for (const wrong of [{ name: '', command: 'x', args: [], env: {} }, { name: 'x', command: '', args: [], env: {} }, { name: 'x', url: 'file:///etc/passwd', headers: {} }, { name: 'x', url: 'https://a.test', headers: {}, command: 'y' }, { name: 'x', command: 'y', args: 'z', env: {} }]) {
      await expect(shell('a', 'one', {}, { editorServers: [wrong] })).rejects.toThrow()
    }
    expect(editors.size).toBe(0)
  })

  it('makes room only where the engine is one that does, and stops only when it was told so', async () => {
    await expect(engine().handOver(true)).rejects.toThrow('makes no room')
    const asked: boolean[] = []
    const { handOver } = engine({ handOver: async (isStopping) => { asked.push(isStopping); return { working: [] } } })
    for (const value of [false, true, 'yes', undefined, 1]) await handOver(value)
    expect(asked).toEqual([false, true, false, false, false])
  })

  it('answers for a folder that is there, by its whole path, and for no other one', async () => {
    const { folderParts } = engine()
    for (const folder of ['shop', '../shop', '', null, '/no/such/folder']) await expect(folderParts('workspace', folder)).rejects.toThrow()
    await expect(folderParts('no-such-workspace', process.cwd())).rejects.toThrow('Workspace not found')
  })
})
