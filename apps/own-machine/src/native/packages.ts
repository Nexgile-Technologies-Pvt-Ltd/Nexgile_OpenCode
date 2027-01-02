/**
 * MCH-11 (#2336): the runner for a machine without containers, in place of the image (../images.ts): a file of the signed release, `nexgile-runner-<system>-<processor>.tar.gz`,
 * which `scripts/runner-package.ts` made on that system. Each version is unpacked into a folder of its own that only root changes and the agent's account reads.
 *
 * As with the image, one counts once it was tried here: the runner answers its version, as the agent's account. Until one counts the platform gives this machine no
 * work. The platform knows it by the checksum of its file, in the form of an image's id.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { z } from 'zod'
import type { Release } from '../../../platform-api/src/modules/own-machines/wire/release.ts'
import { writeWhole } from '../identity.ts'
import { Fetching, fetchFile, type RunnerPrograms } from '../images.ts'
import type { Log } from '../log.ts'
import { IS_PACKED } from '../programs.ts'
import { Problem } from '../settings.ts'
import type { Way } from '../way.ts'
import { foldersIn, type NativeSystem } from './system.ts'

/** What is where in the file of the release, and in a checkout of the source code. */
export interface RunnerPackage {
  id: string
  bun: string
  /** The repository's folders, as in the image under `/app`. */
  app: string
  /** Node.js for the terminals, the language servers and the tools that need it; null: that of the machine. */
  node: string | null
  /** `git-credential-nexgile`, `gh` and the others. */
  helpers: string
  resources: string
  /** Chromium for the agent's browser; null: as Playwright finds it by itself. */
  browsers: string | null
  gh: string | null
  /** More programs for every command: node, npm, uv. */
  programs: string | null
  /** On a Mac: `git`, `make` and `python3` of Xcode, called without the programs in /usr/bin that stand before them (macos/apple-program). */
  apple: string | null
}

const exe = process.platform === 'win32' ? '.exe' : ''
const Known = z.object({ packages: z.record(z.string(), z.string().regex(/^sha256:[0-9a-f]{64}$/)) })
/** `"image": "source"` in the settings of a program that runs from its source code: the runner of the same checkout. */
export const SOURCE = 'source'
const SOURCE_ID = `sha256:${'0'.repeat(64)}`
const REPO = resolve(import.meta.dir, '../../../..')

export function packageIn(folder: string, id: string): RunnerPackage {
  const at = (...parts: string[]) => join(folder, ...parts)
  return { id, bun: at('bin', `bun${exe}`), app: at('app'), node: at('bin', `node${exe}`), helpers: at('helpers'), resources: at('resources'), browsers: at('browsers'), gh: at('bin', `gh${exe}`), programs: at('bin'), apple: at('apple') }
}

const packageOfSource = (): RunnerPackage => ({
  id: SOURCE_ID,
  bun: process.execPath,
  app: REPO,
  node: Bun.which('node'),
  helpers: join(REPO, 'infra/runner/bin'),
  resources: join(REPO, 'packages/agent-resources'),
  browsers: null,
  gh: Bun.which('gh'),
  programs: null,
  apple: null,
})

/** The packages of the repository find each other by these links (scripts/runner-package.ts says why the file has none). */
export function linkPackages(folder: string): void {
  const app = join(folder, 'app')
  for (const [name, path] of z.array(z.tuple([z.string(), z.string()])).parse(JSON.parse(readFileSync(join(folder, 'links.json'), 'utf8')))) {
    const at = join(app, 'node_modules', name)
    mkdirSync(dirname(at), { recursive: true })
    rmSync(at, { force: true, recursive: true })
    if (process.platform === 'win32') symlinkSync(join(app, path), at, 'junction')
    else symlinkSync(relative(dirname(at), join(app, path)), at)
  }
}

export interface PackagesOptions {
  folder: string
  way: Way
  system: NativeSystem
  architecture: 'x64' | 'arm64'
  own?: string
  /** Starts the runner of it for a moment, as the agent's account, and throws what is wrong. */
  tryOut(runner: RunnerPackage): Promise<void>
  /** The packages that runners were started from, by their id: a program reads parts of itself later, too. */
  inUse(): readonly string[]
  log: Log
}

export class Packages implements RunnerPrograms {
  private readonly file: string
  private readonly known: Record<string, string>
  private readonly good = new Set<string>()

  constructor(
    private readonly o: PackagesOptions,
    private readonly version: string,
  ) {
    this.file = join(o.folder, 'packages.json')
    let known: z.infer<typeof Known> = { packages: {} }
    try {
      known = Known.parse(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      // none yet
    }
    this.known = known.packages
  }

  private folderOf(version: string): string {
    return join(foldersIn(this.o.folder).packages, version)
  }

  private get isSource(): boolean {
    return this.o.own === SOURCE
  }

  get current(): string | null {
    const id = this.isSource ? SOURCE_ID : this.known[this.version]
    return id && this.good.has(id) ? id : null
  }

  knows(id: string): boolean {
    return this.good.has(id) || Object.values(this.known).includes(id)
  }

  /** The programs of one that is known; a runner that was asked for a moment ago may still be of the version before. */
  packageOf(id: string): RunnerPackage | null {
    if (id === SOURCE_ID) return this.isSource ? packageOfSource() : null
    const version = Object.entries(this.known).find(([, known]) => known === id)?.[0]
    return version ? packageIn(this.folderOf(version), id) : null
  }

  private async try(id: string): Promise<void> {
    if (this.good.has(id)) return
    const found = this.packageOf(id)
    if (!found) throw new Problem('The runner is not there.')
    await this.o.tryOut(found)
    this.good.add(id)
    this.o.log.info('image.ready', { image: id })
  }

  async look(): Promise<void> {
    const { own } = this.o
    if (own !== undefined && own !== SOURCE) throw new Problem('"image" in the settings names an image of Docker. Workspaces on this system have none: take it out of the file.')
    if (own === SOURCE) {
      if (IS_PACKED) throw new Problem('"image": "source" is for a program that runs from its source code.')
      return this.try(SOURCE_ID)
    }
    const id = this.known[this.version]
    if (!id) return
    if (existsSync(packageIn(this.folderOf(this.version), id).bun)) return this.try(id)
    this.good.delete(id)
    this.write({ ...this.known, [this.version]: undefined })
  }

  async make(release: Release, signal: AbortSignal): Promise<void> {
    const { folder, way, system, architecture, own } = this.o
    if (own !== undefined) return this.look()
    const known = this.known[release.version]
    if (known) return this.start(known)
    const name = `nexgile-runner-${system}-${architecture}.tar.gz`
    const said = release.files[name]
    if (!said) throw new Fetching('fetch_failed', `the release has no runner for ${system} on ${architecture}`)
    const archive = join(folder, 'incoming', name)
    await fetchFile(way, release, name, archive, signal)
    const to = this.folderOf(release.version)
    const beside = `${to}.new`
    // of a try that was broken off
    for (const left of [beside, to]) await removeFolder(left)
    mkdirSync(beside, { recursive: true, mode: 0o755 })
    const unpacked = Bun.spawn([process.platform === 'win32' ? `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\tar.exe` : '/usr/bin/tar', '-xzf', archive, '-C', beside], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' })
    const said2 = await new Response(unpacked.stderr).text()
    const code = await unpacked.exited
    rmSync(archive, { force: true })
    if (code !== 0) {
      rmSync(beside, { recursive: true, force: true })
      throw new Fetching(/no space left|not enough space/i.test(said2) ? 'no_space' : 'fetch_failed', `the runner could not be unpacked: ${said2.trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`)
    }
    linkPackages(beside)
    chmodSync(beside, 0o755)
    chmodSync(foldersIn(folder).packages, 0o755)
    renameSync(beside, to)
    // those of Windows hold the whole path
    if (process.platform === 'win32') linkPackages(to)
    const id = `sha256:${said.sha256}`
    this.write({ ...this.known, [release.version]: id })
    return this.start(id)
  }

  private async start(id: string): Promise<void> {
    try {
      await this.try(id)
    } catch (err) {
      throw new Fetching('image_not_started', err instanceof Error ? err.message : 'it did not start')
    }
  }

  async forget(keep: readonly string[]): Promise<void> {
    for (const [version, id] of Object.entries(this.known)) {
      if (keep.includes(version) || this.o.inUse().includes(id)) continue
      try {
        await removeFolder(this.folderOf(version), 500)
      } catch {
        // something holds a file of it open: the next time
        continue
      }
      this.write({ ...this.known, [version]: undefined })
      this.good.delete(id)
    }
  }

  private write(packages: Record<string, string | undefined>): void {
    for (const version of Object.keys(this.known)) delete this.known[version]
    for (const [version, id] of Object.entries(packages)) if (id) this.known[version] = id
    writeWhole(this.file, `${JSON.stringify({ packages: this.known }, null, 2)}\n`)
  }
}
