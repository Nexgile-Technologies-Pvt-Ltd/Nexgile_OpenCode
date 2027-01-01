/**
 * MCH-9 (#2334): the version of the program for customers' machines that this installation serves: a folder (`OWN_MACHINES_DIR`) with `release.json`,
 * `release.json.sig` and the files that the release names. Nothing here checks the signature: that is each machine's to do, with the key it was given.
 *
 * The folder is read again every `READ_AGAIN_MS`, so a new version is there without a start of platform-api. Without a folder nothing is served, and the
 * programs keep the version that they have.
 */
import { join } from 'node:path'
import type { Logger } from '../../observability/logger.ts'
import { readRelease, RELEASE_FILE, type Release } from './wire/release.ts'

const READ_AGAIN_MS = 60_000

export interface ServedRelease {
  release: Release
  text: string
  signature: string
}

export class MachineReleases {
  private seen: ServedRelease | null = null
  private readAt = Number.NEGATIVE_INFINITY
  private reading: Promise<void> | null = null

  constructor(private readonly o: { dir: string | null; logger: Logger; now(): number }) {}

  /** The version that was read last. */
  get version(): string | null {
    return this.seen?.release.version ?? null
  }

  async newest(): Promise<ServedRelease | null> {
    const { dir, now } = this.o
    if (dir !== null && now() - this.readAt >= READ_AGAIN_MS) {
      this.readAt = now()
      this.reading = this.read(dir).finally(() => (this.reading = null))
    }
    // whoever asks meanwhile gets what is being read, and not the version before or none
    await this.reading
    return this.seen
  }

  private async read(dir: string): Promise<void> {
    const { logger } = this.o
    try {
      const [text, signature] = [await Bun.file(join(dir, 'release.json')).text(), (await Bun.file(join(dir, 'release.json.sig')).text()).trim()]
      const release = readRelease(text)
      if (!release || !/^[A-Za-z0-9_-]{86}$/.test(signature)) throw new Error('release.json is no release, or its signature is no signature')
      if (release.version !== this.seen?.release.version) logger.info('The program for customers\' machines has a new version', { event: 'machines.release', version: release.version })
      this.seen = { release, text, signature }
    } catch (err) {
      this.seen = null
      logger.warn('OWN_MACHINES_DIR holds no release that can be read', { event: 'machines.release_unreadable', error_message: err instanceof Error ? err.message.slice(0, 300) : 'error' })
    }
  }

  /** A file of the version that is served now, without its first `from` bytes. Any other name is unknown, whatever lies in the folder. */
  async program(asked: string, from = 0): Promise<{ stream: ReadableStream<Uint8Array>; bytes: number; name: string } | null> {
    const newest = await this.newest()
    // as `uname -m` has the processor, and as Windows wants a program to be called
    const name = asked.replace(/\.exe$/, '').replace(/-x86_64$/, '-x64').replace(/-aarch64$/, '-arm64')
    const said = newest?.release.files[name]
    if (!said || !RELEASE_FILE.test(name)) return null
    const file = Bun.file(join(this.o.dir!, name))
    if (!(await file.exists()) || file.size !== said.bytes || from >= said.bytes) return null
    return { stream: file.slice(from).stream(), bytes: said.bytes - from, name }
  }
}
