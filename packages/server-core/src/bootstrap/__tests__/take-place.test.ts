import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { WsRpcServer } from '../../transport/server'
import { registerTerminalProgramHandlers, type HandOverAnswer } from '../../handlers/rpc/terminal-program'
import type { HandlerDeps } from '../../handlers/handler-deps'
import { engineDir, publishEndpoint, readEndpoint, type EngineKind } from '../engine-endpoint'
import { WsRpcClient } from '../../transport/client'
import { takePlaceOfTerminalEngine } from '../take-place'

const TOKEN = 'the-token-of-this-engine'
const made: string[] = []
let server: WsRpcServer | null = null

/** An engine in this process that answers `handOver` and, like the real one, withdraws its place when it goes. */
async function engine(kind: EngineKind, answer: (isStopping: boolean) => string[] | 'silent'): Promise<{ dir: string; calls: boolean[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'take-place-'))
  made.push(dir)
  const file = join(engineDir(dir), 'here.json')
  const calls: boolean[] = []
  server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async (t: string) => t === TOKEN, serverId: 'local', serverVersion: '1.0.0' })
  await server.listen()
  const handOver = async (isStopping: boolean): Promise<HandOverAnswer> => {
    calls.push(isStopping)
    const working = answer(isStopping)
    if (working === 'silent') return { working: [] }
    if (working.length === 0) setTimeout(() => rmSync(file), 30)
    return { working: working.map((name) => ({ id: name, name })) }
  }
  registerTerminalProgramHandlers(server, { handOver, sessionManager: {} } as unknown as HandlerDeps)
  publishEndpoint({ kind, url: `ws://127.0.0.1:${server.port}`, token: TOKEN, version: '1.0.0' }, dir)
  // The engine is always another process: here, the parent of this test
  const { born: _own, ...mine } = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...mine, pid: process.ppid }))
  return { dir, calls }
}
const noQuestion = async (): Promise<'wait'> => { throw new Error('nobody should be asked') }
const timing = { againMs: 5, goneWithinMs: 300 }

afterEach(() => { server?.close(); server = null })
afterAll(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }) })

describe('the desktop app takes the place of the terminal program’s engine (CLI-1)', () => {
  it('has nothing to do where no engine runs, or where the engine is a desktop app’s', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'take-place-'))
    made.push(dir)
    expect(await takePlaceOfTerminalEngine({ ask: noQuestion, configDir: dir, timing })).toBe(false)
    const { dir: desktop, calls } = await engine('desktop', () => [])
    expect(await takePlaceOfTerminalEngine({ ask: noQuestion, configDir: desktop, timing })).toBe(false)
    expect(calls).toEqual([])
  })

  it('goes on without a question when no chat works there', async () => {
    const { dir, calls } = await engine('terminal', () => [])
    expect(await takePlaceOfTerminalEngine({ ask: noQuestion, configDir: dir, timing })).toBe(true)
    expect(calls).toEqual([false])
  })

  it('asks once which chats may finish, and waits for them', async () => {
    let left = 3
    const { dir, calls } = await engine('terminal', () => (left-- > 0 ? ['Repair the voucher'] : []))
    const asked: string[][] = []
    expect(await takePlaceOfTerminalEngine({ ask: async (names) => { asked.push(names); return 'wait' }, configDir: dir, timing })).toBe(true)
    expect(asked).toEqual([['Repair the voucher']])
    expect(calls).toEqual([false, false, false, false])
  })

  it('stops them when the person says so', async () => {
    const { dir, calls } = await engine('terminal', (isStopping) => (isStopping ? [] : ['One', 'Two']))
    expect(await takePlaceOfTerminalEngine({ ask: async () => 'stop', configDir: dir, timing })).toBe(true)
    expect(calls).toEqual([false, true])
  })

  it('says no when the engine promises to go and stays, or does not answer at all', async () => {
    const { dir } = await engine('terminal', () => 'silent')
    expect(await takePlaceOfTerminalEngine({ ask: noQuestion, configDir: dir, timing })).toBe(false)
    server?.close()
    const warned: string[] = []
    const log = { info() {}, warn: (message: string) => { warned.push(message) } }
    expect(await takePlaceOfTerminalEngine({ ask: noQuestion, configDir: dir, timing, log })).toBe(false)
    expect(warned.join()).toContain('did not make room')
    expect(warned.join()).not.toContain(TOKEN)
  })

  it('is refused by an engine that has no place to give, and by a shell environment that is none', async () => {
    const { dir } = await engine('terminal', () => [])
    const client = new WsRpcClient(readEndpoint(dir)!.url, { token: TOKEN, autoReconnect: false })
    client.connect()
    await expect(client.invoke(RPC_CHANNELS.terminalProgram.SHELL, 'a-chat', { PATH: 5 })).rejects.toThrow()
    await expect(client.invoke(RPC_CHANNELS.terminalProgram.SHELL, '', {})).rejects.toThrow()
    client.destroy()
    const stranger = new WsRpcClient(readEndpoint(dir)!.url, { token: 'another-token-altogether', autoReconnect: false })
    stranger.connect()
    await expect(stranger.invoke(RPC_CHANNELS.terminalProgram.HAND_OVER, true)).rejects.toThrow()
    stranger.destroy()
  })
})
