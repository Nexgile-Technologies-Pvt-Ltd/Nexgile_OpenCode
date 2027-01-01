/**
 * A person's own computer that lets the cloud use folders (CLI-7) for the browser tests: its disk, and the desktop app's `LocalFolders` as a program of its own
 * (`packages/server-core/src/local-folders/__tests__/folders-program.ts`), so that a test can end it as a computer ends that loses its power.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { APIRequestContext } from '@playwright/test'
import type { ComputerReach } from '@nexgile/platform-client'
import type { FolderReach, LocalFoldersState } from '@nexgile/shared/local-folders'
import { setFlag } from './admin.ts'
import { expect, signedInRequestContext, type TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'

const PROGRAM = fileURLToPath(new URL('../../../../packages/server-core/src/local-folders/__tests__/folders-program.ts', import.meta.url))

/** The switch for the organisation, and how far the organisation lets its people go. */
export async function letComputers(request: APIRequestContext, org: TestOrg, on: boolean, reach: ComputerReach & FolderReach = 'commands'): Promise<void> {
  await setFlag('cloud.local_folder', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.local_folder'], { timeout: 30_000 }).toBe(on)
  if (on) await platformClient(request).call('computers.saveRules', { params: { orgId: org.id }, body: { reach } })
}

/** Signed in as `email`. `files`: what is on its disk, by the path in its home folder. */
export async function ownComputer(org: TestOrg, email: string, files: Record<string, string | Buffer>) {
  const { request } = await signedInRequestContext(email)
  const { token } = await platformClient(request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: `desktop ${randomUUID()}`, scopes: ['workspaces:write'], expiresInDays: 1 } })
  await request.dispose()
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-e2e-own-computer-')))
  const at = (path: string) => join(home, path)
  const put = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(at(path)), { recursive: true })
    writeFileSync(at(path), content)
  }
  for (const [path, content] of Object.entries(files)) put(path, content)
  mkdirSync(at('app'))

  let child: ChildProcessWithoutNullStreams | null = null
  let state: LocalFoldersState | null = null
  let errors = ''
  const waiting: Array<{ resolve(did: unknown): void; reject(error: Error): void }> = []

  const start = async (): Promise<void> => {
    state = null
    const mine = spawn('bun', [PROGRAM, stack.web, home], { env: { PATH: process.env.PATH!, HOME: home, NEXGILE_CONFIG_DIR: at('app/settings'), COMPUTER_TOKEN: token, NO_PROXY: 'localhost,127.0.0.1' } })
    child = mine
    mine.stderr.on('data', (chunk: Buffer) => { errors += chunk.toString() })
    createInterface({ input: mine.stdout }).on('line', (line) => {
      const said = JSON.parse(line) as { state?: LocalFoldersState; did?: unknown; failed?: string }
      if (said.state) state = said.state
      else if (said.failed) waiting.shift()?.reject(new Error(said.failed))
      else waiting.shift()?.resolve(said.did)
    })
    mine.on('close', () => {
      for (const { reject } of waiting.splice(0)) reject(new Error(`the computer's program ended: ${errors.slice(-1_000)}`))
      if (child === mine) child = null
    })
    await expect.poll(() => state !== null, { timeout: 20_000, message: 'the program of the computer runs' }).toBe(true)
  }
  const tell = <T>(what: Record<string, unknown>) => new Promise<T>((resolve, reject) => {
    if (!child) return reject(new Error('the computer is off'))
    waiting.push({ resolve: (did) => resolve(did as T), reject })
    child.stdin.write(`${JSON.stringify(what)}\n`)
  })
  /** As when its power goes. */
  const dies = async (): Promise<void> => {
    const mine = child
    if (!mine) return
    child = null
    const gone = new Promise((resolve) => mine.once('close', resolve))
    mine.kill('SIGKILL')
    await gone
  }
  await start()
  return {
    home, put, start, dies,
    read: (path: string) => readFileSync(at(path), 'utf8'),
    state: () => state!,
    /** The person picks folders, and waits until the cloud can reach the computer. */
    share: async (folders: Array<{ path: string; write: boolean }>, more: { mayRun?: boolean; asksBeforeWrite?: boolean; hours?: number } = {}): Promise<string> => {
      const did = await tell<{ ok: boolean }>({ do: 'share', request: { organisation: { id: org.id, name: org.name }, folders: folders.map(({ path, write }) => ({ path: at(path), write })), mayRun: false, asksBeforeWrite: false, hours: 24, ...more } })
      expect(did, errors.slice(-500)).toEqual({ ok: true })
      await expect.poll(() => state?.share?.line, { timeout: 20_000 }).toBe('open')
      return state!.share!.id
    },
    /** What the person says there to each question from now on. */
    answers: (says: 'yes' | 'no' | 'nothing') => tell({ do: 'answers', says }),
    stop: () => tell({ do: 'stop' }),
    end: async (): Promise<void> => {
      await dies()
      rmSync(home, { recursive: true, force: true })
    },
  }
}
export type OwnComputer = Awaited<ReturnType<typeof ownComputer>>
