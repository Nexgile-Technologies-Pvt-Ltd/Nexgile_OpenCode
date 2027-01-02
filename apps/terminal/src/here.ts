/** Where this run of the program works: the folder, its branch, the files of the program, and the engine of this computer. */
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { createCallbackServer } from '@nexgile/shared/auth/callback-server'
import { createLocalSourceSignIn } from '@nexgile/app-ui/transport/source-oauth'
import { UsageError } from './args'
import { findConfigPlace, homeOf } from './engine/config-dir'
import { EngineConnection } from './engine/connection'
import { takeOverEarlierFolder } from './engine/earlier-folder'
import type { StartOptions } from './engine/start'
import { note } from './output'
import { openPage } from './page'

export interface Here {
  configDir: string
  isTemporary: boolean
  folder: string
  /** The environment of this terminal, before the program changed anything in it */
  env: Record<string, string>
  engine: EngineConnection
  workspaceId(): Promise<string>
  branch(folder: string): string | null
  /** Signs in at a source. `show` tells the address where no browser can be opened. */
  signIn(sourceSlug: string, show: (url: string) => void, sessionId?: string, requestId?: string): Promise<void>
  signInCode(sourceSlug: string, code: string): Promise<boolean>
  close(): Promise<void>
}

/** The folder that the work is about, by its real path, as the app names it. */
export function folderOf(given: string | undefined): string {
  let folder: string
  try {
    folder = realpathSync.native(resolve(given ?? process.cwd()))
  } catch {
    throw new UsageError(given === undefined ? 'The folder that you are in does not exist any more. Go to another one.' : `There is no folder ${given}.`)
  }
  if (!statSync(folder).isDirectory()) throw new UsageError(`${given ?? folder} is no folder.`)
  return folder
}

/** The branch without starting Git: it stands in a file, and the head of the screen asks for it with each frame. */
export function readBranch(folder: string): string | null {
  try {
    let at = folder
    while (!existsSync(join(at, '.git'))) {
      const parent = dirname(at)
      if (parent === at) return null
      at = parent
    }
    const git = join(at, '.git')
    // A second working tree names its folder in a file
    const link = statSync(git).isFile() ? /^gitdir: (.+)$/m.exec(readFileSync(git, 'utf8'))?.[1]?.trim() : undefined
    const dir = link ? (isAbsolute(link) ? link : join(at, link)) : git
    const head = readFileSync(join(dir, 'HEAD'), 'utf8').trim()
    return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : head.slice(0, 8)
  } catch {
    return null
  }
}

const NO_PLACE = 'Nothing can be written on this computer: neither the home folder nor a temporary one. Name a folder for the chats and keys with NEXGILE_CONFIG_DIR.'

/** A system whose /tmp cannot be written: what the engine and the commands of the agent write for a moment goes beside the chats. */
function giveTemporaryFolder(configDir: string): void {
  try {
    accessSync(tmpdir(), constants.W_OK)
    const probe = join(tmpdir(), `nexgile-${randomUUID()}`)
    mkdirSync(probe)
    rmSync(probe, { recursive: true })
  } catch {
    const own = join(configDir, 'tmp')
    mkdirSync(own, { recursive: true, mode: 0o700 })
    process.env.TMPDIR = process.env.TMP = process.env.TEMP = own
  }
}

export interface HereOptions {
  folder?: string
  env: Record<string, string>
  start?: Partial<StartOptions>
}

export function openHere({ folder, env, start }: HereOptions): Here {
  const place = findConfigPlace(env)
  if (!place) {
    throw new UsageError(env.NEXGILE_CONFIG_DIR ? `The folder ${env.NEXGILE_CONFIG_DIR} (NEXGILE_CONFIG_DIR) cannot be written.` : NO_PLACE)
  }
  const configDir = place.dir
  if (!place.isTemporary) takeOverEarlierFolder({ env, home: homeOf(env) }, note)
  mkdirSync(configDir, { recursive: true, mode: 0o700 })
  // The parts that are shared with the app ask the environment
  process.env.NEXGILE_CONFIG_DIR = configDir
  // What goes away with this run leaves nothing in the key store of the system
  if (place.isTemporary) process.env.NEXGILE_CREDENTIAL_STORE = 'file'
  giveTemporaryFolder(configDir)
  const where = folderOf(folder)
  const engine = new EngineConnection({ ...start, configDir, openPage })
  let showAddress: (url: string) => void = () => {}
  const source = createLocalSourceSignIn({
    invoke: (channel, ...args) => engine.invoke(channel, ...args),
    openPage: (url) => openPage(url).catch(() => showAddress(url)),
    createCallbackServer: () => createCallbackServer({ appType: 'terminal' }),
  })
  let branch: { folder: string; name: string | null; at: number } | null = null
  return {
    configDir,
    isTemporary: place.isTemporary,
    folder: where,
    env,
    engine,
    async workspaceId() {
      const all = await engine.api.getWorkspaces()
      const active = activeWorkspace(configDir)
      const id = (all.find((one) => one.id === active) ?? all[0])?.id
      if (!id) throw new Error('The app has no workspace on this computer. Open the desktop app once, or remove its settings to start anew.')
      return id
    },
    branch(asked) {
      if (branch?.folder !== asked || Date.now() - branch.at > 2_000) branch = { folder: asked, name: readBranch(asked), at: Date.now() }
      return branch.name
    },
    async signIn(sourceSlug, show, sessionId, requestId) {
      showAddress = show
      const answer = await source.performOAuth({ sourceSlug, ...(sessionId ? { sessionId } : {}), ...(requestId ? { authRequestId: requestId } : {}) })
      if (!answer.success) throw new Error(answer.error ?? 'The sign-in did not work.')
    },
    signInCode: (sourceSlug, code) => source.submitOAuthCode({ sourceSlug, code }),
    async close() {
      // The files of this run go away, so its engine must be gone before
      if (place.isTemporary) await endEngine(engine)
      engine.close()
      if (place.isTemporary) rmSync(configDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    },
  }
}

/** Ends the terminal's own engine and waits until it is gone. */
export async function endEngine(engine: EngineConnection): Promise<void> {
  const at = engine.engine
  if (at?.kind !== 'terminal') return
  await engine.invoke(RPC_CHANNELS.terminalProgram.HAND_OVER, true).catch(() => {})
  engine.close()
  for (let i = 0; i < 100 && isAlive(at.pid); i++) await new Promise((done) => { setTimeout(done, 50) })
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function activeWorkspace(configDir: string): string | null {
  try {
    const { activeWorkspaceId } = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8')) as { activeWorkspaceId?: unknown }
    return typeof activeWorkspaceId === 'string' ? activeWorkspaceId : null
  } catch {
    return null
  }
}
