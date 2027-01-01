/**
 * Layers: programs that are too large for the image of every workspace, and that one workspace fetches when somebody asks for what they do (SHW-6: the
 * editor in the browser). A layer is one archive that its publisher gives out, named here with its size and its SHA-256, so every workspace gets the
 * same bytes and nobody between can change one.
 *
 * - It is fetched by the runner, through the way out that the runner has for everything (docs/cloud/egress in infra/runner/security), to a file beside
 *   its place. Nothing of it is read before its sum is right.
 * - Then it is unpacked (a .tar.gz, or a .zip) into a folder beside its place, without the parts that `leaves` names, and moved there in one step. So a layer is there whole or
 *   not at all, also after a runner that was killed in the middle.
 * - It lies on the workspace's volume, in a folder that no command sees (`runnerHiddenPaths`): commands get it read-only, those that are to have it.
 * - A layer of another version goes once the new one is there and nothing runs from the old one.
 *
 * `NEXGILE_RUNNER_LAYERS_URL` names another place for the archives, for an installation whose workspaces do not reach their publishers: `<address>/<file>`.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { join } from 'node:path'
import { logEvent } from '../log.ts'

export interface LayerArchive {
  url: string
  sha256: string
  bytes: number
  /** The folder in the archive that becomes the layer. */
  top: string
}

export interface LayerDescription {
  /** A folder's name. */
  name: string
  version: string
  /** What it takes on the disk once it is unpacked, in bytes. */
  unpackedBytes: number
  /** Folders and files of the archive that are left out, below its top folder; `*` stands for any part of a name. */
  leaves: readonly string[]
  /** By `process.arch`. */
  archives: Partial<Record<string, LayerArchive>>
}

export type LayerProblem = 'processor' | 'disk_full' | 'not_reached' | 'wrong_sum' | 'not_unpacked'

/** Why a layer is not there, for a program (`problem`) and for a person's log (`message`). */
export class LayerError extends Error {
  constructor(readonly problem: LayerProblem, message: string) {
    super(message)
    this.name = 'LayerError'
  }
}

export interface LayerProgress {
  step: 'fetching' | 'unpacking'
  /** 0 to 100, of this step. */
  percent: number
}

export interface LayersOptions {
  folder: string
  mirror?: string
  arch?: string
  fetch?: typeof fetch
  freeBytes?: (folder: string) => number
  /** How long the publisher may say nothing. */
  silenceMs?: number
}

/** A fetch or a check that began before the runner ended leaves these. */
const HALF = '.half-'
const READY_FILE = '.nexgile-layer.json'
/** What has to stay free on the volume beside the layer. */
const SPARE_BYTES = 300 << 20
const SILENCE_MS = 60_000
const UNPACK_LIMIT_MS = 5 * 60_000

const freeOf = (folder: string): number => {
  const { bavail, bsize } = statfsSync(folder)
  return bavail * bsize
}

export class Layers {
  private readonly fetching = new Map<string, Promise<string>>()
  private readonly listeners = new Map<string, Set<(progress: LayerProgress) => void>>()
  private readonly progress = new Map<string, LayerProgress>()

  constructor(private readonly options: LayersOptions) {}

  /** Where a layer is, or null. */
  placeOf(layer: LayerDescription): string | null {
    const place = join(this.options.folder, folderOf(layer))
    return existsSync(join(place, READY_FILE)) ? place : null
  }

  /** What a start without the layer has to fetch, in bytes; null: this machine cannot have it. */
  bytesOf(layer: LayerDescription): number | null {
    return layer.archives[this.options.arch ?? process.arch]?.bytes ?? null
  }

  /** The place of the layer, fetched when it is not there. Everybody who asks meanwhile waits for the same fetch. */
  async get(layer: LayerDescription, onProgress?: (progress: LayerProgress) => void): Promise<string> {
    const place = this.placeOf(layer)
    if (place) return place
    const name = folderOf(layer)
    if (onProgress) {
      const listeners = this.listeners.get(name) ?? new Set()
      this.listeners.set(name, listeners.add(onProgress))
      const now = this.progress.get(name)
      if (now) onProgress(now)
    }
    let mine = this.fetching.get(name)
    if (!mine) {
      mine = this.fetchLayer(layer, name).finally(() => {
        this.fetching.delete(name)
        this.progress.delete(name)
        this.listeners.delete(name)
      })
      this.fetching.set(name, mine)
    }
    return mine
  }

  /** Removes what a runner that ended left half done, and the other versions of a layer. For a moment when nothing runs from them. */
  tidy(keep: LayerDescription): void {
    let names: string[]
    try {
      names = readdirSync(this.options.folder)
    } catch {
      return
    }
    for (const name of names) {
      const isOther = name.startsWith(`${keep.name}-`) && name !== folderOf(keep) && this.placeOf(keep) !== null
      if ((name.startsWith(HALF) && this.fetching.size === 0) || isOther) rmSync(join(this.options.folder, name), { recursive: true, force: true })
    }
  }

  private tell(name: string, progress: LayerProgress): void {
    const before = this.progress.get(name)
    if (before?.step === progress.step && before.percent === progress.percent) return
    this.progress.set(name, progress)
    for (const listener of this.listeners.get(name) ?? []) listener(progress)
  }

  private async fetchLayer(layer: LayerDescription, name: string): Promise<string> {
    const started = performance.now()
    const { folder } = this.options
    const archive = layer.archives[this.options.arch ?? process.arch]
    if (!archive) throw new LayerError('processor', `${layer.name} ${layer.version} is not made for ${this.options.arch ?? process.arch}`)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    this.tidy(layer)
    const half = join(folder, `${HALF}${name}`)
    const file = join(half, 'archive')
    const unpacked = join(half, 'layer')
    rmSync(half, { recursive: true, force: true })
    try {
      const needed = archive.bytes + layer.unpackedBytes + SPARE_BYTES
      const free = (this.options.freeBytes ?? freeOf)(folder)
      if (free < needed) throw new LayerError('disk_full', `${layer.name} needs ${needed >> 20} MB on the workspace's disk, and ${free >> 20} MB are free`)
      mkdirSync(unpacked, { recursive: true, mode: 0o755 })
      this.tell(name, { step: 'fetching', percent: 0 })
      await this.download(archive, file, percent => this.tell(name, { step: 'fetching', percent }))
      this.tell(name, { step: 'unpacking', percent: 0 })
      await unpack(archive, file, unpacked, layer.leaves)
      rmSync(file)
      writeFileSync(join(unpacked, READY_FILE), `${JSON.stringify({ name: layer.name, version: layer.version, sha256: archive.sha256 })}\n`)
      const place = join(folder, name)
      rmSync(place, { recursive: true, force: true })
      renameSync(unpacked, place)
      logEvent('layer.fetch', { layer: layer.name, version: layer.version, result: 'ok', bytes: archive.bytes, ms: Math.round(performance.now() - started) })
      return place
    } catch (error) {
      const why = asLayerError(error)
      logEvent('layer.fetch', { layer: layer.name, version: layer.version, result: why.problem, reason: why.message.slice(0, 300), ms: Math.round(performance.now() - started) }, 'warn')
      throw why
    } finally {
      rmSync(half, { recursive: true, force: true })
    }
  }

  private async download(archive: LayerArchive, file: string, onPercent: (percent: number) => void): Promise<void> {
    const url = this.options.mirror ? `${this.options.mirror.replace(/\/+$/, '')}/${archive.url.slice(archive.url.lastIndexOf('/') + 1)}` : archive.url
    const silence = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const heard = () => {
      clearTimeout(timer)
      timer = setTimeout(() => silence.abort(new Error('the publisher said nothing for a minute')), this.options.silenceMs ?? SILENCE_MS)
    }
    const out = createWriteStream(file, { mode: 0o600 })
    // The file can fail at any moment (a full disk, a folder that is gone), also while the next bytes are awaited. An error that nobody hears would end the runner.
    let ofFile: unknown
    const failed = new Promise<never>((_, reject) => { out.on('error', (error) => { ofFile = error; reject(error) }) })
    failed.catch(() => undefined)
    const closed = new Promise<void>((resolve) => { out.once('close', () => resolve()) })
    try {
      heard()
      const answer = await (this.options.fetch ?? fetch)(url, { signal: silence.signal, headers: { accept: 'application/octet-stream' } })
      if (!answer.ok || !answer.body) throw new Error(`${new URL(url).host} answered ${answer.status}`)
      const sum = createHash('sha256')
      let bytes = 0
      for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
        heard()
        bytes += chunk.byteLength
        if (bytes > archive.bytes) throw new LayerError('wrong_sum', `${new URL(url).host} sent more than ${archive.bytes} bytes`)
        sum.update(chunk)
        if (!out.write(chunk)) await Promise.race([once(out, 'drain'), failed])
        onPercent(Math.floor((bytes / archive.bytes) * 100))
      }
      out.end()
      await Promise.race([closed, failed])
      const got = sum.digest('hex')
      if (got !== archive.sha256) throw new LayerError('wrong_sum', `${new URL(url).host} sent ${bytes} bytes with the sum ${got.slice(0, 12)} in place of ${archive.sha256.slice(0, 12)}`)
    } catch (error) {
      if (error instanceof LayerError || isDiskFull(error) || error === ofFile) throw error
      throw new LayerError('not_reached', error instanceof Error ? error.message : String(error))
    } finally {
      clearTimeout(timer)
      out.destroy()
      // Only then may its folder go: a file that is still being opened would fail, or stand there again
      await closed
    }
  }
}

const folderOf = ({ name, version }: Pick<LayerDescription, 'name' | 'version'>): string => `${name}-${version}`

const isDiskFull = (error: unknown): boolean => ['ENOSPC', 'EDQUOT'].includes(String((error as { code?: unknown }).code)) || /No space left on device|Disk quota exceeded/.test(String((error as { message?: unknown }).message))

function asLayerError(error: unknown): LayerError {
  if (error instanceof LayerError) return error
  if (isDiskFull(error)) return new LayerError('disk_full', "the workspace's disk is full")
  return new LayerError('not_unpacked', error instanceof Error ? error.message : String(error))
}

/** The archive was checked before. `tar` and `unzip` leave out what would lie outside of the folder. */
async function unpack({ url, top }: LayerArchive, file: string, folder: string, leaves: readonly string[]): Promise<void> {
  if (url.endsWith('.zip')) return unzip(file, folder, top, leaves)
  await run('tar', ['-xzf', file, '-C', folder, '--strip-components=1', '--no-same-owner', '--no-same-permissions', ...leaves.map(path => `--exclude=${top}/${path}`), top])
}

/** `unzip` keeps the top folder. What of a large file is empty takes no room on the disk afterwards: the picture of a phone's system is so by half. */
async function unzip(file: string, folder: string, top: string, leaves: readonly string[]): Promise<void> {
  const whole = `${folder}.whole`
  await run('unzip', ['-q', '-o', file, `${top}/*`, ...(leaves.length > 0 ? ['-x', ...leaves.flatMap(path => [`${top}/${path}`, `${top}/${path}/*`])] : []), '-d', whole])
  rmSync(folder, { recursive: true, force: true })
  renameSync(join(whole, top), folder)
  for (const name of readdirSync(folder)) if (name.endsWith('.img')) await run('fallocate', ['--dig-holes', join(folder, name)]).catch(() => undefined)
}

function run(program: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(program, args, { timeout: UNPACK_LIMIT_MS, env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' } }, (error, _out, said) => (error ? reject(new Error(said.trim().slice(-300) || error.message)) : resolve()))
  })
}
