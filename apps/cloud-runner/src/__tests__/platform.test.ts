/**
 * RUN-10 steps 6 and 7: the runner's `PlatformServices` (the trash) and its host hooks.
 *
 * `trashItem`: the day folder (UTC), files and folders, name clashes, a missing item, the trash itself,
 * a folder holding the trash, another volume (copy, then remove), and the log line (name and day only).
 * The platform: `trashItem` added, the screen-only methods left out. The hooks: what is installed and
 * that every desktop hook has a row.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PlatformServices } from '@nexgile/server-core/runtime'
import { setLogWriters } from '../log.ts'
import { createCloudRunnerPlatform, createTrash, TRASH_FOLDER, trashFolderFor } from '../platform.ts'
import { installRunnerHosts, RUNNER_HOSTS } from '../hosts.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

const roots: string[] = []
function scratch(base = tmpdir()): { config: string; work: string } {
  const root = mkdtempSync(join(base, 'runner-trash-'))
  roots.push(root)
  const config = join(root, 'config')
  const work = join(root, 'work')
  mkdirSync(config)
  mkdirSync(work)
  return { config, work }
}
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }) })

const DAY = new Date('2026-11-29T23:59:30.000Z')

describe('trashFolderFor', () => {
  it('is <config>/.trash/<yyyy-mm-dd> in UTC', () => {
    expect(trashFolderFor('/data/config', DAY)).toBe(join('/data/config', '.trash', '2026-11-29'))
    // 23:59 UTC is already the next day east of UTC; the folder follows UTC
    expect(trashFolderFor('/data/config', new Date('2026-11-30T00:00:01.000Z'))).toBe(join('/data/config', '.trash', '2026-11-30'))
  })
})

describe('trashItem', () => {
  it('moves a file into the day folder, keeping its contents and name', async () => {
    const { config, work } = scratch()
    const file = join(work, 'review.yaml')
    writeFileSync(file, 'slug: review\n')
    await createTrash(config, () => DAY)(file)
    expect(existsSync(file)).toBe(false)
    const moved = join(config, TRASH_FOLDER, '2026-11-29', 'review.yaml')
    expect(readFileSync(moved, 'utf8')).toBe('slug: review\n')
  })

  it('moves a folder with what it holds', async () => {
    const { config, work } = scratch()
    const folder = join(work, 'mode-rules')
    mkdirSync(join(folder, 'nested'), { recursive: true })
    writeFileSync(join(folder, 'nested', 'a.md'), 'A')
    await createTrash(config, () => DAY)(folder)
    expect(existsSync(folder)).toBe(false)
    expect(readFileSync(join(config, TRASH_FOLDER, '2026-11-29', 'mode-rules', 'nested', 'a.md'), 'utf8')).toBe('A')
  })

  it('never overwrites: the same name again becomes "name (2).ext", then "(3)"; a name without extension too', async () => {
    const { config, work } = scratch()
    const trash = createTrash(config, () => DAY)
    for (const n of [1, 2, 3]) {
      writeFileSync(join(work, 'review.yaml'), `v${n}`)
      await trash(join(work, 'review.yaml'))
      writeFileSync(join(work, 'Makefile'), `m${n}`)
      await trash(join(work, 'Makefile'))
    }
    const day = join(config, TRASH_FOLDER, '2026-11-29')
    expect(readdirSync(day).sort()).toEqual(['Makefile', 'Makefile (2)', 'Makefile (3)', 'review (2).yaml', 'review (3).yaml', 'review.yaml'])
    expect(readFileSync(join(day, 'review.yaml'), 'utf8')).toBe('v1')
    expect(readFileSync(join(day, 'review (3).yaml'), 'utf8')).toBe('v3')
  })

  it('throws ENOENT for a missing item and creates no day folder', async () => {
    const { config, work } = scratch()
    const error = await createTrash(config, () => DAY)(join(work, 'nothing-here')).catch(e => e)
    expect((error as NodeJS.ErrnoException).code).toBe('ENOENT')
    expect(existsSync(join(config, TRASH_FOLDER))).toBe(false)
  })

  it('refuses the trash itself, anything inside it, and a folder holding it', async () => {
    const { config } = scratch()
    const trash = createTrash(config, () => DAY)
    const day = join(config, TRASH_FOLDER, '2026-11-29')
    mkdirSync(day, { recursive: true })
    writeFileSync(join(day, 'old.yaml'), 'x')
    for (const path of [join(config, TRASH_FOLDER), day, join(day, 'old.yaml'), config, join(config, '..')]) {
      await expect(trash(path)).rejects.toThrow('This item cannot be moved to the trash')
    }
    expect(readFileSync(join(day, 'old.yaml'), 'utf8')).toBe('x')
  })

  it('a relative path is taken from the working folder, as shell.trashItem does', async () => {
    const { config, work } = scratch()
    writeFileSync(join(work, 'rel.txt'), 'r')
    const cwd = process.cwd()
    process.chdir(work)
    try {
      await createTrash(config, () => DAY)('rel.txt')
    } finally {
      process.chdir(cwd)
    }
    expect(readFileSync(join(config, TRASH_FOLDER, '2026-11-29', 'rel.txt'), 'utf8')).toBe('r')
  })

  // /dev/shm is another file system here: rename fails with EXDEV and the item is copied, then removed.
  const otherVolume = existsSync('/dev/shm') && statSync('/dev/shm').dev !== statSync(tmpdir()).dev
  it.skipIf(!otherVolume)('moves an item from another volume by copying it, then removing the original', async () => {
    const { config } = scratch('/dev/shm')
    const { work } = scratch()
    const folder = join(work, 'big')
    mkdirSync(folder)
    writeFileSync(join(folder, 'a.txt'), 'A')
    writeFileSync(join(work, 'one.txt'), '1')
    const trash = createTrash(config, () => DAY)
    await trash(folder)
    await trash(join(work, 'one.txt'))
    expect(existsSync(folder)).toBe(false)
    expect(existsSync(join(work, 'one.txt'))).toBe(false)
    const day = join(config, TRASH_FOLDER, '2026-11-29')
    expect(readFileSync(join(day, 'big', 'a.txt'), 'utf8')).toBe('A')
    expect(readFileSync(join(day, 'one.txt'), 'utf8')).toBe('1')
  })

  it('logs runner.trash with the name and day, never the folder it came from', async () => {
    const { config, work } = scratch()
    writeFileSync(join(work, 'secret-project-plan.md'), 'x')
    await createTrash(config, () => DAY)(join(work, 'secret-project-plan.md'))
    const line = lines.find(l => l.includes(' runner.trash '))!
    expect(JSON.parse(line.slice(line.indexOf('{')))).toEqual({ name: 'secret-project-plan.md', day: '2026-11-29' })
    expect(line).not.toContain(work)
  })
})

describe('createCloudRunnerPlatform', () => {
  it('adds trashItem to the headless platform and leaves the screen-only methods out', async () => {
    const { config, work } = scratch()
    const base = { appVersion: '9.9.9', logger: { info() {}, warn() {}, error() {}, debug() {} } } as unknown as PlatformServices
    const platform = createCloudRunnerPlatform({ configDir: config }, { base })
    expect(platform.appVersion).toBe('9.9.9')
    for (const method of ['openPath', 'openExternal', 'showItemInFolder', 'quit', 'systemDarkMode'] as const) {
      expect(platform[method], method).toBeUndefined()
    }
    writeFileSync(join(work, 'x.yaml'), 'x')
    await platform.trashItem!(join(work, 'x.yaml'))
    expect(existsSync(join(config, TRASH_FOLDER))).toBe(true)
  })

  it('builds on the real headless platform by default', () => {
    const { config } = scratch()
    const platform = createCloudRunnerPlatform({ configDir: config }, { appVersion: '1.2.3' })
    expect(platform.appVersion).toBe('1.2.3')
    expect(typeof platform.trashItem).toBe('function')
    expect(platform.openPath).toBeUndefined()
  })
})

describe('host hooks', () => {
  it('without RUN-08\'s hooks: the no-op badge, an unfocused threads window, no keep-awake, and errors to captureError', () => {
    const seen: Array<Record<string, unknown>> = []
    const captured: Error[] = []
    const platform = { captureError: (e: Error) => captured.push(e) } as unknown as PlatformServices
    installRunnerHosts(null, platform, (hooks => { seen.push(hooks as Record<string, unknown>) }) as Parameters<typeof installRunnerHosts>[2])
    expect(seen).toHaveLength(1)
    const hooks = seen[0] as { updateBadgeCount: (n: number) => void; threadsFocus: () => unknown; keepThreadsAwake: unknown; captureException: (e: unknown) => void }
    expect(Object.keys(hooks).sort()).toEqual(['captureException', 'keepThreadsAwake', 'threadsFocus', 'updateBadgeCount'])
    expect(hooks.updateBadgeCount(3)).toBeUndefined()
    expect(hooks.threadsFocus()).toEqual({ focused: false, clientId: null })
    expect(hooks.keepThreadsAwake).toBeNull()
    hooks.captureException(new Error('boom'))
    hooks.captureException('text')
    expect(captured.map(e => e.message)).toEqual(['boom', 'text'])
  })

  it('with RUN-08\'s hooks: the activity tracker\'s session and keep-awake hooks, and the thread notifications', () => {
    const seen: Array<Record<string, unknown>> = []
    const calls: string[] = []
    const platform = { captureError: () => {} } as unknown as PlatformServices
    installRunnerHosts(null, platform, (hooks => { seen.push(hooks as Record<string, unknown>) }) as Parameters<typeof installRunnerHosts>[2], {
      onSessionStarted: () => calls.push('started'),
      onSessionStopped: () => calls.push('stopped'),
      keepThreadsAwake: on => calls.push(`awake ${on}`),
      notifyThreads: n => calls.push(`notify ${n.kind}`),
    })
    const hooks = seen[0] as { onSessionStarted: () => void; onSessionStopped: () => void; keepThreadsAwake: (on: boolean) => void; notifyThreads: (n: unknown) => void }
    expect(Object.keys(hooks).sort()).toEqual(['captureException', 'keepThreadsAwake', 'notifyThreads', 'onSessionStarted', 'onSessionStopped', 'threadsFocus', 'updateBadgeCount'])
    hooks.onSessionStarted()
    hooks.keepThreadsAwake(true)
    hooks.notifyThreads({ workspaceId: 'w', projectId: 'p', projectSlug: 's', kind: 'finished', title: 't', body: 'b' })
    hooks.onSessionStopped()
    expect(calls).toEqual(['started', 'awake true', 'notify finished', 'stopped'])
  })

  it('names every desktop hook once, each installed, not installed, or with its issue', () => {
    const names = RUNNER_HOSTS.flatMap(h => h.hook.split(', '))
    expect(new Set(names).size).toBe(names.length)
    expect(names.sort()).toEqual([
      'captureException', 'keepThreadsAwake', 'lookBack', 'memoryTidy', 'notifyThreads', 'onSessionStarted', 'onSessionStopped', 'outsideThreadChanged', 'outsideThreadsOff', 'platformAddress', 'setArtifactRenderChecker',
      'setArtifactThumbnailer', 'setArtifactVisualExporter', 'setArtifactWebHost', 'setBrowserPaneFnsOverride', 'setBrowserPaneManager',
      'setChromeBrowserBridge', 'setComputerUseHost', 'setDevServerHost', 'setOsSecretProtector', 'setPageThumbnailer', 'setPhoneToolHost', 'setProjectFolderResolver',
      'stackedPullRequests', 'taskEventSeen', 'taskFullChanged', 'taskLimitReached', 'taskLimitsSet', 'taskRunChanged', 'threadWaitOver', 'threadsFocus', 'updateBadgeCount', 'workItemThreadChanged', 'workItemThreadStepsChanged', 'workItemThreadTried', 'workstreamGoals', 'workstreamTold',
    ])
    for (const h of RUNNER_HOSTS) expect(h.runner).toMatch(/^(installed|not installed|RUN-\d{2})$/)
  })

  it('the README lists the same rows', () => {
    const readme = readFileSync(join(import.meta.dir, '..', '..', 'README.md'), 'utf8')
    for (const h of RUNNER_HOSTS) expect(readme, `README.md lacks the host row for ${h.hook}`).toContain(`| \`${h.hook.split(', ').join('`, `')}\` | ${h.runner} |`)
  })
})
