/**
 * RUN-01 step 9: the environment the agent's document tools need (NEXGILE_UV, NEXGILE_SCRIPTS, PATH...),
 * and RUN-02's copy of the image's uv cache seed to the volume (seedUvCache).
 */
import { describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { REPO_ROOT } from '../config.ts'
import { buildToolEnv, seedUvCache, TOOL_ENV_UNSET, toolBinBase, UV_SEED_MARK } from '../tool-env.ts'

const KEY = `${process.platform}-${process.arch}`
// The binaries' names on this OS, as buildToolEnv looks for them
const UV = process.platform === 'win32' ? 'uv.exe' : 'uv'
const BUN = process.platform === 'win32' ? 'bun.exe' : 'bun'

function layout(opts: { uv?: boolean; vendorBun?: boolean; scripts?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tool-env-'))
  mkdirSync(join(root, 'resources', 'bin', KEY), { recursive: true })
  if (opts.scripts !== false) mkdirSync(join(root, 'resources', 'scripts'), { recursive: true })
  if (opts.uv) executable(join(root, 'resources', 'bin', KEY, UV))
  if (opts.vendorBun) executable(join(root, 'vendor', 'bun', BUN))
  return root
}

function executable(path: string) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, '#!/bin/sh\nexit 0\n')
  chmodSync(path, 0o755)
}

/** A PATH with nothing on it (no uv), so the fallback is predictable on any machine. */
function emptyPath(): string {
  return mkdtempSync(join(tmpdir(), 'empty-path-'))
}

function collect() {
  const warnings: Array<[string, string]> = []
  return { warnings, warn: (binary: string, detail: string) => warnings.push([binary, detail]) }
}

describe('buildToolEnv', () => {
  it('points every variable at the bundled assets and puts resources/bin first on PATH', () => {
    const root = layout({ uv: true })
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/app', version: '1.2.3', platformKey: KEY, bunRuntime: process.execPath }, { PATH: '/usr/bin' }, warn)
    expect(env).toMatchObject({
      NEXGILE_IS_PACKAGED: '0',
      NEXGILE_RESOURCES_BASE: root,
      NEXGILE_RESOURCES_PATH: join(root, 'resources'),
      NEXGILE_APP_ROOT: '/app',
      NEXGILE_SCRIPTS: join(root, 'resources', 'scripts'),
      NEXGILE_AGENT_VERSION: '1.2.3',
      NEXGILE_UV: join(root, 'resources', 'bin', KEY, UV),
      NEXGILE_BUN: process.execPath,
    })
    expect(env.PATH.split(delimiter)).toEqual([join(root, 'resources', 'bin'), join(root, 'resources', 'bin', KEY), '/usr/bin'])
    expect(warnings).toEqual([])
    for (const name of TOOL_ENV_UNSET) expect(env[name]).toBeUndefined()
  })

  it('uses an absolute uv from PATH when none is bundled', () => {
    const root = layout()
    const pathDir = emptyPath()
    executable(join(pathDir, UV))
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/app', version: '1', platformKey: KEY, bunRuntime: process.execPath }, { PATH: pathDir }, warn)
    expect(env.NEXGILE_UV).toBe(join(pathDir, UV))
    expect(warnings).toEqual([])
  })

  it('warns once, naming uv, when uv is neither bundled nor on PATH', () => {
    const root = layout()
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/app', version: '1', platformKey: KEY, bunRuntime: process.execPath }, { PATH: emptyPath() }, warn)
    expect(env.NEXGILE_UV).toBe('uv')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]![0]).toBe('uv')
    expect(warnings[0]![1]).toContain('document tools')
  })

  it('prefers a vendored Bun, then the runtime, and warns when there is neither', () => {
    const vendored = layout({ uv: true, vendorBun: true })
    expect(buildToolEnv({ resourcesBase: vendored, appRoot: '/a', version: '1', platformKey: KEY, bunRuntime: process.execPath }, {}).NEXGILE_BUN)
      .toBe(join(vendored, 'vendor', 'bun', BUN))

    const plain = layout({ uv: true })
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: plain, appRoot: '/a', version: '1', platformKey: KEY, bunRuntime: null }, {}, warn)
    expect(env.NEXGILE_BUN).toBeUndefined()
    expect(warnings.map(w => w[0])).toEqual(['bun'])
  })

  it('uses the Bun running the runner by default', () => {
    const env = buildToolEnv({ resourcesBase: layout({ uv: true }), appRoot: '/a', version: '1', platformKey: KEY }, {})
    expect(env.NEXGILE_BUN).toBe(process.execPath)
  })

  it('warns when resources/scripts is missing', () => {
    const { warnings, warn } = collect()
    buildToolEnv({ resourcesBase: layout({ uv: true, scripts: false }), appRoot: '/a', version: '1', platformKey: KEY, bunRuntime: process.execPath }, {}, warn)
    expect(warnings.map(w => w[0])).toEqual(['scripts'])
  })

  it('looks for uv.exe on Windows', () => {
    const root = mkdtempSync(join(tmpdir(), 'tool-env-win-'))
    executable(join(root, 'resources', 'bin', 'win32-x64', 'uv.exe'))
    mkdirSync(join(root, 'resources', 'scripts'), { recursive: true })
    const env = buildToolEnv({ resourcesBase: root, appRoot: '/a', version: '1', platformKey: 'win32-x64', bunRuntime: process.execPath }, {})
    expect(env.NEXGILE_UV).toBe(join(root, 'resources', 'bin', 'win32-x64', 'uv.exe'))
  })

  it('takes resources/bin and vendor/bun from binBase, and the scripts from resourcesBase', () => {
    const scriptsRoot = layout({ uv: false })
    const binRoot = layout({ uv: true, vendorBun: true, scripts: false })
    const { warnings, warn } = collect()
    const env = buildToolEnv(
      { resourcesBase: scriptsRoot, binBase: binRoot, appRoot: '/a', version: '1', platformKey: KEY, bunRuntime: process.execPath },
      { PATH: '/usr/bin' },
      warn,
    )
    expect(env.NEXGILE_SCRIPTS).toBe(join(scriptsRoot, 'resources', 'scripts'))
    expect(env.NEXGILE_RESOURCES_BASE).toBe(scriptsRoot)
    expect(env.NEXGILE_UV).toBe(join(binRoot, 'resources', 'bin', KEY, UV))
    expect(env.NEXGILE_BUN).toBe(join(binRoot, 'vendor', 'bun', BUN))
    expect(env.PATH.split(delimiter)).toEqual([join(binRoot, 'resources', 'bin'), join(binRoot, 'resources', 'bin', KEY), '/usr/bin'])
    expect(warnings).toEqual([])
  })

  it('toolBinBase keeps a root that has resources/bin (a built dist) and otherwise names apps/electron', () => {
    const built = layout()
    expect(toolBinBase(built, '/repo')).toBe(built)
    const agentFilesOnly = mkdtempSync(join(tmpdir(), 'tool-env-agent-'))
    mkdirSync(join(agentFilesOnly, 'resources', 'scripts'), { recursive: true })
    expect(toolBinBase(agentFilesOnly, '/repo')).toBe(join('/repo', 'apps', 'electron'))
  })

  it('finds the real document tools in this checkout: scripts in packages/agent-resources, wrappers in apps/electron (FND-05)', () => {
    const base = join(REPO_ROOT, 'packages', 'agent-resources')
    const binBase = toolBinBase(base, REPO_ROOT)
    expect(binBase).toBe(join(REPO_ROOT, 'apps', 'electron'))
    const { warnings, warn } = collect()
    const env = buildToolEnv({ resourcesBase: base, binBase, appRoot: REPO_ROOT, version: '0', platformKey: KEY, bunRuntime: process.execPath }, { PATH: process.env.PATH }, warn)
    expect(existsSync(join(env.NEXGILE_SCRIPTS, 'pdf_tool.py'))).toBe(true)
    const bin = env.PATH.split(delimiter)[0]!
    expect(bin).toBe(join(REPO_ROOT, 'apps', 'electron', 'resources', 'bin'))
    expect(existsSync(join(bin, 'pdf-tool'))).toBe(true)
    expect(warnings.map(w => w[0])).not.toContain('scripts')
  })

  it('warns about the scripts when the root is still apps/electron, where they were before FND-05', () => {
    const base = join(REPO_ROOT, 'apps', 'electron')
    const { warnings, warn } = collect()
    buildToolEnv({ resourcesBase: base, binBase: toolBinBase(base, REPO_ROOT), appRoot: REPO_ROOT, version: '0', platformKey: KEY, bunRuntime: process.execPath }, { PATH: process.env.PATH }, warn)
    const scripts = warnings.find(w => w[0] === 'scripts')
    expect(scripts?.[1]).toContain('packages/agent-resources')
  })
})

describe('seedUvCache', () => {
  /** A seed with an archive file and its hard link in an environment, as uv lays them out; the cache's parent not created yet. */
  function seedLayout() {
    const root = mkdtempSync(join(tmpdir(), 'uv-seed-'))
    const seed = join(root, 'opt', 'uv', 'cache')
    mkdirSync(join(seed, 'archive-v0', 'abc'), { recursive: true })
    mkdirSync(join(seed, 'environments-v2', 'env'), { recursive: true })
    writeFileSync(join(seed, 'archive-v0', 'abc', 'module.py'), 'print(1)\n')
    linkSync(join(seed, 'archive-v0', 'abc', 'module.py'), join(seed, 'environments-v2', 'env', 'module.py'))
    const cache = join(root, 'data', 'home', '.cache', 'uv')
    return { root, seed, cache, env: { UV_CACHE_DIR: cache, NEXGILE_UV_CACHE_SEED: seed } }
  }

  it('copies the seed when the cache folder does not exist, its parent created private', () => {
    const { cache, env } = seedLayout()
    const result = seedUvCache(env)
    expect(result.seeded).toBe(true)
    if (result.seeded) expect(result.ms).toBeGreaterThanOrEqual(0)
    expect(readFileSync(join(cache, 'archive-v0', 'abc', 'module.py'), 'utf8')).toBe('print(1)\n')
    // Windows has no POSIX file modes
    if (process.platform !== 'win32') expect(statSync(join(cache, '..')).mode & 0o777).toBe(0o700)
    expect(readdirSync(join(cache, '..'))).toEqual(['uv'])
  })

  it.skipIf(process.platform !== 'linux')('keeps hard links (GNU cp -a), so the copy is not twice the size', () => {
    const { cache, env } = seedLayout()
    expect(seedUvCache(env).seeded).toBe(true)
    const a = statSync(join(cache, 'archive-v0', 'abc', 'module.py'))
    const b = statSync(join(cache, 'environments-v2', 'env', 'module.py'))
    expect(a.ino).toBe(b.ino)
    expect(a.nlink).toBe(2)
  })

  it('copies into an empty cache folder (a volume mounted at it)', () => {
    const { cache, env } = seedLayout()
    mkdirSync(cache, { recursive: true })
    expect(seedUvCache(env).seeded).toBe(true)
    expect(existsSync(join(cache, 'archive-v0', 'abc', 'module.py'))).toBe(true)
  })

  it('leaves a cache that holds anything alone, and so a second start does not copy again', () => {
    const { cache, env } = seedLayout()
    mkdirSync(cache, { recursive: true })
    writeFileSync(join(cache, 'mine'), 'x')
    expect(seedUvCache(env)).toEqual({ seeded: false, reason: 'exists' })
    expect(readdirSync(cache)).toEqual(['mine'])

    const fresh = seedLayout()
    expect(seedUvCache(fresh.env).seeded).toBe(true)
    let copies = 0
    expect(seedUvCache(fresh.env, () => { copies++; return { ok: true } })).toEqual({ seeded: false, reason: 'exists' })
    expect(copies).toBe(0)
  })

  it('leaves a file where the cache folder should be alone', () => {
    const { cache, env } = seedLayout()
    mkdirSync(join(cache, '..'), { recursive: true })
    writeFileSync(cache, 'not a folder')
    expect(seedUvCache(env)).toEqual({ seeded: false, reason: 'exists' })
    expect(readFileSync(cache, 'utf8')).toBe('not a folder')
  })

  it('removes a half copy that an earlier start left behind, then copies', () => {
    const { cache, env } = seedLayout()
    const stale = join(cache, '..', 'uv.seeding-99999')
    mkdirSync(join(stale, 'archive-v0'), { recursive: true })
    expect(seedUvCache(env).seeded).toBe(true)
    expect(readdirSync(join(cache, '..'))).toEqual(['uv'])
  })

  it('a copy that fails leaves nothing that looks like a cache', () => {
    const { cache, env } = seedLayout()
    const result = seedUvCache(env, (_from, to) => {
      mkdirSync(join(to, 'archive-v0'), { recursive: true })
      return { ok: false, detail: 'No space left on device' }
    })
    expect(result).toEqual({ seeded: false, reason: 'failed', detail: 'No space left on device' })
    expect(existsSync(cache)).toBe(false)
    expect(readdirSync(join(cache, '..'))).toEqual([])
  })

  it('a cache that appears while copying is kept, and the copy removed', () => {
    const { cache, env } = seedLayout()
    const result = seedUvCache(env, (_from, to) => {
      mkdirSync(to, { recursive: true })
      writeFileSync(join(to, 'copied'), 'x')
      mkdirSync(cache, { recursive: true })
      writeFileSync(join(cache, 'other'), 'y')
      return { ok: true }
    })
    expect(result.seeded).toBe(false)
    if (!result.seeded) expect(result.reason).toBe('failed')
    expect(readdirSync(cache)).toEqual(['other'])
    expect(readdirSync(join(cache, '..'))).toEqual(['uv'])
  })

  it('does nothing unless both variables are set, and needs absolute paths', () => {
    const { seed, cache } = seedLayout()
    expect(seedUvCache({})).toEqual({ seeded: false, reason: 'not_configured' })
    expect(seedUvCache({ UV_CACHE_DIR: cache })).toEqual({ seeded: false, reason: 'not_configured' })
    expect(seedUvCache({ NEXGILE_UV_CACHE_SEED: seed, UV_CACHE_DIR: '  ' })).toEqual({ seeded: false, reason: 'not_configured' })
    const relative = seedUvCache({ UV_CACHE_DIR: 'cache/uv', NEXGILE_UV_CACHE_SEED: seed })
    expect(relative).toEqual({ seeded: false, reason: 'failed', detail: 'UV_CACHE_DIR and NEXGILE_UV_CACHE_SEED must be absolute paths' })
    expect(existsSync('cache')).toBe(false)
  })

  it('a cache with this seed\'s mark is left alone; one with another image\'s mark, or none, is replaced', () => {
    const { seed, cache, env } = seedLayout()
    writeFileSync(join(seed, UV_SEED_MARK), 'image-2\n')
    expect(seedUvCache(env)).toMatchObject({ seeded: true })
    expect(readFileSync(join(cache, UV_SEED_MARK), 'utf8')).toBe('image-2\n')
    writeFileSync(join(cache, 'downloaded-later'), 'x')
    expect(seedUvCache(env)).toEqual({ seeded: false, reason: 'exists' })
    expect(existsSync(join(cache, 'downloaded-later'))).toBe(true)

    // The next image's seed: the older cache goes, the new one comes in whole.
    writeFileSync(join(seed, UV_SEED_MARK), 'image-3\n')
    writeFileSync(join(seed, 'archive-v0', 'abc', 'new.py'), 'print(3)\n')
    const result = seedUvCache(env)
    expect(result).toMatchObject({ seeded: true, replaced: true })
    expect(readFileSync(join(cache, UV_SEED_MARK), 'utf8')).toBe('image-3\n')
    expect(existsSync(join(cache, 'downloaded-later'))).toBe(false)
    expect(existsSync(join(cache, 'archive-v0', 'abc', 'new.py'))).toBe(true)
    expect(readdirSync(join(cache, '..'))).toEqual(['uv'])

    // A cache with no mark at all (made by an image before marks, or by hand) is replaced too.
    rmSync(join(cache, UV_SEED_MARK))
    expect(seedUvCache(env)).toMatchObject({ seeded: true, replaced: true })
    expect(readFileSync(join(cache, UV_SEED_MARK), 'utf8')).toBe('image-3\n')
  })

  it('a swap that fails keeps the older cache, and a start after a crash removes what was left aside', () => {
    const { seed, cache, env } = seedLayout()
    writeFileSync(join(seed, UV_SEED_MARK), 'new')
    mkdirSync(cache, { recursive: true })
    writeFileSync(join(cache, UV_SEED_MARK), 'old')
    writeFileSync(join(cache, 'kept'), 'x')
    // Something in the way of moving the older cache aside makes the swap fail.
    const inTheWay = join(cache, '..', `uv.replaced-${process.pid}`)
    const result = seedUvCache(env, (from, to) => {
      mkdirSync(join(inTheWay, 'busy'), { recursive: true })
      mkdirSync(join(to, 'archive-v0'), { recursive: true })
      return { ok: true }
    })
    expect(result).toMatchObject({ seeded: false, reason: 'failed' })
    expect(readdirSync(cache).sort()).toEqual([UV_SEED_MARK, 'kept'])
    expect(readdirSync(join(cache, '..')).sort()).toEqual(['uv', `uv.replaced-${process.pid}`])
    // The next start clears the leftover and swaps.
    expect(seedUvCache(env)).toMatchObject({ seeded: true, replaced: true })
    expect(readdirSync(join(cache, '..'))).toEqual(['uv'])
    expect(existsSync(join(cache, 'kept'))).toBe(false)
  })

  it('reports a seed that is not there (an image built without it)', () => {
    const { root, cache } = seedLayout()
    expect(seedUvCache({ UV_CACHE_DIR: cache, NEXGILE_UV_CACHE_SEED: join(root, 'missing') }))
      .toEqual({ seeded: false, reason: 'seed_missing', detail: 'NEXGILE_UV_CACHE_SEED is not a folder' })
    expect(existsSync(join(cache, '..'))).toBe(false)
  })

  it('reports a cache parent that cannot be created', () => {
    const { root, env } = seedLayout()
    writeFileSync(join(root, 'data'), 'a file where the volume should be')
    const result = seedUvCache(env)
    expect(result.seeded).toBe(false)
    if (!result.seeded) expect(result.reason).toBe('failed')
  })
})
