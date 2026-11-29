/**
 * RUN-10 step 4: the runner's path overrides, without a runner. `file:readUserAttachment` reads only
 * the uploads folder by its real path; the other path channels take only paths inside the workspace's
 * folders or the temporary folder. Refusals log the channel and `principal.sub`, never the path.
 * The running-runner cases are in `runner-channels.test.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import type { HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { setLogWriters } from '../log.ts'
import { DISK_FULL_CHANNELS } from '../disk-watch.ts'
import { CONFINED_PATH_CHANNELS, confinedPathOverride, insideWorkspaceFolders, readUserAttachmentOverride, runnerOverrides, sessionFoldersOf, UPLOADS_FOLDER } from '../overrides.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

// The runner is a Linux container; these cases use symbolic links and POSIX paths.
const posix = process.platform !== 'win32'

// A layout like the runner's, outside the temporary folder (which the confinement allows) so the
// "outside" cases mean something: /var/tmp is not tmpdir() on Linux, and the runner's own folder never is.
const outsideTmp = existsSync('/var/tmp') && !'/var/tmp'.startsWith(tmpdir()) ? '/var/tmp' : join(import.meta.dir, '..', '..')
const base = join(outsideTmp, `runner-overrides-${process.pid}-${Date.now()}`)
const config = join(base, 'config')
const home = join(base, 'home')
const workspace = join(base, 'workspace', '.nexgile')
const uploads = join(workspace, UPLOADS_FOLDER)
const repo = join(base, 'workspace', 'repo')
beforeAll(() => {
  if (!posix) return
  for (const dir of [config, home, uploads, repo]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(config, 'credentials.enc'), 'secret-bytes')
  writeFileSync(join(home, '.gitconfig'), '[user]')
  writeFileSync(join(uploads, 'notes.txt'), 'uploaded')
  writeFileSync(join(repo, 'README.md'), '# repo')
  symlinkSync(config, join(uploads, 'config-link'))
  symlinkSync(join(config, 'credentials.enc'), join(uploads, 'creds.txt'))
  symlinkSync(home, join(repo, 'home-link'))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const ctx = (workspaceId: string | null = 'ws-1'): RequestContext => ({
  clientId: 'c1',
  workspaceId,
  webContentsId: null,
  principal: { sub: 'person-1', orgId: 'o', workspaceId: 'w', role: 'editor', name: 'P', kind: 'person', tokenId: 't' },
})

/** A core handler that records what it was given. */
function recorder() {
  const calls: unknown[][] = []
  const core: HandlerFn = async (_ctx, ...args) => {
    calls.push(args)
    return { read: args[0] }
  }
  return { core, calls }
}

const refusals = () => lines.filter(l => l.includes(' rpc.path_refused ')).map(l => JSON.parse(l.slice(l.indexOf('{'))) as Record<string, unknown>)

describe.skipIf(!posix)('file:readUserAttachment override', () => {
  const override = readUserAttachmentOverride({ workspaceRoot: id => (id === 'ws-1' ? workspace : null) })

  it('reads a file in the uploads folder by its real path', async () => {
    const { core, calls } = recorder()
    expect(await override(core)(ctx(), join(uploads, 'notes.txt'))).toEqual({ read: join(uploads, 'notes.txt') })
    // Through a path that is not its real one (a "..", a doubled slash), core still gets the real path
    expect(await override(core)(ctx(), `${uploads}//sub/../notes.txt`)).toEqual({ read: join(uploads, 'notes.txt') })
    expect(calls).toHaveLength(2)
    expect(refusals()).toHaveLength(0)
  })

  const refused: Array<[string, unknown]> = [
    ['/proc/self/environ', '/proc/self/environ'],
    ['the config folder\'s credentials', join(config, 'credentials.enc')],
    ['a link in uploads to the config folder', join(uploads, 'config-link', 'credentials.enc')],
    ['a link in uploads to a config file', join(uploads, 'creds.txt')],
    ['the home folder', join(home, '.gitconfig')],
    ['a workspace file outside uploads', join(repo, 'README.md')],
    ['the uploads folder itself', uploads],
    ['a missing file in uploads', join(uploads, 'missing.txt')],
    ['a relative path', 'notes.txt'],
    ['a path climbing out of uploads', `${uploads}/../../../config/credentials.enc`],
    ['not a string', { path: join(uploads, 'notes.txt') }],
    ['nothing', undefined],
  ]
  for (const [name, path] of refused) {
    it(`answers null for ${name}, without calling core, and logs no path`, async () => {
      const { core, calls } = recorder()
      expect(await override(core)(ctx(), path)).toBeNull()
      expect(calls).toHaveLength(0)
      expect(refusals()).toEqual([{ channel: 'file:readUserAttachment', sub: 'person-1' }])
      for (const line of lines) expect(line).not.toContain(base)
    })
  }

  it('answers null for a caller without a workspace, or with one that does not exist', async () => {
    const { core, calls } = recorder()
    expect(await override(core)(ctx(null), join(uploads, 'notes.txt'))).toBeNull()
    expect(await override(core)(ctx('ws-gone'), join(uploads, 'notes.txt'))).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('answers null when the workspace has no uploads folder yet', async () => {
    const bare = mkdtempSync(join(base, 'bare-'))
    const { core } = recorder()
    expect(await readUserAttachmentOverride({ workspaceRoot: () => bare })(core)(ctx(), join(bare, '.nexgile', 'uploads', 'x'))).toBeNull()
  })

  it('drops the result when the file was swapped for a link while core read it', async () => {
    const file = join(uploads, 'swap.txt')
    writeFileSync(file, 'first')
    const core: HandlerFn = async () => {
      rmSync(file)
      symlinkSync(join(config, 'credentials.enc'), file)
      return { content: 'secret-bytes' }
    }
    expect(await override(core)(ctx(), file)).toBeNull()
    rmSync(file)
  })
})

describe.skipIf(!posix)('insideWorkspaceFolders', () => {
  const allowed = [workspace, repo]
  const cases: Array<[string, unknown[], boolean]> = [
    ['a workspace file', [join(repo, 'README.md')], true],
    ['a file not written yet', [join(repo, 'new', 'deep', 'file.ts')], true],
    ['the workspace root itself', [workspace], true],
    ['the temporary folder', [join(tmpdir(), 'scratch.txt')], true],
    ['nothing given (an optional path)', [undefined, null], true],
    ['the home folder', [join(home, '.gitconfig')], false],
    ['~ (the runner\'s home)', ['~/.claude/settings.json'], false],
    ['~ alone', ['~'], false],
    ['the config folder', [join(config, 'credentials.enc')], false],
    ['/proc', ['/proc/self/environ'], false],
    ['a relative path', ['README.md'], false],
    ['a path climbing out', [`${repo}/../../config/credentials.enc`], false],
    ['a link inside the workspace to the home folder', [join(repo, 'home-link', '.gitconfig')], false],
    ['a file not written yet under such a link', [join(repo, 'home-link', 'new.txt')], false],
    ['one bad path among good ones', [join(repo, 'README.md'), join(config, 'credentials.enc')], false],
    ['not a string', [42], false],
    ['a folder whose name starts like an allowed one', [`${repo}-other/file`], false],
  ]
  for (const [name, paths, expected] of cases) {
    it(`${expected ? 'allows' : 'refuses'} ${name}`, async () => {
      expect(await insideWorkspaceFolders(paths, allowed)).toBe(expected)
    })
  }

  it('without workspace folders only the temporary folder is allowed', async () => {
    expect(await insideWorkspaceFolders([join(repo, 'README.md')], [])).toBe(false)
    expect(await insideWorkspaceFolders([join(tmpdir(), 'x')], [])).toBe(true)
    expect(await insideWorkspaceFolders([join(homedir(), 'x')], [])).toBe(homedir().startsWith(tmpdir()))
  })
})

describe.skipIf(!posix)('confined path channels', () => {
  const deps = { sessionManager: { getSessions: () => [] } } as unknown as HandlerDeps

  it('names where the paths are in each channel\'s arguments', () => {
    const at = (channel: string, args: unknown[]) => CONFINED_PATH_CHANNELS[channel]!(args, { sessionFolders: () => [] })
    expect(at(RPC_CHANNELS.file.READ, ['/a'])).toEqual(['/a'])
    expect(at(RPC_CHANNELS.fs.SEARCH, ['/base', 'query'])).toEqual(['/base'])
    expect(at(RPC_CHANNELS.workbench.WATCH_FILES, [['/a', '/b']])).toEqual(['/a', '/b'])
    expect(at(RPC_CHANNELS.workbench.WATCH_FOLDERS, ['/a'])).toEqual(['/a'])
    expect(at(RPC_CHANNELS.workbench.SEARCH_TEXT, [{ root: '/r', roots: ['/s'], paths: ['/p'], query: 'x' }])).toEqual(['/r', '/s', '/p'])
    expect(at(RPC_CHANNELS.workbench.REPLACE_TEXT, [undefined])).toEqual([undefined, undefined, undefined, undefined])
    expect(at(RPC_CHANNELS.workbench.REPLACE_TEXT, [{ root: '/r', skipPaths: ['/k'] }])).toEqual(['/r', undefined, undefined, '/k'])
    expect(at(RPC_CHANNELS.sourceControl.FILE_DIFF, ['/repo', 'a.txt', false])).toEqual(['/repo'])
    expect(at(RPC_CHANNELS.sourceControl.GENERATE_COMMIT_MESSAGE, ['s1', '/repo'])).toEqual(['/repo'])
    expect(at(RPC_CHANNELS.git.CREATE_WORKTREE, ['ws', { gitDir: '/g', branch: 'b' }, ['/r1', '/r2']])).toEqual(['/g', '/r1', '/r2'])
    expect(at(RPC_CHANNELS.projects.LIBRARY_ADD_FILES, ['ws', 'p', ['/a', '/b']])).toEqual(['/a', '/b'])
    expect(at(RPC_CHANNELS.artifacts.EXPORT, ['ws', { id: 'a', format: 'md', destination: 'folder', folder: '/out' }])).toEqual(['/out'])
    expect(at(RPC_CHANNELS.artifacts.EXPORT, ['ws', { id: 'a', format: 'md', destination: 'download' }])).toEqual([undefined])
    expect(at(RPC_CHANNELS.artifacts.IMPORT_SHARED, ['ws', { path: '/x.nexgile-artifact' }])).toEqual(['/x.nexgile-artifact'])
    expect(at(RPC_CHANNELS.artifacts.IMPORT_SHARED, ['ws', { base64: 'AA', fileName: 'x' }])).toEqual([undefined])
    expect(at(RPC_CHANNELS.hooks.SET_ENABLED, ['ws', 'scope', 'id', true, '/wd'])).toEqual(['/wd'])
    expect(at(RPC_CHANNELS.skills.CREATE, ['ws', { name: 'n', workingDirectory: '/wd' }])).toEqual(['/wd'])
    expect(at(RPC_CHANNELS.specs.RUN_TASKS, ['ws', 'name', { workingDirectory: '/wd' }])).toEqual(['/wd'])
    expect(at(RPC_CHANNELS.chatContext.CHECK_FILES, [{ sessionId: 's', paths: ['/a'] }])).toEqual(['/a'])
    expect(at(RPC_CHANNELS.modes.LIST, ['ws'])).toEqual([undefined])
  })

  it('reads #folder as server-core does: absolute, ~, or relative to each of the session\'s folders, else home', () => {
    const resolve = CONFINED_PATH_CHANNELS[RPC_CHANNELS.chatContext.RESOLVE]!
    const suggest = CONFINED_PATH_CHANNELS[RPC_CHANNELS.chatContext.SUGGEST]!
    const at = { sessionFolders: (id: unknown) => (id === 's1' ? ['/ws/api', '/ws/web'] : []) }
    expect(resolve([{ sessionId: 's1', provider: 'folder', argument: ' src ' }], at)).toEqual([undefined, '/ws/api/src', '/ws/web/src'])
    expect(resolve([{ sessionId: 's1', provider: 'folder', argument: '../../config' }], at)).toEqual([undefined, '/config', '/config'])
    expect(resolve([{ sessionId: 's1', provider: 'folder', argument: '/data/config' }], at)).toEqual([undefined, '/data/config'])
    expect(resolve([{ sessionId: 's1', provider: 'folder', argument: '~/.ssh' }], at)).toEqual([undefined, '~/.ssh'])
    expect(resolve([{ sessionId: 'none', provider: 'folder', argument: '.ssh' }], at)).toEqual([undefined, join(homedir(), '.ssh')])
    // Other providers' arguments are no paths
    expect(resolve([{ sessionId: 's1', provider: 'url', argument: '/etc/passwd' }], at)).toEqual([undefined])
    expect(resolve([{ sessionId: 's1', provider: 'folder' }], at)).toEqual([undefined])
    expect(resolve([null], at)).toEqual([undefined])
    // suggest: its query, relative to the composer's folder when it names one
    expect(suggest([{ provider: 'folder', workingDirectory: '/ws/api', query: 'sr' }], at)).toEqual(['/ws/api', '/ws/api/sr'])
    expect(suggest([{ sessionId: 's1', provider: 'docs', query: '/etc' }], at)).toEqual([undefined])
  })

  it('reads a session\'s folders from the session manager, its working directory first', () => {
    const folders = sessionFoldersOf({
      sessionManager: {
        getSessionWorkingDirectory: (id: string) => (id === 's1' ? '/ws/live' : undefined),
        getSessionSnapshot: (id: string) => (id === 's1' || id === 's2' ? { workingDirectory: '/ws/saved', additionalDirectories: ['/ws/more', ''] } : undefined),
      },
    } as unknown as HandlerDeps)
    expect(folders('s1')).toEqual(['/ws/live', '/ws/more'])
    expect(folders('s2')).toEqual(['/ws/saved', '/ws/more'])
    expect(folders('s3')).toEqual([])
    expect(folders(undefined)).toEqual([])
    expect(folders(42)).toEqual([])
    expect(sessionFoldersOf({ sessionManager: {} } as unknown as HandlerDeps)('s1')).toEqual([])
  })

  it('refuses a path outside with "Access denied", logs channel and sub only, and never calls core', async () => {
    const { core, calls } = recorder()
    const handler = confinedPathOverride(RPC_CHANNELS.file.READ, deps, CONFINED_PATH_CHANNELS[RPC_CHANNELS.file.READ]!)(core)
    await expect(handler(ctx(null), join(home, '.gitconfig'))).rejects.toThrow('Access denied')
    expect(calls).toHaveLength(0)
    expect(refusals()).toEqual([{ channel: 'file:read', sub: 'person-1' }])
    for (const line of lines) expect(line).not.toContain(home)
  })

  it('calls core with the same arguments for a path inside', async () => {
    const { core, calls } = recorder()
    const handler = confinedPathOverride(RPC_CHANNELS.fs.SEARCH, deps, CONFINED_PATH_CHANNELS[RPC_CHANNELS.fs.SEARCH]!)(core)
    await handler(ctx(null), join(tmpdir(), 'x'), 'needle')
    expect(calls).toEqual([[join(tmpdir(), 'x'), 'needle']])
  })

  it('takes the session folders of the caller\'s workspace as allowed', async () => {
    const withSession = { sessionManager: { getSessions: () => [{ workingDirectory: repo, additionalDirectories: [], sessionFolderPath: undefined }] } } as unknown as HandlerDeps
    const { core, calls } = recorder()
    const handler = confinedPathOverride(RPC_CHANNELS.workbench.READ_TEXT_FILE, withSession, CONFINED_PATH_CHANNELS[RPC_CHANNELS.workbench.READ_TEXT_FILE]!)(core)
    await handler(ctx('ws-unknown-to-config'), join(repo, 'README.md'))
    expect(calls).toHaveLength(1)
  })
})

describe('runnerOverrides', () => {
  const deps = { sessionManager: { getSessions: () => [] } } as unknown as HandlerDeps

  it('covers file:readUserAttachment, every confined channel, the channels refused while the disk is full and Stop and delete', () => {
    expect(Object.keys(runnerOverrides(deps)).sort()).toEqual([
      RPC_CHANNELS.file.READ_USER_ATTACHMENT,
      ...Object.keys(CONFINED_PATH_CHANNELS),
      ...DISK_FULL_CHANNELS,
      RPC_CHANNELS.sessions.CANCEL,
      RPC_CHANNELS.sessions.DELETE,
    ].sort())
  })

  it('matches the table: a channel has an override exactly when its note says "(runner override)"', () => {
    const noted = Object.entries(CLOUD_CHANNELS).filter(([, e]) => e.note.includes('(runner override)')).map(([c]) => c).sort()
    expect(noted).toEqual(Object.keys(runnerOverrides(deps)).sort())
    for (const channel of noted) expect(CLOUD_CHANNELS[channel]!.host).toBe('runner')
  })
})
