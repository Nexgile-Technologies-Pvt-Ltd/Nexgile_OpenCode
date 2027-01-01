/**
 * MCH-9 (#2334): the image that workspaces start from, one for each version of this program. It comes from the signed release: from a registry by its digest, or as a
 * file whose checksum the release names, over the same way as everything else. Or the company names its own (`image`), which Docker here has to have.
 *
 * An image counts once the sandbox of a workspace started in a container from it, on this machine (./confinement.ts). Until one counts the platform gives this
 * machine no work. Everything is called by the image's id: a name can point somewhere else tomorrow.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statfsSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Release } from '../../platform-api/src/modules/own-machines/wire/release.ts'
import type { DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import { writeWhole } from './identity.ts'
import type { Log } from './log.ts'
import { Problem } from './settings.ts'
import { fileOf, type Way } from './way.ts'

/** The name under which Docker keeps an image, so that a clean-up of images without a name leaves it. */
const NAME = 'nexgile-machine/runner'
const ImageId = z.string().regex(/^sha256:[0-9a-f]{64}$/)
const Known = z.object({ images: z.record(z.string(), ImageId) })
/** A pull or a file of some gigabytes over a slow line. */
const FETCH_MS = 6 * 3_600_000
/** Unpacked it is about three times as large, and it is there twice for a moment. */
const ROOM = 5

export class Fetching extends Error {
  constructor(
    readonly code: 'no_space' | 'fetch_failed' | 'signature' | 'image_not_started',
    message: string,
  ) {
    super(message)
  }
}

export interface ImagesOptions {
  folder: string
  exec: DockerExec
  way: Way
  architecture: 'x64' | 'arm64'
  /** The company's own image (`Settings.image`). */
  own?: string
  /** Starts a container from it, and throws what is wrong. */
  tryOut(image: string): Promise<void>
  log: Log
}

function freeBytes(folder: string): number {
  const { bavail, bsize } = statfsSync(folder)
  return bavail * bsize
}

/** A file of the release at `to`, whole and with the checksum that it names. What came of it before is kept: a line that breaks goes on where it was. */
export async function fetchFile(way: Way, release: Release, name: string, to: string, signal: AbortSignal, freeIn = freeBytes): Promise<void> {
  const said = release.files[name]
  if (!said) throw new Fetching('fetch_failed', `the release has no file ${name}`)
  const folder = join(to, '..')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const there = () => statSync(to, { throwIfNoEntry: false })?.size ?? 0
  if (there() > said.bytes) rmSync(to)
  if (freeIn(folder) < (said.bytes - there()) * (name.endsWith('.gz') ? ROOM : 2)) throw new Fetching('no_space', `not enough room on the disk for ${name}`)
  for (let tries = 0; there() < said.bytes; tries++) {
    const from = there()
    let broke = 'the line broke'
    try {
      // closed before anything else is done with it: a program that somebody still writes cannot be started
      const file = await open(to, 'a', 0o600)
      try {
        let bytes = from
        for await (const part of (await fileOf(way, name, from, signal)) as unknown as AsyncIterable<Uint8Array>) {
          bytes += part.byteLength
          if (bytes > said.bytes) throw new Fetching('signature', `${name} is longer than the release says`)
          await file.appendFile(part)
        }
      } finally {
        await file.close()
      }
    } catch (err) {
      if (err instanceof Fetching || signal.aborted) throw err
      if ((err as NodeJS.ErrnoException).code === 'ENOSPC') throw new Fetching('no_space', 'the disk is full')
      broke = err instanceof Error ? err.message : broke
    }
    if (there() >= said.bytes) break
    // as long as something comes each time, it goes on
    if (there() > from) tries = 0
    if (tries >= 5) throw new Fetching('fetch_failed', broke)
    await Bun.sleep(Math.min(30_000, 500 * 2 ** tries))
  }
  const sum = createHash('sha256')
  for await (const part of Bun.file(to).stream() as unknown as AsyncIterable<Uint8Array>) sum.update(part)
  if (sum.digest('hex') !== said.sha256) {
    rmSync(to, { force: true })
    throw new Fetching('signature', `${name} is not the file that was signed`)
  }
}

/** What new runners start from, whatever kind it is: an image of Docker, or the programs of ./native/packages.ts. */
export interface RunnerPrograms {
  readonly current: string | null
  knows(id: string): boolean
  look(): Promise<void>
  make(release: Release, signal: AbortSignal): Promise<void>
  forget(keep: readonly string[]): Promise<void>
}

export class Images implements RunnerPrograms {
  private readonly file: string
  /** By version of the program: those that are here. */
  private readonly known: Record<string, string>
  /** The company's own. */
  private own: string | null = null
  /** Those that started, since this program did: Docker, the kernel or a profile may have changed before. */
  private readonly good = new Set<string>()

  constructor(
    private readonly o: ImagesOptions,
    private readonly version: string,
  ) {
    this.file = join(o.folder, 'images.json')
    let known: z.infer<typeof Known> = { images: {} }
    try {
      known = Known.parse(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      // none yet
    }
    this.known = known.images
  }

  /** What new runners start from; null: nothing is ready. */
  get current(): string | null {
    const id = this.o.own ? this.own : this.known[this.version]
    return id && this.good.has(id) ? id : null
  }

  /** The platform may still name the one that it heard of a moment ago. */
  knows(image: string): boolean {
    return this.good.has(image) || Object.values(this.known).includes(image)
  }

  private async try(id: string): Promise<void> {
    if (this.good.has(id)) return
    await this.o.tryOut(id)
    this.good.add(id)
    this.o.log.info('image.ready', { image: id })
  }

  private async idOf(name: string): Promise<string | null> {
    const r = await this.o.exec(['image', 'inspect', '--format', '{{.Id}}', name], { timeoutMs: 30_000 })
    const read = ImageId.safeParse(r.stdout.trim())
    return r.code === 0 && read.success ? read.data : null
  }

  /** Whether what is known is still there, somebody may have cleaned up, and whether it starts. Throws what is wrong. */
  async look(): Promise<void> {
    const { own } = this.o
    if (own) {
      const id = await this.idOf(own)
      if (!id) {
        this.own = null
        throw new Problem(`Docker here has no image "${own}" ("image" in the settings). Fetch it with: docker pull ${own}`)
      }
      this.own = id
      return this.try(id)
    }
    const id = this.known[this.version]
    if (!id) return
    if ((await this.idOf(id)) === id) return this.try(id)
    this.good.delete(id)
    this.write({ ...this.known, [this.version]: undefined })
  }

  /** The image of a release, fetched when it is not here, and tried. */
  async make(release: Release, signal: AbortSignal): Promise<void> {
    const { exec, folder, architecture, way, own } = this.o
    if (own) return this.look()
    const known = this.known[release.version]
    if (known) return this.start(known)
    const image = release.images[architecture]
    if (!image) throw new Fetching('fetch_failed', `the release has no image for ${architecture}`)
    let name = image.ref
    if (image.archive) {
      const archive = join(folder, 'incoming', image.archive)
      await fetchFile(way, release, image.archive, archive, signal)
      const r = await exec(['load', '--input', archive], { timeoutMs: 3_600_000 })
      rmSync(archive, { force: true })
      const loaded = /^Loaded image(?: ID)?: (\S+)$/m.exec(r.stdout)?.[1]
      if (r.code !== 0 || !loaded) throw failed(r.stderr, 'the image could not be loaded')
      name = loaded
    } else {
      const r = await exec(['pull', '--quiet', name], { timeoutMs: FETCH_MS })
      if (r.code !== 0) throw failed(r.stderr, 'the image could not be pulled')
    }
    const id = await this.idOf(name)
    if (!id) throw new Fetching('fetch_failed', 'the image is not there after it was fetched')
    await exec(['tag', id, `${NAME}:${release.version}`])
    if (loadedName(name)) await exec(['image', 'rm', name])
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

  /** Those of versions that nobody goes back to. One that a workspace still has stays until the next time. */
  async forget(keep: readonly string[]): Promise<void> {
    for (const [version, id] of Object.entries(this.known)) {
      if (keep.includes(version)) continue
      const r = await this.o.exec(['image', 'rm', `${NAME}:${version}`])
      if (r.code !== 0 && !/no such image/i.test(r.stderr)) continue
      this.write({ ...this.known, [version]: undefined })
      this.good.delete(id)
    }
  }

  private write(images: Record<string, string | undefined>): void {
    for (const version of Object.keys(this.known)) delete this.known[version]
    for (const [version, id] of Object.entries(images)) if (id) this.known[version] = id
    writeWhole(this.file, `${JSON.stringify({ images: this.known }, null, 2)}\n`)
  }
}

/** The name that an archive brought with it. */
const loadedName = (name: string): boolean => !name.startsWith('sha256:') && !name.includes('@')

function failed(stderr: string, what: string): Fetching {
  const line = stderr.trim().split('\n').at(-1)?.slice(0, 200) ?? ''
  return new Fetching(/no space left/i.test(stderr) ? 'no_space' : 'fetch_failed', `${what}: ${line}`)
}
