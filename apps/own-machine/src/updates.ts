/**
 * MCH-9 (#2334): new versions of this program and of the image that workspaces start from. The platform hands them on; whoever released them signed them, and only
 * that counts (`RELEASE_KEYS`, and the company's own in `updates.releaseKeys`). So the platform cannot give this machine a program of its own.
 *
 * - It looks once an hour. A newer version starts in the time that the company set, at once when the platform gives no more work to this one, or by hand
 *   (`nexgile-machine update`). Without an image nothing runs here, so the first one is fetched at once.
 * - Everything is made ready first, the image tried and the new program asked for its version, while workspaces go on. Then this program ends in a moment
 *   without work and the new one starts (./supervisor.ts). The workspaces are containers of their own: they go on meanwhile.
 * - An older version is never taken, whoever signed it: it may have a hole that was closed since.
 */
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { MachineUpdate } from '@nexgile/platform-client/schemas/own-machines'
import { compareVersions, RELEASE_KEYS, signedRelease, type Release } from '../../platform-api/src/modules/own-machines/wire/release.ts'
import { Fetching, fetchFile, type RunnerPrograms } from './images.ts'
import { errorWords, type Log } from './log.ts'
import { TRIES, type Programs } from './programs.ts'
import { updateWindow, type Settings } from './settings.ts'
import { newestRelease, type Way } from './way.ts'

const LOOK_MS = 3_600_000
/** While something is wrong, and there is no image. */
const SOON_MS = 5 * 60_000
/** So long it waits for a moment without work. */
const IDLE_MS = 15 * 60_000

/**
 * Starts a program that was just written. The system refuses that as long as anybody holds the file open for writing, and for a moment that can be a command that this
 * program started meanwhile, which has everything of ours until it becomes itself.
 */
async function started(command: string[]) {
  for (let tries = 0; ; tries++) {
    try {
      return Bun.spawn(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 30_000 })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ETXTBSY' || tries >= 50) throw err
      await Bun.sleep(100)
    }
  }
}

export interface UpdatesOptions {
  way: Way
  settings: Settings
  programs: Programs
  images: RunnerPrograms
  version: string
  architecture: 'x64' | 'arm64'
  /** Pieces of work that are not finished. */
  busy(): number
  /** The next version is in its place: this program ends. */
  leave(): void
  log: Log
  keys?: readonly string[]
  now?(): Date
}

export class Updates {
  private said: MachineUpdate
  /** What is wrong with the image, for `check` and `status`. */
  imageProblem: string | null = null
  private isOutdated = false
  private running: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly over = new AbortController()
  private readonly keys: readonly string[]

  constructor(private readonly o: UpdatesOptions) {
    this.keys = o.keys ?? [...RELEASE_KEYS, ...o.settings.updates.releaseKeys]
    this.said = this.standing()
  }

  get state(): MachineUpdate {
    return this.said
  }

  private now(): Date {
    return this.o.now?.() ?? new Date()
  }

  /** Without a newer version in sight. */
  private standing(): MachineUpdate {
    const { wentBack } = this.o.programs.read()
    if (wentBack && compareVersions(wentBack.version, this.o.version) > 0) return { state: 'went_back', version: wentBack.version, at: wentBack.at, problem: wentBack.problem }
    return this.keys.length === 0 || !this.o.settings.updates.automatic ? { state: 'off', version: null, at: null, problem: null } : { state: 'current', version: null, at: null, problem: null }
  }

  start(): void {
    void this.look()
  }

  stop(): void {
    this.over.abort()
    if (this.timer) clearTimeout(this.timer)
  }

  /** The platform said so when it let this machine in. */
  outdated(is: boolean): void {
    if (is === this.isOutdated) return
    this.isOutdated = is
    if (is) void this.look()
  }

  /** Looks once. `byHand`: a person asked, so it does not wait for the time that the company set. One look at a time. */
  async look(byHand = false): Promise<void> {
    while (this.running) {
      await this.running
      if (!byHand) return
    }
    this.running = this.once(byHand).finally(() => (this.running = null))
    await this.running
  }

  private async once(byHand: boolean): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    let isWell = true
    try {
      await this.work(byHand)
    } catch (err) {
      if (this.over.signal.aborted) return
      isWell = false
      this.o.log.warn('update.failed', err instanceof Fetching ? { reason: err.code, message: err.message } : errorWords(err))
    }
    if (this.over.signal.aborted) return
    // a tenth by chance: the machines of a company do not all come at the same moment
    const again = isWell && this.o.images.current ? LOOK_MS : SOON_MS
    this.timer = setTimeout(() => void this.look(), again * (0.9 + Math.random() * 0.2))
  }

  private async work(byHand: boolean): Promise<void> {
    const { images, settings, programs, version, log } = this.o
    try {
      await images.look()
      if (images.current) this.imageProblem = null
    } catch (err) {
      this.imageProblem = err instanceof Error ? err.message : 'the image does not start'
      log.warn('image.not_ready', { message: this.imageProblem })
    }
    if (this.keys.length === 0) {
      this.said = this.standing()
      if (!images.current && !settings.image) this.imageProblem = 'This version of the program knows no key with which a release is signed. Name an image of your own ("image" in the settings), or the key ("updates.releaseKeys").'
      return
    }
    const newest = await newestRelease(this.o.way)
    if (!newest) {
      this.said = this.standing()
      if (!images.current && !settings.image) this.imageProblem = 'Nexgile serves no image for machines at the moment.'
      return
    }
    const release = signedRelease(newest.release, newest.signature, this.keys)
    if (!release) return this.refuse(null, 'signature')
    const newer = compareVersions(release.version, version)
    if (newer < 0) {
      this.said = this.standing()
      if (!images.current && !settings.image) this.imageProblem = `Nexgile serves version ${release.version}, which is older than this program (${version}).`
      return
    }
    if (newer === 0) {
      if (!images.current && !settings.image) await this.image(release)
      this.said = this.standing()
      return this.tidy()
    }
    const { wentBack } = programs.read()
    if (wentBack?.version === release.version && wentBack.tries >= TRIES && !byHand) return void (this.said = this.standing())
    const { isOpen, next } = updateWindow(settings, this.now())
    if (!byHand) {
      if (!settings.updates.automatic) return void (this.said = { state: 'off', version: release.version, at: null, problem: null })
      // one that went back is not tried again in the same night
      const wasNow = wentBack?.version === release.version && this.now().getTime() - Date.parse(wentBack.at) < 12 * 3_600_000
      if (wasNow || !(isOpen || this.isOutdated || (!images.current && !settings.image))) {
        this.said = wasNow ? this.standing() : { state: 'waiting', version: release.version, at: next.toISOString(), problem: null }
        return
      }
    }
    await this.take(release)
  }

  private refuse(version: string | null, problem: 'signature' | 'not_started'): void {
    if (version) this.o.programs.failed(version, problem, this.now())
    this.said = { state: 'went_back', version, at: this.now().toISOString(), problem }
    this.o.log.warn('update.refused', { version, reason: problem })
  }

  private async image(release: Release): Promise<void> {
    try {
      await this.o.images.make(release, this.over.signal)
      this.imageProblem = null
    } catch (err) {
      this.imageProblem = err instanceof Error ? err.message : 'the image does not start'
      throw err
    }
  }

  private async take(release: Release): Promise<void> {
    const { way, settings, programs, architecture, version, log } = this.o
    const { version: next } = release
    this.said = { state: 'updating', version: next, at: this.now().toISOString(), problem: null }
    log.info('update.began', { version: next })
    await this.tidy(next)
    try {
      const name = `nexgile-machine-${settings.system}-${architecture}`
      const file = join(settings.folder, 'incoming', `${name}-${next}${settings.system === 'windows' ? '.exe' : ''}`)
      mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
      await fetchFile(way, release, name, file, this.over.signal)
      chmodSync(file, 0o700)
      const asked = await started([file, 'version'])
      const says = (await new Response(asked.stdout).text()).trim()
      if ((await asked.exited) !== 0 || says !== next) throw new Fetching('image_not_started', 'the new program does not start on this machine')
      await this.image(release)
      programs.put(next, file)
    } catch (err) {
      if (err instanceof Fetching && (err.code === 'signature' || err.code === 'image_not_started')) this.refuse(next, err.code === 'signature' ? 'signature' : 'not_started')
      // what a later try may bring
      else if (!this.over.signal.aborted) this.said = { state: 'waiting', version: next, at: new Date(this.now().getTime() + SOON_MS).toISOString(), problem: err instanceof Fetching ? err.code : 'fetch_failed' }
      throw err
    }
    const until = performance.now() + IDLE_MS
    while (this.o.busy() > 0 && performance.now() < until && !this.over.signal.aborted) await Bun.sleep(100)
    if (this.over.signal.aborted) return
    if (this.o.busy() > 0) {
      this.said = { state: 'waiting', version: next, at: new Date(this.now().getTime() + LOOK_MS).toISOString(), problem: null }
      return
    }
    programs.tryNext(next, version)
    this.o.leave()
  }

  /** What no version that may still run needs. */
  private async tidy(next?: string): Promise<void> {
    const { programs, images, version } = this.o
    const { before, onTrial } = programs.read()
    if (onTrial) return
    const keep = [version, before, next].filter((v) => v !== null && v !== undefined)
    programs.forget(keep)
    await images.forget(keep)
  }
}

