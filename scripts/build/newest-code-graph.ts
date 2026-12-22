/**
 * The newest published version of our CodeGraph engine (NxGraph), for a build that ships it: the desktop app
 * (scripts/build.ts) and the runner image (infra/runner/build-image.sh, .github/workflows/cloud-deploy.yml).
 *
 *   bun run code-graph:latest              # takes it, installs it and runs the engine's tests
 *   bun run code-graph:latest --required   # for a build that ships: stops when GitHub Packages cannot be asked
 *   bun run code-graph:latest --print      # only says which version it would take
 *
 * It runs before anything is bundled, because the app holds the engine's version. A version that fails the engine's
 * tests stops the build, and the version the repository held is put back.
 *
 * Reading GitHub Packages takes a token (scripts/vendor-code-graph.ts). Without one a build that does not ship goes on
 * with the version in the repository and says so.
 *
 * `NXGRAPH_VERSION` chooses another version: a number (`2.13.1`, the way back from a newer one that does not work), or
 * `repository` for the version the repository holds, which asks nobody.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nodeRunsEngine } from '../../packages/code-graph/src/index.ts'
import { bunInstall, engineFile, GITHUB_PACKAGES, heldVersion, isNewer, packagesToken, publishedVersion, ROOT, takeEngine, type PublishedVersion } from '../vendor-code-graph.ts'

type Env = Record<string, string | undefined>

export interface EngineChoice {
  /** The version the build ships. */
  version: string
  /** What to fetch; null when the repository already holds `version`. */
  fetch: PublishedVersion | null
  /** Why GitHub Packages could not be asked for a newer one. */
  notAsked?: string
}

export interface ChooseOptions {
  required?: boolean
  env?: Env
  registry?: string
  root?: string
}

/** Which version a build ships. Changes nothing. */
export async function chooseEngine({ required = false, env = process.env, registry = GITHUB_PACKAGES, root = ROOT }: ChooseOptions = {}): Promise<EngineChoice> {
  const held = heldVersion(root)
  const wanted = env.NXGRAPH_VERSION?.trim() || 'latest'
  if (wanted === 'repository' || wanted === held) return { version: held, fetch: null }
  try {
    const published = await publishedVersion(wanted, packagesToken(env), registry)
    if (wanted !== 'latest') return { version: published.version, fetch: published }
    return isNewer(published.version, root) ? { version: published.version, fetch: published } : { version: held, fetch: null }
  } catch (error) {
    // A version asked for by its number is never replaced by another
    if (required || wanted !== 'latest') throw error
    return { version: held, fetch: null, notAsked: error instanceof Error ? error.message : String(error) }
  }
}

/** Runs `take`, installs what it wrote and runs `check`; when one of them fails, `root` gets the version it had back. */
export async function replaceEngine(root: string, take: () => Promise<void>, check: () => void): Promise<void> {
  const vendor = join(root, 'packages', 'code-graph', 'vendor')
  const archives = () => readdirSync(vendor).filter(file => file.endsWith('.tgz')).map(file => join(vendor, file))
  const before = [join(root, 'bun.lock'), join(root, 'packages', 'code-graph', 'package.json'), engineFile(root), ...archives()]
    .filter(path => existsSync(path))
    .map(path => ({ path, data: readFileSync(path) }))
  // Ctrl+C ends the command that runs now, which then counts as failed: the files are put back before the build ends
  const interrupted = () => {}
  process.on('SIGINT', interrupted)
  try {
    await take()
    await bunInstall(root)
    check()
  } catch (error) {
    for (const path of archives()) if (!before.some(file => file.path === path)) rmSync(path)
    for (const { path, data } of before) writeFileSync(path, data)
    try {
      await bunInstall(root)
    } catch {
      console.error('node_modules may still hold the new nxgraph: run bun install')
    }
    throw error
  } finally {
    process.off('SIGINT', interrupted)
  }
}

/** The engine's tests: it builds and reads real graphs, also with only the files the desktop app ships. */
function testEngine(): void {
  const node = spawnSync('node', ['-p', 'process.version'], { encoding: 'utf8' }).stdout?.trim() ?? ''
  // The tests skip themselves without it
  if (!nodeRunsEngine(node)) throw new Error(`Testing the new nxgraph takes Node.js 22.5 to 24 on the PATH (found ${node || 'none'})`)
  const run = spawnSync(process.execPath, ['test', './packages/code-graph', './scripts/__tests__/build-code-graph.test.ts'], { cwd: ROOT, stdio: 'inherit', timeout: 15 * 60_000 })
  if (run.status !== 0) throw new Error('The new nxgraph fails the engine\'s tests (above)')
}

/** Before a build that ships the engine: puts the version to ship into packages/code-graph and node_modules. */
export async function takeNewestCodeGraph({ required = false }: { required?: boolean } = {}): Promise<void> {
  const held = heldVersion()
  const choice = await chooseEngine({ required })
  if (choice.fetch) {
    const published = choice.fetch
    console.log(`Taking nxgraph ${published.version} from GitHub Packages (the repository has ${held})...`)
    try {
      await replaceEngine(ROOT, () => takeEngine(published, packagesToken()!), testEngine)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`nxgraph ${published.version} was not taken, and the repository's ${held} is back: ${reason}\nTo build with another version: NXGRAPH_VERSION=<version>, or NXGRAPH_VERSION=repository for ${held}`)
    }
    console.log('Commit packages/code-graph and bun.lock to make it the version of the repository too')
  }
  warnWhenNotAsked(choice)
  console.log(`nxgraph: ${choice.version}`)
}

function warnWhenNotAsked({ version, notAsked }: EngineChoice): void {
  if (!notAsked) return
  // GitHub Actions shows such a line on the run's page
  const mark = process.env.GITHUB_ACTIONS === 'true' ? '::warning title=nxgraph::' : 'Warning: '
  console.error(`${mark}This build takes nxgraph ${version} from the repository, which may not be the newest. ${notAsked}`)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const unknown = args.find(arg => arg !== '--required' && arg !== '--print')
  try {
    if (unknown) throw new Error(`Unknown option ${unknown}`)
    const required = args.includes('--required')
    if (args.includes('--print')) {
      const choice = await chooseEngine({ required })
      warnWhenNotAsked(choice)
      console.log(choice.version)
    } else await takeNewestCodeGraph({ required })
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
