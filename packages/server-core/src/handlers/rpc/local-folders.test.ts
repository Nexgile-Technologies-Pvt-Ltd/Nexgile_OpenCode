/** Folders of this computer for the cloud (CLI-7): the channels of the app's windows. The work itself is tested with a platform in `apps/platform-api/test/computers.integration.ts`. */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { type LocalFoldersState, NO_LOCAL_FOLDERS } from '@nexgile/shared/local-folders'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { LocalFolders } from '../../local-folders/bridge'
import type { HandlerDeps } from '../handler-deps'
import { HANDLED_CHANNELS, makeLocalFolders, registerLocalFoldersHandlers } from './local-folders'

const { GET_STATE, GET_PLACES, LOOK, SHARE, STOP, ANSWER } = RPC_CHANNELS.localFolders
const ctx: RequestContext = { clientId: 'c1', workspaceId: null, webContentsId: null }
const dir = mkdtempSync(join(tmpdir(), 'local-folders-'))
const picked = join(dir, 'Shop')
mkdirSync(picked)
const all: LocalFolders[] = []

function host({ isProgram = true, address = null as string | null } = {}) {
  const handlers = new Map<string, HandlerFn>()
  const server = { handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) }, push: () => {} } as unknown as RpcServer
  const log = () => {}
  const program = { made: (folders: LocalFolders) => { all.push(folders) }, changed: (state: LocalFoldersState) => { states.push(state) } }
  const states: LocalFoldersState[] = []
  const deps = { platform: { appVersion: '1.0.0', logger: { info: log, warn: log, error: log, debug: log } }, ...(isProgram ? { localFolders: program } : {}) } as unknown as HandlerDeps
  const account = { getApiToken: async () => { throw new Error('not signed in') }, getProfile: async () => null } as unknown as Parameters<typeof makeLocalFolders>[2]
  registerLocalFoldersHandlers(server, makeLocalFolders(server, deps, account, () => address))
  return { handlers, states, call: <T>(channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args) as Promise<T> }
}
const request = (more: object = {}) => ({ organisation: { id: crypto.randomUUID(), name: 'Acme' }, folders: [{ path: picked, write: false }], mayRun: false, asksBeforeWrite: false, hours: 24, ...more })

afterEach(async () => { for (const one of all.splice(0)) await one.close() })
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(join(CONFIG_DIR, 'local-folders'), { recursive: true, force: true })
})

describe('the channels of folders for the cloud', () => {
  it('are all there on every server, and offer nothing where it is not the program of a person', async () => {
    const { handlers, call } = host({ isProgram: false })
    expect([...handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect(await call<LocalFoldersState>(GET_STATE)).toEqual(NO_LOCAL_FOLDERS)
    expect(await call<unknown>(GET_PLACES)).toEqual({ state: 'signed_out' })
    expect(await call<unknown>(LOOK, picked)).toEqual({ why: 'failed' })
    expect(await call<unknown>(SHARE, request())).toEqual({ ok: false, why: 'failed' })
    await call(STOP)
  })
  it('offer it in the program, and share nothing while nobody is signed in', async () => {
    const { call } = host()
    expect((await call<LocalFoldersState>(GET_STATE)).isOffered).toBe(true)
    expect(await call<unknown>(GET_PLACES)).toEqual({ state: 'signed_out' })
    expect(await call<unknown>(SHARE, request())).toEqual({ ok: false, why: 'signed_out' })
    expect((await call<LocalFoldersState>(GET_STATE)).share).toBeNull()
  })
  it('say of a folder what the person hears before they press the button', async () => {
    const { call } = host()
    expect(await call<{ real: string }>(LOOK, picked)).toHaveProperty('real')
    expect(await call<unknown>(LOOK, '/')).toEqual({ why: 'whole_disk' })
    expect(await call<unknown>(LOOK, join(dir, 'none'))).toEqual({ why: 'not_there' })
    // where the app keeps its own keys and settings
    mkdirSync(CONFIG_DIR, { recursive: true })
    expect(await call<unknown>(LOOK, CONFIG_DIR)).toEqual({ why: 'private' })
  })
  it('take nothing that a window of this app would not send', async () => {
    const { call } = host()
    for (const wrong of [undefined, {}, request({ hours: 0 }), request({ hours: 10_000 }), request({ folders: [{ path: '', write: true }] }), request({ mayRun: 'yes' }), request({ secret: 'x' }), request({ organisation: { id: '../x', name: 'x' } })]) {
      await expect(call(SHARE, wrong)).rejects.toThrow()
    }
    await expect(call(LOOK, 'x'.repeat(5_000))).rejects.toThrow()
    await expect(call(ANSWER, 'q1', 'always')).rejects.toThrow()
    // a question that is over
    await call(ANSWER, 'q1', 'yes')
  })
})
