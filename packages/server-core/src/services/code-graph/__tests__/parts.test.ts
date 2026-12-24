/** The small parts of the code graph service: folders, limits, runtime. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { spawnSync } from 'node:child_process'
import { checkoutOf, graphFolderOf, isUnsafeRoot, storeName } from '../folders.ts'
import { buildLimits, cgroupFreeMb, cgroupLimitMb, desktopLimits, MAX_BUILD_MB, runnerLimits } from '../limits.ts'
import { helperEnv, resolveCodeGraphRuntime } from '../runtime.ts'

describe('graph folders', () => {
  let dir: string
  const git = (cwd: string, ...args: string[]) => {
    const run = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
    if (run.status !== 0) throw new Error(run.stderr)
  }
  beforeAll(() => {
    // As folders.ts does: on Windows only `native` turns a short name (RUNNER~1) into the long one
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'graph-folders-')))
    mkdirSync(join(dir, 'repo', 'src', 'deep'), { recursive: true })
    writeFileSync(join(dir, 'repo', 'a.ts'), '')
    git(join(dir, 'repo'), 'init', '-q')
    git(join(dir, 'repo'), 'add', '.')
    git(join(dir, 'repo'), 'commit', '-qm', 'one')
    git(join(dir, 'repo'), 'worktree', 'add', '-q', '--detach', join(dir, 'worktree'))
    mkdirSync(join(dir, 'plain'))
    mkdirSync(join(dir, 'submodule'))
    writeFileSync(join(dir, 'submodule', '.git'), 'gitdir: ../repo/.git/modules/submodule\n')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('uses the top of the checkout for a folder inside it', () => {
    expect(graphFolderOf(join(dir, 'repo', 'src', 'deep'))).toEqual({ root: join(dir, 'repo'), view: join(dir, 'repo') })
  })
  it('shares the main checkout\'s graph with a worktree, and reads the worktree\'s own files', () => {
    expect(graphFolderOf(join(dir, 'worktree'))).toEqual({ root: join(dir, 'repo'), view: join(dir, 'worktree') })
  })
  it('gives a submodule and a folder without Git a graph of their own', () => {
    expect(checkoutOf(join(dir, 'submodule'))).toEqual({ top: join(dir, 'submodule'), main: join(dir, 'submodule') })
    // A temporary folder can be inside a checkout on a developer's machine: then that one is the answer
    if (!checkoutOf(dir)) expect(graphFolderOf(join(dir, 'plain'))).toEqual({ root: join(dir, 'plain'), view: join(dir, 'plain') })
  })
  it.skipIf(process.platform === 'win32')('knows a folder by its real path', () => {
    symlinkSync(join(dir, 'repo'), join(dir, 'link'))
    expect(graphFolderOf(join(dir, 'link', 'src'))?.root).toBe(join(dir, 'repo'))
  })
  it('refuses the home folder, what holds it, a drive\'s root and a folder that is not there', () => {
    expect(isUnsafeRoot(homedir())).toBe(true)
    expect(isUnsafeRoot(join(homedir(), '..'))).toBe(true)
    expect(isUnsafeRoot(parse(homedir()).root)).toBe(true)
    expect(isUnsafeRoot(join(dir, 'repo'))).toBe(false)
    expect(graphFolderOf(join(dir, 'missing'))).toBeNull()
  })
  it('names a store after its folder, one for each path', () => {
    expect(storeName('/a/My App')).toMatch(/^My-App-[0-9a-f]{16}$/)
    expect(storeName('/a/app')).not.toBe(storeName('/b/app'))
    expect(storeName('/a/..')).toMatch(/^project-/)
  })
})

describe('build limits', () => {
  it('starts nothing below the engine\'s own need', () => {
    expect(buildLimits(600, 4)).toBeNull()
    expect(buildLimits(Number.NaN, 4)).toBeNull()
  })
  it('parses with one worker and leaves the flows out on a small machine', () => {
    expect(buildLimits(1500, 4)).toMatchObject({ maxRssMb: 1500, maxFiles: 3500, env: { NXGRAPH_PARSE_WORKERS: '1', NXGRAPH_NO_PARALLEL_RESOLVE: '1', NXGRAPH_FLOWS: '0' } })
  })
  it('takes a repository of 16,000 small files where 4.5 GB are free for it, and not on a medium workspace', () => {
    // measured: 15,983 files of a large Java system in 4.4 GB, with one worker
    expect(buildLimits(7300, 4)!.maxFiles).toBeGreaterThan(16_000)
    expect(desktopLimits(16 * 1024, 8)!.maxFiles).toBeGreaterThan(16_000)
    // and 9,569 files that need 4.5 GB are refused at once where 3.2 GB are free
    expect(buildLimits(3200, 2)!.maxFiles).toBeLessThan(9_569)
  })
  it('uses half the cores, four at most, on a large one', () => {
    const limits = buildLimits(6000, 16)!
    expect(limits.env.NXGRAPH_PARSE_WORKERS).toBe('4')
    expect(limits.env.NXGRAPH_FLOWS).toBeUndefined()
    expect(buildLimits(6000, 2)!.env.NXGRAPH_PARSE_WORKERS).toBe('1')
    expect(buildLimits(100_000, 64)!.maxRssMb).toBe(MAX_BUILD_MB)
  })
  it('takes about a third of a desktop\'s memory', () => {
    expect(desktopLimits(16 * 1024, 8)!.maxRssMb).toBe(5734)
    expect(desktopLimits(1024, 2)).toBeNull()
  })
  it('reads what the runner\'s cgroup has free, without the file cache, and keeps a reserve', () => {
    const files: Record<string, string> = { 'memory.max': `${2048 * 1024 ** 2}\n`, 'memory.current': `${1000 * 1024 ** 2}\n`, 'memory.stat': `anon 1\ninactive_file ${400 * 1024 ** 2}\n` }
    const read = (path: string) => files[path.split('/').at(-1)!] ?? (() => { throw new Error('none') })()
    expect(cgroupFreeMb('/cg', read)).toBe(1448)
    // files that were read twice are cache as well, but for those of the programs that run
    files['memory.stat'] = `anon 1\nfile_mapped ${100 * 1024 ** 2}\ninactive_file ${400 * 1024 ** 2}\nactive_file ${300 * 1024 ** 2}\nworkingset_refault_file 7\n`
    expect(cgroupFreeMb('/cg', read)).toBe(1648)
    expect(runnerLimits(1448, 1)!.maxRssMb).toBe(1064)
    expect(runnerLimits(900, 1)).toBeNull()
    expect(cgroupFreeMb('/cg', path => (path.endsWith('memory.max') ? 'max' : '1'))).toBeNull()
    expect(cgroupLimitMb('/cg', read)).toBe(2048)
    expect(cgroupLimitMb('/cg', path => (path.endsWith('memory.max') ? 'max' : '1'))).toBeNull()
  })
  it('reads the names of cgroup v1 too, whose "no limit" is a number', () => {
    const files: Record<string, string> = { '/cg/memory/memory.limit_in_bytes': `${2048 * 1024 ** 2}\n`, '/cg/memory/memory.usage_in_bytes': `${1000 * 1024 ** 2}\n`, '/cg/memory/memory.stat': `cache 1\ninactive_file 5\ntotal_inactive_file ${400 * 1024 ** 2}\n` }
    const read = (path: string) => files[path] ?? (() => { throw new Error('none') })()
    expect([cgroupFreeMb('/cg', read), cgroupLimitMb('/cg', read)]).toEqual([1448, 2048])
    files['/cg/memory/memory.stat'] += `mapped_file 9\nactive_file 9\ntotal_mapped_file ${100 * 1024 ** 2}\ntotal_active_file ${300 * 1024 ** 2}\n`
    expect(cgroupFreeMb('/cg', read)).toBe(1648)
    files['/cg/memory/memory.limit_in_bytes'] = '9223372036854771712\n'
    expect([cgroupFreeMb('/cg', read), cgroupLimitMb('/cg', read)]).toEqual([null, null])
    expect(cgroupLimitMb('/none', read)).toBeNull()
  })
})

describe('the helper\'s runtime', () => {
  const versions = (extra: Record<string, string>) => ({ ...extra }) as unknown as NodeJS.ProcessVersions
  it('is the desktop app\'s own Electron, as Node', () => {
    expect(resolveCodeGraphRuntime({ versions: versions({ electron: '45.5.0', node: '22.23.0' }), execPath: '/app/nexgile' })).toMatchObject({ ok: true, runtime: { command: '/app/nexgile', env: { ELECTRON_RUN_AS_NODE: '1' } } })
  })
  it('is a Node the engine runs on, never an older or newer one', () => {
    const deps = (version: string | null) => ({ versions: versions({ bun: '1.4.5', node: '24.3.0' }), env: { NEXGILE_PTY_NODE: process.execPath, PATH: '' }, identify: () => version })
    expect(resolveCodeGraphRuntime(deps('v22.23.5'))).toMatchObject({ ok: true, runtime: { command: process.execPath } })
    for (const version of ['v22.4.0', 'v20.19.0', 'v25.1.0', null]) expect(resolveCodeGraphRuntime(deps(version))).toEqual({ ok: false, reason: 'node_missing' })
  })
  it('passes only what a program needs to run', () => {
    const env = helperEnv({ command: 'node', env: { ELECTRON_RUN_AS_NODE: '1' }, host: 'h' }, { PATH: '/bin', HOME: '/h', GITHUB_TOKEN: 'x', NEXGILE_SECRET: 'x', NODE_OPTIONS: '--inspect' })
    expect(env).toMatchObject({ PATH: '/bin', HOME: '/h', ELECTRON_RUN_AS_NODE: '1', GIT_CONFIG_KEY_1: 'core.fsmonitor', GIT_CONFIG_VALUE_1: 'false' })
    for (const name of ['GITHUB_TOKEN', 'NEXGILE_SECRET', 'NODE_OPTIONS']) expect(env[name]).toBeUndefined()
  })
})
