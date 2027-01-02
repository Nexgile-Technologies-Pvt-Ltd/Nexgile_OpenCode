/**
 * RUN-10 step 4: the runner's path overrides, without a runner. `file:readUserAttachment` reads only
 * the uploads folder by its real path; the other path channels take only paths inside the workspace's
 * folders or the temporary folder. Refusals log the channel and `principal.sub`, never the path.
 * The running-runner cases are in `runner-channels.test.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, basename, join } from 'node:path'
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import type { HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import { setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { RPC_CHANNELS, type DirectoryListingResult } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { setLogWriters } from '../log.ts'
import { DISK_FULL_CHANNELS } from '../disk-watch.ts'
import { providerOverrides } from '../providers/channels.ts'
import { git, repoAt } from '../trust/__tests__/fixtures.ts'
import { setBuiltinSkillsDirForTests } from '@nexgile/shared/skills'
import { CONFIG_FILE_CHANNELS, CONFIG_FILE_REFUSED, CONFINED_PATH_CHANNELS, configFileOverride, confinedPathOverride, folderPickerOverride, insideWorkspaceFolders, CHAT_FOLDER_GONE, OUTSIDE_WORKSPACE_REFUSED, readUserAttachmentOverride, resetFolderOverride, runnerOverrides, sessionFoldersOf, UPLOADS_FOLDER, WATCHED_PATH_CHANNELS, watchedPathsOverride, WORKING_FOLDER_CHANNELS, WORKING_FOLDER_REFUSED, workingFolderOverride } from '../overrides.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

// The runner is a Linux container; these cases use symbolic links and POSIX paths.
const posix = process.platform !== 'win32'

// A layout like the runner's, outside the temporary folder (which the confinement allows) so the
// "outside" cases mean something: /var/tmp is not tmpdir() on Linux, and the runner's own folder never is.
// Its real path: on macOS /var is a link to /private/var, and the override reads a file by its real path.
const outsideTmp = existsSync('/var/tmp') && !'/var/tmp'.startsWith(tmpdir()) ? realpathSync('/var/tmp') : join(import.meta.dir, '..', '..')
const base = join(outsideTmp, `runner-overrides-${process.pid}-${Date.now()}`)
const config = join(base, 'config')
const home = join(base, 'home')
const workspace = join(base, 'workspace', '.nexgile')
const uploads = join(workspace, UPLOADS_FOLDER)
const repo = join(base, 'workspace', 'repo')
beforeAll(() => {
  if (!posix) return
  for (const dir of [config, home, join(uploads, 'sub'), repo]) mkdirSync(dir, { recursive: true })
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
    // Through a path that is not its real one (a "..", a doubled slash), core still gets the real path. As in Node,
    // `sub` must exist for `sub/..` to resolve (Bun before 1.4 also resolved it through a missing folder)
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

  it('refuses what the runner keeps in the temporary folder for itself or one person, a folder that holds it, and a link to it', async () => {
    const saved = process.env.NEXGILE_SANDBOX_REQUIRED
    const scratch = mkdtempSync(join(tmpdir(), 'overrides-closed-'))
    const own = join(scratch, '.nexgile-own')
    mkdirSync(own)
    writeFileSync(join(own, 'known.json'), '{}')
    symlinkSync(own, join(repo, 'own-link'))
    setCloudDenyList([{ path: own, pathClass: 'run', kind: 'tree' }])
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    try {
      const closed = [join(own, 'known.json'), own, scratch, join(repo, 'own-link', 'known.json'), join(own, 'new.txt')]
      for (const path of closed) expect([path, await insideWorkspaceFolders([path], allowed)]).toEqual([path, false])
      for (const path of [join(scratch, 'a.txt'), join(repo, 'README.md'), workspace]) expect([path, await insideWorkspaceFolders([path], allowed)]).toEqual([path, true])
      // A channel that reads a file never gets there
      const { core, calls } = recorder()
      const read = confinedPathOverride('file:read', { sessionManager: { getSessions: () => [] } } as never, CONFINED_PATH_CHANNELS['file:read']!)(core)
      await expect(read(ctx(null), join(own, 'known.json'))).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
      expect(calls).toEqual([])
    } finally {
      setCloudDenyList(null)
      if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = saved
      rmSync(scratch, { recursive: true, force: true })
      rmSync(join(repo, 'own-link'), { force: true })
    }
  })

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
    expect(at(RPC_CHANNELS.workbench.SEARCH_TEXT, [{ root: '/r', roots: ['/s'], paths: ['/p'], query: 'x' }])).toEqual(['/r', '/s', '/p', undefined])
    expect(at(RPC_CHANNELS.workbench.REPLACE_TEXT, [undefined])).toEqual([undefined, undefined, undefined, undefined])
    expect(at(RPC_CHANNELS.workbench.REPLACE_TEXT, [{ root: '/r', skipPaths: ['/k'] }])).toEqual(['/r', undefined, undefined, '/k'])
    expect(at(RPC_CHANNELS.sourceControl.FILE_DIFF, ['/repo', 'a.txt', false])).toEqual(['/repo'])
    expect(at(RPC_CHANNELS.sourceControl.GENERATE_COMMIT_MESSAGE, ['s1', '/repo'])).toEqual(['/repo'])
    expect(at(RPC_CHANNELS.git.CREATE_WORKTREE, ['ws', { gitDir: '/g', branch: 'b' }, ['/r1', '/r2']])).toEqual(['/g', '/r1', '/r2'])
    expect(at(RPC_CHANNELS.projects.LIBRARY_ADD_FILES, ['ws', 'p', ['/a', '/b']])).toEqual(['/a', '/b'])
    expect(at(RPC_CHANNELS.projects.LIBRARY_REPLACE, ['ws', 'p', 'lib_1', '/a'])).toEqual(['/a'])
    expect(at(RPC_CHANNELS.projects.LIBRARY_REPLACE, ['ws', 'p', 'lib_1'])).toEqual([undefined])
    expect(at(RPC_CHANNELS.projects.UPLOAD_ASSET, ['ws', 'p', { filename: 'a.md', sourcePath: '/a.md' }])).toEqual(['/a.md'])
    expect(at(RPC_CHANNELS.projects.UPLOAD_ASSET, ['ws', 'p', { filename: 'a.md', text: 'x' }])).toEqual([undefined])
    expect(at(RPC_CHANNELS.projects.CREATE, ['ws', { name: 'n' }])).toEqual([])
    expect(at(RPC_CHANNELS.projects.CREATE, ['ws', { name: 'n', assets: [{ filename: 'a', sourcePath: '/a' }, { filename: 'b', text: 'x' }] }])).toEqual(['/a', undefined])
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

  it('refuses a path outside, logs channel and sub only, and never calls core', async () => {
    const { core, calls } = recorder()
    const handler = confinedPathOverride(RPC_CHANNELS.file.READ, deps, CONFINED_PATH_CHANNELS[RPC_CHANNELS.file.READ]!)(core)
    await expect(handler(ctx(null), join(home, '.gitconfig'))).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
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

  it('waits for the chats of a runner that just started: until they are read, no folder of a chat is known', async () => {
    const sessions: unknown[] = []
    let loaded = () => {}
    const reading = new Promise<void>(resolve => { loaded = resolve })
    const starting = { sessionManager: { getSessions: () => sessions, waitForSessionsLoaded: () => reading } } as unknown as HandlerDeps
    const at = ctx('ws-unknown-to-config')
    const skills = recorder()
    const watched = recorder()
    const picked = recorder()
    const answers = Promise.all([
      confinedPathOverride(RPC_CHANNELS.skills.GET, starting, CONFINED_PATH_CHANNELS[RPC_CHANNELS.skills.GET]!)(skills.core)(at, 'ws', repo),
      watchedPathsOverride(RPC_CHANNELS.workbench.WATCH_FILES, starting)(watched.core)(at, [join(repo, 'README.md')]),
      folderPickerOverride(starting, null)(picked.core)(at, repo),
    ])
    sessions.push({ workingDirectory: repo, additionalDirectories: [], sessionFolderPath: undefined })
    loaded()
    await answers
    expect(skills.calls).toEqual([['ws', repo]])
    expect(watched.calls).toEqual([[[join(repo, 'README.md')]]])
    expect(picked.calls).toEqual([[repo]])
    expect(refusals()).toEqual([])
    // Chats that could not be read keep nobody waiting: the workspace's own folders still answer
    const broken = { sessionManager: { getSessions: () => [], waitForSessionsLoaded: () => Promise.reject(new Error('disk')) } } as unknown as HandlerDeps
    await expect(confinedPathOverride(RPC_CHANNELS.skills.GET, broken, CONFINED_PATH_CHANNELS[RPC_CHANNELS.skills.GET]!)(recorder().core)(at, 'ws', repo)).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
  })

  it('lists the Toolkit without the folder of an open chat whose folder is gone, a finished thread\'s', async () => {
    const gone = join(base, 'worktrees', 'thread-finished')
    const withThread = { sessionManager: { getSessions: () => [repo, gone].map(workingDirectory => ({ workingDirectory, additionalDirectories: [], sessionFolderPath: undefined })) } } as unknown as HandlerDeps
    const call = async (channel: string, ...args: unknown[]) => {
      const { core, calls } = recorder()
      await confinedPathOverride(channel, withThread, CONFINED_PATH_CHANNELS[channel]!)(core)(ctx('ws-unknown-to-config'), ...args)
      return calls[0]
    }
    expect(await call(RPC_CHANNELS.skills.GET_SETTINGS, 'ws', gone)).toEqual(['ws', undefined])
    expect(await call(RPC_CHANNELS.modes.LIST, 'ws', gone)).toEqual(['ws', undefined])
    expect(await call(RPC_CHANNELS.plugins.COMMANDS_LIST, 'ws', gone)).toEqual(['ws', undefined])
    expect(await call(RPC_CHANNELS.skills.CREATE, 'ws', { name: 'x', location: 'workspace', workingDirectory: gone })).toEqual(['ws', { name: 'x', location: 'workspace' }])
    // A folder that is there is passed on; one that no chat works in stays refused
    expect(await call(RPC_CHANNELS.skills.GET_SETTINGS, 'ws', repo)).toEqual(['ws', repo])
    await expect(call(RPC_CHANNELS.skills.GET_SETTINGS, 'ws', join(base, 'worktrees', 'thread-other'))).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
    // What works in the folder itself is refused with the reason, not as if the chat's folder were a foreign one
    await expect(call(RPC_CHANNELS.workbench.READ_TEXT_FILE, join(gone, 'README.md'))).rejects.toThrow(CHAT_FOLDER_GONE)
    await expect(call(RPC_CHANNELS.sourceControl.STATUS, gone)).rejects.toThrow(CHAT_FOLDER_GONE)
    await expect(call(RPC_CHANNELS.sourceControl.STATUS, join(gone, '..', 'thread-other'))).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
  })

  it('opens the global skills, commands and agents and the organisation\'s skills that Settings lists, in the editor alone (#1113)', async () => {
    const configDir = process.env.NEXGILE_CONFIG_DIR
    const config = join(base, 'config')
    process.env.NEXGILE_CONFIG_DIR = config
    setBuiltinSkillsDirForTests(join(base, 'app', 'builtin-skills'))
    try {
      const own = [join(config, 'skills', 'night-shift', 'SKILL.md'), join(config, 'skills-debug', 'x', 'SKILL.md'), join(config, 'commands', 'hello.md'), join(config, 'agents', 'reader.md')]
      const readOnly = [join(config, 'org-skills', 'library-1', 'checkouts', 'abc', 'depot-words', 'SKILL.md'), join(base, 'app', 'builtin-skills', 'code-graph', 'SKILL.md')]
      for (const path of [...own, ...readOnly]) mkdirSync(dirname(path), { recursive: true })
      const refused = async (channel: string, path: string) => {
        const handler = confinedPathOverride(channel, deps, CONFINED_PATH_CHANNELS[channel]!)(recorder().core)
        return handler(ctx(null), path).then(() => false, () => true)
      }
      const { READ_TEXT_FILE: read, WRITE_TEXT_FILE: write } = RPC_CHANNELS.workbench
      for (const path of own) expect([path, await refused(read, path), await refused(write, path), await refused(RPC_CHANNELS.file.READ, path)]).toEqual([path, false, false, true])
      for (const path of readOnly) expect([path, await refused(read, path), await refused(write, path)]).toEqual([path, false, true])
      // The rest of the config folder stays closed: its sign-ins, settings and connections
      for (const name of ['credentials.enc', 'config.json', 'skills/../credentials.enc']) expect(await refused(read, `${config}/${name}`)).toBe(true)
    } finally {
      setBuiltinSkillsDirForTests(undefined)
      if (configDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
      else process.env.NEXGILE_CONFIG_DIR = configDir
    }
  })
})

describe.skipIf(!posix)('what a page watches', () => {
  const deps = { sessionManager: { getSessions: () => [{ workingDirectory: repo, additionalDirectories: [], sessionFolderPath: undefined }] } } as unknown as HandlerDeps

  it('leaves out what lies outside the workspace and watches the rest: one refused tab does not stop the news of the others', async () => {
    const calls: unknown[][] = []
    const core: HandlerFn = async (_ctx, ...args) => { calls.push(args) }
    const watch = watchedPathsOverride(RPC_CHANNELS.workbench.WATCH_FILES, deps)(core)
    await watch(ctx('ws-unknown-to-config'), [join(home, '.gitconfig'), join(repo, 'README.md'), 42, 'relative.txt'])
    await watch(ctx('ws-unknown-to-config'), undefined)
    expect(calls).toEqual([[[join(repo, 'README.md')]], [[]]])
  })
})

describe.skipIf(!posix)('the folder picker', () => {
  const root = join(base, 'workspace')
  const failed = join(root, 'team', 'checkout-failed')
  const deps = {
    sessionManager: { getSessions: () => [repo, join(root, 'team', 'old system'), failed].map(workingDirectory => ({ workingDirectory, additionalDirectories: [], sessionFolderPath: undefined })) },
  } as unknown as HandlerDeps
  beforeAll(() => mkdirSync(join(root, 'team', 'old system', 'src'), { recursive: true }))
  const picker = () => {
    const { core, calls } = recorder()
    const list = folderPickerOverride(deps, root)(core)
    return { calls, list: (path: unknown) => list(ctx('ws-unknown-to-config'), path) as Promise<DirectoryListingResult> }
  }

  it('starts at the repositories of the workspace, not in the home folder of the runner', async () => {
    const { list, calls } = picker()
    const start = await list('~')
    expect(start.currentPath).toBe(root)
    expect(start.entries).toEqual([
      { name: 'repo', path: repo, isSymlink: false },
      { name: 'team', path: join(root, 'team'), isSymlink: false, onTheWay: true },
    ])
    expect(start.onTheWay).toBe(true)
    expect(calls).toHaveLength(0)
    await expect(list(home)).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
  })

  it('starts in the repository when the workspace has one: the folder above it would be refused', async () => {
    const one = { sessionManager: { getSessions: () => [{ workingDirectory: join(root, 'team', 'old system'), additionalDirectories: [], sessionFolderPath: undefined }] } } as unknown as HandlerDeps
    const { core, calls } = recorder()
    await folderPickerOverride(one, root)(core)(ctx('ws-unknown-to-config'), '~')
    expect(calls).toEqual([[join(root, 'team', 'old system')]])
  })

  it('leads from one repository up and into another, and names nothing else on the way', async () => {
    const { list, calls } = picker()
    await list(join(repo, 'docs'))
    expect(calls).toEqual([[join(repo, 'docs')]])
    const above = await list(base)
    expect(above.entries.map(entry => entry.name)).toEqual(['workspace'])
    expect(above.breadcrumbs.at(-1)).toEqual({ name: basename(base), path: base })
    // The repository whose checkout failed has no folder
    expect((await list(join(root, 'team'))).entries.map(entry => entry.name)).toEqual(['old system'])
    const top = await list('/')
    expect(top.parentPath).toBeNull()
    expect(top.breadcrumbs).toEqual([{ name: '/', path: '/' }])
    expect(top.entries).toHaveLength(1)
  })

  it('refuses every other folder, one beside a repository too', async () => {
    const { list, calls } = picker()
    for (const path of [config, join(root, 'team', 'other'), 'relative', 42]) await expect(list(path)).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
    expect(calls).toHaveLength(0)
  })
})

describe('runnerOverrides', () => {
  const deps = { sessionManager: { getSessions: () => [] } } as unknown as HandlerDeps

  it('covers file:readUserAttachment, every confined channel, the watched ones, the channels refused while the disk is full, Stop and delete, every working folder channel, trust:add and trust:remove, the providers\', Settings > Browser\'s and the source sign-in\'s', () => {
    const expected = new Set([
      RPC_CHANNELS.file.READ_USER_ATTACHMENT,
      ...Object.keys(CONFINED_PATH_CHANNELS),
      ...WATCHED_PATH_CHANNELS,
      // The folder picker's own way to the workspace's folders
      RPC_CHANNELS.fs.LIST_DIRECTORY,
      ...DISK_FULL_CHANNELS,
      RPC_CHANNELS.sessions.CANCEL,
      RPC_CHANNELS.sessions.DELETE,
      ...Object.keys(WORKING_FOLDER_CHANNELS),
      RPC_CHANNELS.trust.ADD,
      RPC_CHANNELS.trust.REMOVE,
      RPC_CHANNELS.trust.REFUSAL,
      // RUN-11: the address channels, connection tests, duplicate, delete and the sign-ins' start and complete
      ...Object.keys(providerOverrides()),
      // WEB-09: the settings files the app's editor opens
      ...Object.keys(CONFIG_FILE_CHANNELS),
      // RUN-18: the test accounts' limits and the browser_secret.* and browser_project_file.* events
      RPC_CHANNELS.browserSettings.SET_SECRET,
      RPC_CHANNELS.browserSettings.DELETE_SECRET,
      RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE,
      RPC_CHANNELS.browserSettings.REVOKE_PROJECT_FILE,
      // WEB-16: oauth:start's hosted-callback wrapper and the local folder check of sources:create
      RPC_CHANNELS.oauth.START,
      RPC_CHANNELS.sources.CREATE,
    ])
    expect(Object.keys(runnerOverrides(deps)).sort()).toEqual([...expected].sort())
  })

  it('matches the table: a channel has an override exactly when its note says "(runner override)"', () => {
    const noted = Object.entries(CLOUD_CHANNELS).filter(([, e]) => e.note.includes('(runner override)')).map(([c]) => c).sort()
    expect(noted).toEqual(Object.keys(runnerOverrides(deps)).sort())
    for (const channel of noted) expect(CLOUD_CHANNELS[channel]!.host).toBe('runner')
  })
})

describe.skipIf(!posix)('settings files for the app\'s editor (WEB-09)', () => {
  // The workspace's folder here is `repo`, a session's working folder
  const deps = { sessionManager: { getSessions: () => [{ workingDirectory: repo, additionalDirectories: [], sessionFolderPath: undefined }] } } as unknown as HandlerDeps
  const chain = (channel: string, answer: unknown) => {
    const calls: unknown[][] = []
    const core: HandlerFn = async (_ctx, ...args) => {
      calls.push(args)
      return answer
    }
    return { handler: runnerOverrides(deps)[channel]!(core), calls }
  }
  const inside = join(repo, '.nexgile', 'mcp.json')

  it('opens the workspace\'s and a folder\'s files: core makes them, and their path comes back as core gave it', async () => {
    const mcp = chain(RPC_CHANNELS.mcpConfig.OPEN_FILE, inside)
    expect(await mcp.handler(ctx(), 'ws-1', 'workspace')).toBe(inside)
    expect(await mcp.handler(ctx(), 'ws-1', 'project', 's1')).toBe(inside)
    expect(mcp.calls).toEqual([['ws-1', 'workspace'], ['ws-1', 'project', 's1']])
    const hooks = chain(RPC_CHANNELS.hooks.OPEN_FILE, { path: join(repo, '.nexgile', 'hooks.json'), created: true })
    expect(await hooks.handler(ctx(), 'ws-1', 'project', repo)).toEqual({ path: join(repo, '.nexgile', 'hooks.json'), created: true })
    const modes = chain(RPC_CHANNELS.modes.OPEN_CONFIG, join(repo, '.nexgile', 'modes.yaml'))
    expect(await modes.handler(ctx(), 'ws-1', repo, 'project')).toBe(join(repo, '.nexgile', 'modes.yaml'))
    const rules = chain(RPC_CHANNELS.modes.OPEN_RULES_FILE, join(repo, '.nexgile', 'rules-code', 'rules.md'))
    expect(await rules.handler(ctx(), 'ws-1', repo, 'code', 'project')).toBe(join(repo, '.nexgile', 'rules-code', 'rules.md'))
    expect(refusals()).toEqual([])
  })

  it('refuses the person\'s own files (user, global, or any other scope) before core makes anything', async () => {
    const cases: Array<[string, unknown[]]> = [
      [RPC_CHANNELS.mcpConfig.OPEN_FILE, ['ws-1', 'user']],
      [RPC_CHANNELS.mcpConfig.OPEN_FILE, ['ws-1', 'USER']],
      [RPC_CHANNELS.hooks.OPEN_FILE, ['ws-1', 'global', repo]],
      [RPC_CHANNELS.modes.OPEN_CONFIG, ['ws-1', repo, 'global']],
      [RPC_CHANNELS.modes.OPEN_CONFIG, ['ws-1', repo, undefined]],
      [RPC_CHANNELS.modes.OPEN_RULES_FILE, ['ws-1', repo, 'code', 'global']],
    ]
    for (const [channel, args] of cases) {
      const { handler, calls } = chain(channel, inside)
      const refused = await handler(ctx(), ...args).catch((error: unknown) => error)
      expect(refused, `${channel} ${String(args[1])}`).toMatchObject({ code: 'CAPABILITY_UNAVAILABLE', message: CONFIG_FILE_REFUSED })
      expect(calls).toHaveLength(0)
    }
    expect(refusals()).toHaveLength(cases.length)
    expect(refusals()[0]).toEqual({ channel: 'mcpConfig:openFile', sub: 'person-1' })
  })

  it('a folder outside the workspace\'s folders is refused before core (the path check runs first)', async () => {
    const hooks = chain(RPC_CHANNELS.hooks.OPEN_FILE, { path: join(home, '.nexgile', 'hooks.json'), created: true })
    await expect(hooks.handler(ctx(), 'ws-1', 'project', home)).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
    const modes = chain(RPC_CHANNELS.modes.OPEN_RULES_FILE, inside)
    await expect(modes.handler(ctx(), 'ws-1', config, null, 'project')).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
    expect(hooks.calls).toHaveLength(0)
    expect(modes.calls).toHaveLength(0)
    for (const line of lines) expect(line).not.toContain(home)
  })

  it('a path core answers outside the workspace\'s folders (or no path at all) is refused, never handed to the editor', async () => {
    for (const answer of [join(config, 'mcp.json'), { path: join(home, 'hooks.json'), created: false }, null, { created: true }, 42]) {
      const { handler, calls } = chain(RPC_CHANNELS.mcpConfig.OPEN_FILE, answer)
      await expect(handler(ctx(), 'ws-1', 'workspace')).rejects.toThrow(OUTSIDE_WORKSPACE_REFUSED)
      expect(calls).toHaveLength(1)
    }
    for (const line of lines) expect(line).not.toContain(config)
  })

  it('names only the settings file channels', () => {
    expect(() => configFileOverride(RPC_CHANNELS.file.READ, deps)).toThrow('not a settings file channel')
    expect(Object.keys(CONFIG_FILE_CHANNELS).sort()).toEqual([RPC_CHANNELS.hooks.OPEN_FILE, RPC_CHANNELS.mcpConfig.OPEN_FILE, RPC_CHANNELS.modes.OPEN_CONFIG, RPC_CHANNELS.modes.OPEN_RULES_FILE].sort())
    for (const channel of Object.keys(CONFIG_FILE_CHANNELS)) {
      expect(CLOUD_CHANNELS[channel]).toMatchObject({ host: 'runner', minRole: 'owner' })
    }
  })
})

/** A valid task.yaml (one session node), with a `cwd` when given. */
const taskYaml = (cwd?: string) => `id: t1\ntitle: T\ngoal: G\n${cwd ? `cwd: ${cwd}\n` : ''}nodes:\n  - id: a\n    prompt: p\n`

describe('working folders (RUN-03)', () => {
  const checkouts = join(base, 'workspace')
  const at = { sessionFolders: () => [] }
  const foldersOf = (channel: string, args: unknown[]) => WORKING_FOLDER_CHANNELS[channel]!(args, at)
  const call = async (channel: string, args: unknown[], root: string | null = checkouts) => {
    const { core, calls } = recorder()
    const handler = workingFolderOverride(channel, root, WORKING_FOLDER_CHANNELS[channel]!)(core)
    try {
      await handler(ctx(), ...args)
      return { refused: null as string | null, calls }
    } catch (error) {
      return { refused: (error as Error).message, calls }
    }
  }

  it('finds the folder of each channel', () => {
    expect(foldersOf(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: '/a' }])).toEqual(['/a'])
    expect(foldersOf(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: 'none' }])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: 'user_default' }])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: '  ' }])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.sessions.CREATE, ['ws'])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.sessions.COMMAND, ['s1', { type: 'updateWorkingDirectory', dir: ' /b ' }])).toEqual(['/b'])
    expect(foldersOf(RPC_CHANNELS.sessions.COMMAND, ['s1', { type: 'setAdditionalDirectories', dirs: ['/c', '/d'] }])).toEqual(['/c', '/d'])
    expect(foldersOf(RPC_CHANNELS.sessions.COMMAND, ['s1', { type: 'flag' }])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.projects.CREATE, ['ws', { name: 'p', workingDirectory: '/e' }])).toEqual(['/e'])
    expect(foldersOf(RPC_CHANNELS.projects.UPDATE, ['ws', 'p', { workingDirectory: '/f' }])).toEqual(['/f'])
    expect(foldersOf(RPC_CHANNELS.projects.UPDATE, ['ws', 'p', { workingDirectory: null }])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.workspace.SETTINGS_UPDATE, ['ws', 'workingDirectory', '/g'])).toEqual(['/g'])
    expect(foldersOf(RPC_CHANNELS.workspace.SETTINGS_UPDATE, ['ws', 'name', '/not-a-folder'])).toEqual([])
    const yaml = (cwd?: string) => taskYaml(cwd)
    expect(foldersOf(RPC_CHANNELS.tasks.CREATE, ['ws', { yaml: yaml('/h') }])).toEqual(['/h'])
    expect(foldersOf(RPC_CHANNELS.tasks.CREATE, ['ws', { yaml: yaml() }])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.tasks.CREATE, ['ws', { yaml: ': not yaml [' }])).toEqual([])
    // The chat that writes a task's plan works there, and its folder becomes one of the workspace's
    expect(foldersOf(RPC_CHANNELS.tasks.GENERATE, ['ws', { goal: 'g', cwd: '/i' }])).toEqual(['/i'])
    expect(foldersOf(RPC_CHANNELS.tasks.GENERATE, ['ws', { goal: 'g' }])).toEqual([])
    // SAG-01: an agent job's session works in the project's checkout; a project without one sends none
    expect(foldersOf(RPC_CHANNELS.specs.RUN_AGENT_JOB, ['ws', { jobId: 'j', prompt: 'p', workingDirectory: '/data/workspace/acme/app' }])).toEqual(['/data/workspace/acme/app'])
    expect(foldersOf(RPC_CHANNELS.specs.RUN_AGENT_JOB, ['ws', { jobId: 'j', prompt: 'p' }])).toEqual([])
    // SAG-09: an Ask the agent turn reads the checkouts; a project without repositories sends none
    expect(foldersOf(RPC_CHANNELS.specs.AGENT_CHAT_SEND, ['ws', { chatId: 'c', workingDirectory: '/data/workspace' }])).toEqual(['/data/workspace'])
    expect(foldersOf(RPC_CHANNELS.specs.AGENT_CHAT_SEND, ['ws', { chatId: 'c' }])).toEqual([])
    // TST-4: a test execution's session reads the checkouts (its .nexgile/browser.json); a project without any sends none
    expect(foldersOf(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, ['ws', { runId: 'r', workingDirectory: '/data/workspace' }])).toEqual(['/data/workspace'])
    expect(foldersOf(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, ['ws', { runId: 'r' }])).toEqual([])
    // #793: the test accounts file is read from the folder a test run works in
    expect(foldersOf(RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE, ['ws', { workingDirectory: '/data/workspace' }])).toEqual(['/data/workspace'])
    expect(foldersOf(RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE, ['ws', {}])).toEqual([])
    // HND-02: a work item thread's checkout; one named by its project sends none (the project's folder was checked)
    expect(foldersOf(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, ['ws', { folder: '/data/workspace/acme/shop', input: {} }])).toEqual(['/data/workspace/acme/shop'])
    expect(foldersOf(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, ['ws', { projectId: 'prj_1', input: {} }])).toEqual([])
    expect(foldersOf(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, ['ws', 'not an object'])).toEqual([])
    // DOR-1: the checkout of a thread from outside
    expect(foldersOf(RPC_CHANNELS.threads.START_OUTSIDE_THREAD, ['ws', { folder: '/data/workspace/acme/shop', task: 't' }])).toEqual(['/data/workspace/acme/shop'])
    expect(foldersOf(RPC_CHANNELS.threads.START_OUTSIDE_THREAD, ['ws', 'not an object'])).toEqual([])
  })

  it.skipIf(!posix)('takes a folder inside the checkouts folder or the temporary folder', async () => {
    for (const folder of [repo, join(checkouts, 'not-yet'), checkouts, join(tmpdir(), 'scratch')]) {
      const r = await call(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: folder }])
      expect(r.refused).toBeNull()
      expect(r.calls).toHaveLength(1)
    }
    expect((await call(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: 'none' }])).refused).toBeNull()
    const job = await call(RPC_CHANNELS.specs.RUN_AGENT_JOB, ['ws', { jobId: 'j', prompt: 'p', workingDirectory: repo }])
    expect([job.refused, job.calls.length]).toEqual([null, 1])
    expect((await call(RPC_CHANNELS.specs.RUN_AGENT_JOB, ['ws', { jobId: 'j', prompt: 'p' }])).refused).toBeNull()
    const chat = await call(RPC_CHANNELS.specs.AGENT_CHAT_SEND, ['ws', { chatId: 'c', workingDirectory: checkouts }])
    expect([chat.refused, chat.calls.length]).toEqual([null, 1])
    const testRun = await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, ['ws', { runId: 'r', workingDirectory: checkouts }])
    expect([testRun.refused, testRun.calls.length]).toEqual([null, 1])
    const accountsFile = await call(RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE, ['ws', { workingDirectory: checkouts }])
    expect([accountsFile.refused, accountsFile.calls.length]).toEqual([null, 1])
    const workItem = await call(RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, ['ws', { folder: repo, input: {} }])
    expect([workItem.refused, workItem.calls.length]).toEqual([null, 1])
    const outside = await call(RPC_CHANNELS.threads.START_OUTSIDE_THREAD, ['ws', { folder: repo, task: 't' }])
    expect([outside.refused, outside.calls.length]).toEqual([null, 1])
  })

  it.skipIf(!posix)('takes a thread\'s folder for a new chat, which is a worktree of a checkout, and nothing else in the config folder', async () => {
    const before = process.env.NEXGILE_CONFIG_DIR
    process.env.NEXGILE_CONFIG_DIR = config
    const worktrees = join(config, 'worktrees')
    const threadOf = (checkout: string, name: string) => {
      const folder = join(worktrees, name)
      git(checkout, 'worktree', 'add', '-q', '-b', name, folder)
      return folder
    }
    try {
      mkdirSync(worktrees, { recursive: true })
      const thread = threadOf(repoAt(join(checkouts, 'shop'), { 'src/a.ts': 'a\n' }), 'thread-shop-1a2b')
      // "Generate steering docs" and a spec's session start a chat in the folder of the open one
      for (const folder of [thread, join(thread, 'src')]) {
        const r = await call(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: folder }])
        expect([r.refused, r.calls.length]).toEqual([null, 1])
      }
      // The folder goes when its thread is finished: no project and no workspace works there
      const elsewhere = threadOf(repoAt(join(home, 'private'), { 'a.ts': 'a\n' }), 'thread-private-3c4d')
      mkdirSync(join(worktrees, 'plain'))
      symlinkSync(home, join(thread, 'out'))
      for (const [channel, args] of [
        [RPC_CHANNELS.projects.CREATE, ['ws', { name: 'p', workingDirectory: thread }]],
        [RPC_CHANNELS.workspace.SETTINGS_UPDATE, ['ws', 'workingDirectory', thread]],
        [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: elsewhere }]],
        [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: join(worktrees, 'plain') }]],
        [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: worktrees }]],
        [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: join(thread, 'out') }]],
        [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: join(thread, '..', '..') }]],
      ] as const) {
        const r = await call(channel, [...args])
        expect([channel, r.refused, r.calls.length]).toEqual([channel, `${WORKING_FOLDER_REFUSED} (${checkouts}) or the temporary folder`, 0])
      }
    } finally {
      if (before === undefined) delete process.env.NEXGILE_CONFIG_DIR
      else process.env.NEXGILE_CONFIG_DIR = before
    }
  })

  it.skipIf(!posix)('refuses the config folder, the home folder, /, a link out, ~, a relative path and a non-string, logging the channel only', async () => {
    const refusals = [
      [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: config }]],
      [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: '/' }]],
      [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: join(repo, 'home-link') }]],
      [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: '~' }]],
      [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: 'workspace/repo' }]],
      [RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: `${checkouts}/../config` }]],
      [RPC_CHANNELS.sessions.COMMAND, ['s1', { type: 'updateWorkingDirectory', dir: home }]],
      [RPC_CHANNELS.sessions.COMMAND, ['s1', { type: 'setAdditionalDirectories', dirs: [repo, config] }]],
      [RPC_CHANNELS.projects.CREATE, ['ws', { name: 'p', workingDirectory: home }]],
      [RPC_CHANNELS.projects.UPDATE, ['ws', 'p', { workingDirectory: config }]],
      [RPC_CHANNELS.workspace.SETTINGS_UPDATE, ['ws', 'workingDirectory', config]],
      [RPC_CHANNELS.workspace.SETTINGS_UPDATE, ['ws', 'workingDirectory', 42]],
      [RPC_CHANNELS.tasks.CREATE, ['ws', { yaml: taskYaml(config) }]],
      [RPC_CHANNELS.specs.RUN_AGENT_JOB, ['ws', { jobId: 'j', prompt: 'p', workingDirectory: config }]],
      [RPC_CHANNELS.specs.RUN_AGENT_JOB, ['ws', { jobId: 'j', prompt: 'p', workingDirectory: home }]],
      [RPC_CHANNELS.specs.AGENT_CHAT_SEND, ['ws', { chatId: 'c', workingDirectory: config }]],
      [RPC_CHANNELS.specs.AGENT_CHAT_SEND, ['ws', { chatId: 'c', workingDirectory: '/' }]],
      [RPC_CHANNELS.specs.RUN_TEST_EXECUTION, ['ws', { runId: 'r', workingDirectory: config }]],
      [RPC_CHANNELS.specs.RUN_TEST_EXECUTION, ['ws', { runId: 'r', workingDirectory: home }]],
      [RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE, ['ws', { workingDirectory: config }]],
      [RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE, ['ws', { workingDirectory: '/' }]],
      [RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, ['ws', { folder: home, input: {} }]],
      [RPC_CHANNELS.threads.START_WORK_ITEM_THREAD, ['ws', { folder: config, input: {} }]],
      [RPC_CHANNELS.threads.START_OUTSIDE_THREAD, ['ws', { folder: home, task: 't' }]],
      [RPC_CHANNELS.threads.START_OUTSIDE_THREAD, ['ws', { folder: config, task: 't' }]],
    ] as const
    for (const [channel, args] of refusals) {
      lines = []
      const r = await call(channel, [...args])
      expect(r.refused).toBe(`${WORKING_FOLDER_REFUSED} (${checkouts}) or the temporary folder`)
      expect(r.calls).toEqual([])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('rpc.path_refused')
      expect(lines[0]).toContain(`"channel":"${channel}"`)
      expect(lines[0]).not.toContain(config)
      expect(lines[0]).not.toContain(home)
    }
  })

  it.skipIf(!posix)('runnerOverrides keeps the check on sessions:create next to RUN-09\'s disk check', async () => {
    const deps = { sessionManager: { getSessions: () => [] } } as unknown as HandlerDeps
    const { core, calls } = recorder()
    const create = runnerOverrides(deps, { workspaceRoot: checkouts })[RPC_CHANNELS.sessions.CREATE]!(core)
    await expect(create(ctx(), 'ws', { workingDirectory: config })).rejects.toThrow(WORKING_FOLDER_REFUSED)
    await create(ctx(), 'ws', { workingDirectory: repo })
    expect(calls).toHaveLength(1)
  })

  it.skipIf(!posix)('Reset, which names the session\'s own folder, goes to the folder a new chat starts in; another session\'s is refused', async () => {
    const own = join(config, 'sessions', 's1')
    const deps = { sessionManager: { getSessions: () => [], getSessionPath: (id: string) => join(config, 'sessions', id) } } as unknown as HandlerDeps
    const { core, calls } = recorder()
    const command = runnerOverrides(deps, { workspaceRoot: checkouts })[RPC_CHANNELS.sessions.COMMAND]!(core)
    await command(ctx(), 's1', { type: 'updateWorkingDirectory', dir: own })
    expect(calls.at(-1)).toEqual(['s1', { type: 'updateWorkingDirectory', dir: checkouts }])
    await expect(command(ctx(), 's2', { type: 'updateWorkingDirectory', dir: own })).rejects.toThrow(WORKING_FOLDER_REFUSED)
    // The workspace's own default, when it has one, is checked like any other folder
    const chosen = (folder: string) => resetFolderOverride(deps, checkouts, () => folder)(workingFolderOverride(RPC_CHANNELS.sessions.COMMAND, checkouts, WORKING_FOLDER_CHANNELS[RPC_CHANNELS.sessions.COMMAND]!)(core))
    await chosen(repo)(ctx(), 's1', { type: 'updateWorkingDirectory', dir: own })
    expect(calls.at(-1)).toEqual(['s1', { type: 'updateWorkingDirectory', dir: repo }])
    await expect(chosen(home)(ctx(), 's1', { type: 'updateWorkingDirectory', dir: own })).rejects.toThrow(WORKING_FOLDER_REFUSED)
  })

  it.skipIf(!posix)('without a checkouts folder takes only the temporary folder', async () => {
    expect((await call(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: join(tmpdir(), 'x') }], null)).refused).toBeNull()
    expect((await call(RPC_CHANNELS.sessions.CREATE, ['ws', { workingDirectory: repo }], null)).refused).toBe(`${WORKING_FOLDER_REFUSED} or the temporary folder`)
  })
})
