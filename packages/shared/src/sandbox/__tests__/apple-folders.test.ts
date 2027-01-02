/** MCH-11: the temp and the cache folder of Apple's own programs on a Mac, one pair for each chat. */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { appleFoldersFor, removeAbandonedAppleFolders, removeAppleFolders } from '../apple-folders.ts'
import type { SandboxBackendInfo } from '../backends.ts'
import { planClaudeSdkSandbox } from '../claude-sdk.ts'
import { SessionSandbox } from '../session-sandbox.ts'
import { normalizeSandboxSettings } from '../settings.ts'

const top = realpathSync(mkdtempSync('/tmp/nx-apple-'))
afterAll(() => rmSync(top, { recursive: true, force: true }))
let roots: string[]
beforeEach(() => {
  const user = mkdtempSync(join(top, 'user-'))
  roots = [join(user, 'T'), join(user, 'C')]
  for (const root of roots) mkdirSync(root)
})
const names = () => roots.map(root => readdirSync(root).sort())

describe('the pair of a sandbox', () => {
  it('has one short name in both folders, is for this user alone, and comes back after the system removed it', () => {
    const pair = appleFoldersFor(roots, '/tmp/nxsbx-260102-olivi-aB3xYz')!
    expect(pair).toEqual({ suffix: 'nxsb-aB3xYz', paths: roots.map(root => join(root, 'nxsb-aB3xYz')) })
    for (const path of pair.paths) expect(statSync(path).mode & 0o777).toBe(0o700)
    writeFileSync(join(pair.paths[0]!, 'xcrun_db'), 'kept')
    // asked again: the same pair, with what is in it
    expect(appleFoldersFor(roots, '/tmp/nxsbx-260102-olivi-aB3xYz')).toEqual(pair)
    expect(existsSync(join(pair.paths[0]!, 'xcrun_db'))).toBe(true)
    rmSync(pair.paths[0]!, { recursive: true })
    expect(appleFoldersFor(roots, '/tmp/nxsbx-260102-olivi-aB3xYz')).toEqual(pair)
    expect(existsSync(pair.paths[0]!)).toBe(true)
  })

  it('is none where it cannot be made, or where something else lies in its place', () => {
    expect(appleFoldersFor([], '/tmp/nxsbx-s-aB3xYz')).toBeNull()
    expect(appleFoldersFor([join(top, 'not-there')], '/tmp/nxsbx-s-aB3xYz')).toBeNull()
    writeFileSync(join(roots[1]!, 'nxsb-aB3xYz'), 'a file')
    expect(appleFoldersFor(roots, '/tmp/nxsbx-s-aB3xYz')).toBeNull()
    rmSync(join(roots[1]!, 'nxsb-aB3xYz'))
    // a link would let the commands write where it leads
    const elsewhere = join(top, 'elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    symlinkSync(elsewhere, join(roots[1]!, 'nxsb-aB3xYz'))
    expect(appleFoldersFor(roots, '/tmp/nxsbx-s-aB3xYz')).toBeNull()
  })

  it('goes with its sandbox, and one whose sandbox is gone goes with the next; what belongs to others stays', () => {
    for (const base of ['/tmp/nxsbx-a-aaaaaa', '/tmp/nxsbx-b-bbbbbb', '/tmp/nxsbx-c-cccccc']) appleFoldersFor(roots, base)
    for (const name of ['com.apple.something', 'nxsb-of-another', 'nxsb-abcdefg']) mkdirSync(join(roots[0]!, name))
    removeAppleFolders(roots, '/tmp/nxsbx-a-aaaaaa')
    expect(names()).toEqual([['com.apple.something', 'nxsb-abcdefg', 'nxsb-bbbbbb', 'nxsb-cccccc', 'nxsb-of-another'], ['nxsb-bbbbbb', 'nxsb-cccccc']])
    removeAbandonedAppleFolders([...roots, join(top, 'not-there')], ['nxsbx-c-cccccc'])
    expect(names()).toEqual([['com.apple.something', 'nxsb-abcdefg', 'nxsb-cccccc', 'nxsb-of-another'], ['nxsb-cccccc']])
  })
})

describe('a chat on a Mac', () => {
  const settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
  const mac = (more: Partial<SandboxBackendInfo> = {}): SandboxBackendInfo => ({ kind: 'sandbox-exec', supportsLimitedNetwork: true, claudeSdk: { supported: true }, userFolders: roots, ...more })
  const sandboxOf = (info: SandboxBackendInfo, sessionId = '260102-apple') =>
    new SessionSandbox({ sessionId, platform: 'darwin', homeDir: join(top, 'home'), configDir: join(top, 'config'), loadSettings: () => settings, detectBackend: async () => info })
  const pairOf = (profile: string) => roots.map(root => new RegExp(`\\(subpath "(${root}/nxsb-[A-Za-z0-9]{6})"\\)`).exec(profile)?.[1])
  const forced = process.env.NEXGILE_SANDBOX_REQUIRED
  afterEach(() => { if (forced === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED; else process.env.NEXGILE_SANDBOX_REQUIRED = forced })

  it('its commands write in the two folders of the chat and not in those around them, and the system is told their name', async () => {
    const [one, other] = [sandboxOf(mac()), sandboxOf(mac(), '260102-other')]
    const plans = [await one.wrapSpawn('/usr/bin/cc', ['a.c'], top), await one.wrapSpawn('/usr/bin/git', ['status'], top), await other.wrapSpawn('/usr/bin/git', ['status'], top)]
    const pairs = plans.map(plan => pairOf(plan.args[1]!))
    for (const [i, plan] of plans.entries()) {
      expect(pairs[i]!.every(path => path !== undefined && existsSync(path))).toBe(true)
      expect(plan.env.DIRHELPER_USER_DIR_SUFFIX).toBe(basename(pairs[i]![0]!))
      for (const root of roots) expect(plan.args[1]).not.toContain(`(subpath "${root}")`)
    }
    // the next command finds what the one before it kept; another chat has folders of its own
    expect(pairs[1]).toEqual(pairs[0]!)
    expect(pairs[2]).not.toEqual(pairs[0]!)
    await one.dispose()
    expect(names()).toEqual([[basename(pairs[2]![0]!)], [basename(pairs[2]![0]!)]])
    expect(await one.appleFolders()).toBeNull()
    await other.dispose()
    expect(names()).toEqual([[], []])
  })

  it('a chat that begins removes what a killed app left, and not what belongs to a chat that runs', async () => {
    const running = sandboxOf(mac())
    await running.wrapSpawn('true', [], top)
    const [[its]] = names() as [[string]]
    for (const root of roots) mkdirSync(join(root, 'nxsb-zzzzzz'))
    const next = sandboxOf(mac(), '260102-next')
    await next.wrapSpawn('true', [], top)
    for (const there of names()) {
      expect(there).toHaveLength(2)
      expect(there).toContain(its)
      expect(there).not.toContain('nxsb-zzzzzz')
    }
    await Promise.all([running.dispose(), next.dispose()])
  })

  it('runs as before where the system names no such folders, or they cannot be made', async () => {
    for (const userFolders of [undefined, [], [join(top, 'not-there')]]) {
      const sandbox = sandboxOf(mac({ userFolders }))
      const plan = await sandbox.wrapSpawn('/usr/bin/git', ['status'], top)
      expect(plan).toMatchObject({ file: 'sandbox-exec', sandboxed: true })
      expect(plan.env).not.toHaveProperty('DIRHELPER_USER_DIR_SUFFIX')
      expect(plan.args[1]).not.toContain('nxsb-')
      await sandbox.dispose()
    }
  })

  it('the Claude program gets them on a company\'s Mac, where it has a temp folder of its own; on a person\'s own Mac its sandbox opens them by itself', async () => {
    const sandbox = sandboxOf(mac())
    const plan = () => planClaudeSdkSandbox(sandbox, [top], settings, mac())
    expect((await plan()).env).toBeUndefined()
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    const { env, sandbox: given } = await plan()
    const pair = roots.map(root => join(root, env!.DIRHELPER_USER_DIR_SUFFIX!))
    expect(pair.every(existsSync)).toBe(true)
    expect(given!.filesystem!.allowWrite).toEqual(expect.arrayContaining(pair))
    await sandbox.dispose()
  })
})
