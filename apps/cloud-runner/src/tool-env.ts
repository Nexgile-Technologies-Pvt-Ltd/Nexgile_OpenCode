/**
 * The environment the agent's commands need (RUN-01 step 9), ported from the desktop main process
 * (`apps/electron/src/main/index.ts`, "Bundle CLI tools") for the runner layout, so the document tools
 * such as `resources/bin/pdf-tool` (which runs `"$NEXGILE_UV" run ... "$NEXGILE_SCRIPTS/pdf_tool.py"`)
 * work in a cloud session as on the desktop.
 *
 * `resourcesBase` is `NEXGILE_BUNDLED_ASSETS_ROOT`, the folder whose `resources/` holds the agent files and
 * the document tools' scripts: `packages/agent-resources` in a checkout (what the root `server:dev` script
 * passes, FND-05), `/app/apps/electron/dist` in RUN-02's image. The wrappers in `resources/bin` and the
 * bundled uv stayed in `apps/electron/resources` as desktop packaging, so in a checkout they come from
 * there (`toolBinBase`); a built `dist` holds both.
 * `NEXGILE_COMMANDS_ENTRY` and `NEXGILE_CLI_ENTRY` stay unset: the desktop points them at packages this
 * repository does not have.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'

export interface ToolEnvBase {
  /** `NEXGILE_BUNDLED_ASSETS_ROOT`: its `resources/scripts` holds the document tools' Python scripts. */
  resourcesBase: string
  /**
   * The folder whose `resources/bin` holds the tool wrappers and the bundled uv, and whose `vendor/bun` a
   * vendored Bun (`toolBinBase`). Defaults to `resourcesBase`.
   */
  binBase?: string
  appRoot: string
  version: string
  /** `${process.platform}-${process.arch}`, the folder of the bundled uv. */
  platformKey: string
  /** The Bun running the runner (default `process.execPath` when it is Bun); null when there is none. */
  bunRuntime?: string | null
}

/**
 * Where `resources/bin` is: `resourcesBase` when it has one (a built `dist`, RUN-02's image), else
 * `apps/electron` of the checkout, where FND-05 left `bin/` (desktop packaging) when it moved the scripts
 * and the other agent files to packages/agent-resources.
 */
export function toolBinBase(resourcesBase: string, repoRoot: string): string {
  return existsSync(join(resourcesBase, 'resources', 'bin')) ? resourcesBase : join(repoRoot, 'apps', 'electron')
}

/** How much more memory the runner's own process takes before it is cleaned (`infra/Dockerfile.runner`); read at its start, and meant for it alone. */
export const RUNNER_HEAP_GROWTH_ENV = 'BUN_JSC_smallHeapGrowthFactor'
/** Which part of its memory has to be free for what is new; with less, every cleaning looks at all of it and not at the new things alone. */
export const RUNNER_HEAP_ROOM_ENV = 'BUN_JSC_minEdenToOldGenerationRatio'
/** Variables the runner removes: the desktop's values point at packages that do not exist here, and two are for the runner alone. */
export const TOOL_ENV_UNSET = ['NEXGILE_COMMANDS_ENTRY', 'NEXGILE_CLI_ENTRY', 'NEXGILE_COMMANDS_DOC_PATH', 'NEXGILE_CLI_DOC_PATH', RUNNER_HEAP_GROWTH_ENV, RUNNER_HEAP_ROOM_ENV] as const

export function buildToolEnv(
  base: ToolEnvBase,
  env: Record<string, string | undefined>,
  warn: (binary: string, detail: string) => void = () => {},
): Record<string, string> {
  const win = base.platformKey.startsWith('win32')
  const binBase = base.binBase ?? base.resourcesBase
  const binDir = join(binBase, 'resources', 'bin')
  const uvPlatformDir = join(binDir, base.platformKey)
  const scriptsDir = join(base.resourcesBase, 'resources', 'scripts')
  const bundledUv = join(uvPlatformDir, win ? 'uv.exe' : 'uv')
  const pathValue = [binDir, uvPlatformDir, env.PATH].filter(Boolean).join(delimiter)

  const out: Record<string, string> = {
    NEXGILE_IS_PACKAGED: '0',
    NEXGILE_RESOURCES_BASE: base.resourcesBase,
    NEXGILE_RESOURCES_PATH: join(base.resourcesBase, 'resources'),
    NEXGILE_APP_ROOT: base.appRoot,
    NEXGILE_SCRIPTS: scriptsDir,
    NEXGILE_AGENT_VERSION: base.version,
    PATH: pathValue,
  }

  // uv: the bundled binary, else one on PATH (an absolute path, so `echo $NEXGILE_UV` names a real file).
  if (isExecutable(bundledUv)) {
    out.NEXGILE_UV = bundledUv
  } else {
    const onPath = Bun.which(win ? 'uv.exe' : 'uv', { PATH: env.PATH ?? '' })
    if (onPath) {
      out.NEXGILE_UV = onPath
    } else {
      out.NEXGILE_UV = 'uv'
      warn('uv', `not in ${join('resources', 'bin', base.platformKey)} and not on PATH: the document tools (pdf-tool, docx-tool, ...) will fail`)
    }
  }

  // Bun: a vendored one (packaged layout), else the Bun running the runner.
  const vendoredBun = join(binBase, 'vendor', 'bun', win ? 'bun.exe' : 'bun')
  const runtime = base.bunRuntime === undefined ? currentBun() : base.bunRuntime
  if (isExecutable(vendoredBun)) out.NEXGILE_BUN = vendoredBun
  else if (runtime && isExecutable(runtime)) out.NEXGILE_BUN = runtime
  else warn('bun', 'no vendored Bun and the runner does not run on Bun: scripts that need Bun use the one on PATH')

  if (!existsSync(scriptsDir)) {
    warn('scripts', `${join('resources', 'scripts')} is missing under NEXGILE_BUNDLED_ASSETS_ROOT (packages/agent-resources in a checkout)`)
  }
  return out
}

function currentBun(): string | null {
  return /^bun(\.exe)?$/i.test(basename(process.execPath)) ? process.execPath : null
}

function isExecutable(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * What `seedUvCache` did: `seeded` (with the time it took, and `replaced` when it swapped out a cache that
 * an older image's seed made), or why it left the cache alone.
 * - `not_configured`: `UV_CACHE_DIR` or `NEXGILE_UV_CACHE_SEED` is unset (a checkout: nothing to seed);
 * - `exists`: the cache already holds this image's seed, or holds something and the seed carries no mark;
 * - `seed_missing` / `failed`: the tools still work, but download their packages on first use.
 */
export type UvCacheSeedResult =
  | { seeded: true; ms: number; replaced?: true }
  | { seeded: false; reason: 'not_configured' | 'exists' | 'seed_missing' | 'failed'; detail?: string }

/**
 * The file in the seed that names it: a hash of the document tools' lock files, uv's version and the Python
 * the image installed (infra/Dockerfile.runner writes it). A cache that carries another one came from an
 * older image, whose packages may not be the ones this image's locks name.
 */
export const UV_SEED_MARK = '.nexgile-seed'

/**
 * The runner image's uv cache seed (RUN-02, infra/Dockerfile.runner): the document tools' Python packages
 * are cached in the image at `NEXGILE_UV_CACHE_SEED` (/opt/uv/cache), but uv opens its cache for writing
 * ("Failed to initialize cache" on a read-only one), so the image points `UV_CACHE_DIR` at the volume
 * (/data/home/.cache/uv) and the runner copies the seed there when that folder does not exist or is empty,
 * or when it holds the seed of another image (see UV_SEED_MARK; a cache only ever saves downloads, so
 * replacing it loses nothing that uv cannot fetch again, and no uv runs this early in the start).
 * `cp -a` keeps the hard links between uv's archive and its environments (a plain copy would double the
 * size). The copy goes to a sibling folder first and is renamed into place, so a start that dies halfway
 * leaves no half cache that looks complete; siblings left by such a start are removed on the next one.
 * Never fatal: without the seed the tools download their packages on first use.
 */
export function seedUvCache(
  env: Record<string, string | undefined>,
  copy: (from: string, to: string) => { ok: boolean; detail?: string } = copyPreservingLinks,
): UvCacheSeedResult {
  const cacheDir = env.UV_CACHE_DIR?.trim()
  const seedDir = env.NEXGILE_UV_CACHE_SEED?.trim()
  if (!cacheDir || !seedDir) return { seeded: false, reason: 'not_configured' }
  if (!isAbsolute(cacheDir) || !isAbsolute(seedDir)) return { seeded: false, reason: 'failed', detail: 'UV_CACHE_DIR and NEXGILE_UV_CACHE_SEED must be absolute paths' }
  if (!isDirectory(seedDir)) return { seeded: false, reason: 'seed_missing', detail: 'NEXGILE_UV_CACHE_SEED is not a folder' }

  const parent = dirname(cacheDir)
  const staging = `${basename(cacheDir)}.seeding-`
  const retired = `${basename(cacheDir)}.replaced-`
  let replace = false
  try {
    mkdirSync(parent, { recursive: true, mode: 0o700 })
    for (const entry of readdirSync(parent)) {
      if (entry.startsWith(staging) || entry.startsWith(retired)) rmSync(join(parent, entry), { recursive: true, force: true })
    }
    if (existsSync(cacheDir)) {
      if (!isDirectory(cacheDir)) return { seeded: false, reason: 'exists' }
      if (readdirSync(cacheDir).length > 0) {
        const seedMark = readMark(seedDir)
        if (!seedMark || readMark(cacheDir) === seedMark) return { seeded: false, reason: 'exists' }
        replace = true
      } else {
        rmSync(cacheDir, { recursive: true, force: true })
      }
    }
  } catch (error) {
    return { seeded: false, reason: 'failed', detail: error instanceof Error ? error.message : String(error) }
  }

  const started = performance.now()
  const target = join(parent, `${staging}${process.pid}`)
  const result = copy(seedDir, target)
  if (!result.ok) {
    rmSync(target, { recursive: true, force: true })
    return { seeded: false, reason: 'failed', ...(result.detail ? { detail: result.detail } : {}) }
  }
  const old = join(parent, `${retired}${process.pid}`)
  try {
    if (replace) renameSync(cacheDir, old)
    renameSync(target, cacheDir)
  } catch (error) {
    rmSync(target, { recursive: true, force: true })
    // Put the older cache back if it was moved aside: it still serves what it holds.
    if (replace && existsSync(old) && !existsSync(cacheDir)) {
      try { renameSync(old, cacheDir) } catch { /* left for the next start to remove */ }
    }
    return { seeded: false, reason: 'failed', detail: error instanceof Error ? error.message : String(error) }
  }
  if (replace) rmSync(old, { recursive: true, force: true })
  return { seeded: true, ms: Math.round(performance.now() - started), ...(replace ? { replaced: true as const } : {}) }
}

function readMark(dir: string): string | undefined {
  try {
    return readFileSync(join(dir, UV_SEED_MARK), 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}

/** GNU `cp -a` (the image is Debian): hard links, modes and times kept; ownership becomes the runner's. */
function copyPreservingLinks(from: string, to: string): { ok: boolean; detail?: string } {
  const run = spawnSync('cp', ['-a', from, to], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] })
  if (run.error) return { ok: false, detail: run.error.message }
  if (run.status !== 0) return { ok: false, detail: (run.stderr || `cp exited with ${run.status}`).trim().split('\n').slice(-1)[0] }
  return { ok: true }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
