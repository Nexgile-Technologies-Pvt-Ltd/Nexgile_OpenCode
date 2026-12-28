/**
 * The film of what a chat's browsers show (CWK-5): people watch it instead of trying a change themselves, so it holds what happens and
 * leaves out the time in which an agent thinks.
 *
 * While it runs, each picture that a browser shows is kept as it comes, on the disk of the runner, at most ten a second. At the end the
 * waiting times are cut (`timeline.ts`), the browsers are drawn beside each other (`layout.ts`) and a hidden page encodes the
 * result (`page.ts`, `webm.ts`). A mark is a stretch of time that the film is about: it answers where in the film to jump to, and gets a
 * picture of what was seen at its end. When no film can be made, the pictures of the marks stay.
 *
 * - While a person has a browser nothing of it is filmed.
 * - Pages that never stand still cost space, so the more was kept, the fewer pictures a second there are (`SPOOL`).
 */
import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserFilm, BrowserFilmMark, BrowserFilmStep } from '@nexgile/server-core/handlers'
import type { BrowserStep } from '@nexgile/shared/protocol'
import type { BrowserHostLog } from '../log'
import { layoutOf, placeOf, SHOT_BOX, type Box, type FilmLayout, type Place } from './layout'
import type { DrawnFrame, FilmPage } from './page'
import { FILM_LIMITS, FilmClock, framesOf, withoutBlinking, type FilmFrame, type Shot } from './timeline'
import { webm, type EncodedPicture } from './webm'

const MB = 1024 * 1024
/** How often a picture of a browser is kept, by how much is kept already; past the last of them the film ends. */
export const SPOOL = [{ upTo: 40 * MB, everyMs: 100 }, { upTo: 120 * MB, everyMs: 500 }, { upTo: 200 * MB, everyMs: 2_000 }] as const
const BITS_PER_SECOND = 1_100_000
/** A player can begin at a whole picture only, so there is one this often. */
const WHOLE_EVERY_MS = 5_000
/** The encoder sharpens a picture with each time it is drawn: one after which nothing moves is drawn again. */
const SHARPEN_AFTER_MS = [100, 200, 400] as const
const BATCH = { frames: 24, bytes: 6 * MB } as const
/** The longest a film may be in the making. */
export const FILM_TIMEOUT_MS = 180_000
const STEPS_KEPT = 200

export interface FilmHost<I extends { id: string }> {
  now(): number
  /** Runs `run` every `ms` until the answer is called. */
  every(ms: number, run: () => void): () => void
  tap(instance: I, onFrame: (frame: { data: string; width: number; height: number; pageWidth: number }) => void, box: { maxWidth: number; maxHeight: number }): Promise<void>
  untap(instance: I): void
  /** What the browser shows now. */
  picture(instance: I, box: { maxWidth: number; maxHeight: number }): Promise<{ data: string; width: number; height: number; pageWidth: number } | null>
  /** Nothing of the browser is filmed now: a person has it, or it has no page yet. */
  isHidden(instance: I): boolean
  /** The browser's name, when the chat gave it one. */
  name(instance: I): string
  steps(instance: I): readonly BrowserStep[]
  /** Values typed by name become `[NAME]`. */
  redact(text: string): string
  /** A folder of the runner's own for what is kept until the film is made. */
  dir(sessionId: string): string
  openPage(): Promise<FilmPage>
  log: BrowserHostLog
  timeoutMs?: number
}

interface KeptShot extends Shot {
  offset: number
  bytes: number
  width: number
  height: number
  place: Place
}
interface View<I> {
  instance: I
  name: string
  waiting: { data: string; width: number; height: number; pageWidth: number; at: number } | null
  keptAt: number
  steps: readonly BrowserStep[]
}
interface Film<I> {
  startedAt: number
  dir: string
  fd: number
  bytes: number
  views: Map<string, View<I>>
  shots: KeptShot[]
  /** Pictures by their content: one that comes again is not written again. */
  known: Map<string, KeptShot>
  stopTicking: () => void
  joining: Set<Promise<void>>
}

export class BrowserFilms<I extends { id: string }> {
  private readonly films = new Map<string, Film<I>>()

  constructor(private readonly host: FilmHost<I>) {}

  /** Films what the chat's browsers show from now on, `browsers` and those that `join` later. */
  async start(sessionId: string, browsers: readonly I[]): Promise<void> {
    this.discard(sessionId)
    const dir = this.host.dir(sessionId)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const film: Film<I> = {
      startedAt: this.host.now(), dir, fd: openSync(join(dir, 'pictures'), 'w+', 0o600), bytes: 0, views: new Map(), shots: [], known: new Map(), stopTicking: () => {}, joining: new Set(),
    }
    this.films.set(sessionId, film)
    film.stopTicking = this.host.every(SPOOL[0].everyMs, () => this.keep(film))
    await Promise.all(browsers.map((browser) => this.join(sessionId, browser)))
  }

  isFilming(sessionId: string): boolean {
    return this.films.has(sessionId)
  }

  /** Whether a browser is filmed now. */
  isFilmed(id: string): boolean {
    return [...this.films.values()].some((film) => film.views.has(id))
  }

  /** A browser that the chat opened while it is filmed. */
  async join(sessionId: string, instance: I): Promise<void> {
    const film = this.films.get(sessionId)
    if (!film || film.views.has(instance.id)) return
    const view: View<I> = { instance, name: this.host.name(instance), waiting: null, keptAt: 0, steps: [] }
    film.views.set(instance.id, view)
    const joined = (async () => {
      try {
        await this.host.tap(instance, (frame) => {
          if (this.films.get(sessionId) === film && !this.host.isHidden(instance)) view.waiting = { ...frame, at: this.host.now() }
        }, SHOT_BOX)
        await this.look(film, view)
      } catch (error) {
        film.views.delete(instance.id)
        this.host.log.warn(`[browser-host] browser ${instance.id} is not filmed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()
    film.joining.add(joined)
    await joined
    film.joining.delete(joined)
  }

  /** A person gave the browser back: the film goes on with what it shows now. */
  handedBack(instance: I): void {
    for (const film of this.films.values()) {
      const view = film.views.get(instance.id)
      if (view) void this.look(film, view).catch(() => {})
    }
  }

  /** The browser closes: what it showed stays in the film. */
  instanceGone(instance: I): void {
    for (const film of this.films.values()) {
      const view = film.views.get(instance.id)
      if (!view) continue
      this.keep(film, view)
      view.steps = this.host.steps(instance)
      this.host.untap(instance)
    }
  }

  /** The film ends without anything of it. */
  discard(sessionId: string): void {
    const film = this.films.get(sessionId)
    if (!film) return
    this.films.delete(sessionId)
    this.end(film)
    this.remove(film)
  }

  /** Ends the film and writes it to `folder` as `<name>.webm`, with a picture for each mark. Null when nothing was filmed. */
  async finish(sessionId: string, to: { folder: string; name: string; marks: readonly BrowserFilmMark[] }): Promise<BrowserFilm | null> {
    const film = this.films.get(sessionId)
    if (!film) return null
    await Promise.all(film.joining)
    // what came of the last thing that was done may not have been painted yet; the browser that was used last is seen last
    for (const view of [...film.views.values()].sort((a, b) => a.keptAt - b.keptAt)) await this.look(film, view).catch(() => this.keep(film, view))
    if (this.films.get(sessionId) !== film) return null
    this.films.delete(sessionId)
    for (const view of film.views.values()) if (view.steps.length === 0) view.steps = this.host.steps(view.instance)
    this.end(film)
    try {
      return film.shots.length > 0 ? await this.make(film, to) : null
    } finally {
      this.remove(film)
    }
  }

  // -- Inside ----------------------------------------------------------------

  private end(film: Film<I>): void {
    film.stopTicking()
    for (const { instance } of film.views.values()) this.host.untap(instance)
  }

  private remove(film: Film<I>): void {
    try {
      closeSync(film.fd)
      rmSync(film.dir, { recursive: true, force: true })
    } catch (error) {
      this.host.log.warn(`[browser-host] the pictures of a film were not removed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async look(film: Film<I>, view: View<I>): Promise<void> {
    const asked = this.host.now()
    const picture = await this.host.picture(view.instance, SHOT_BOX)
    if (picture && !this.host.isHidden(view.instance) && (!view.waiting || view.waiting.at < asked)) view.waiting = { ...picture, at: this.host.now() }
    this.keep(film, view)
  }

  /** Writes down what came since the last time, of one browser or of each whose turn it is. */
  private keep(film: Film<I>, only?: View<I>): void {
    const spool = SPOOL.find(({ upTo }) => film.bytes < upTo)
    for (const view of only ? [only] : film.views.values()) {
      const picture = view.waiting
      if (!picture || !spool || (!only && this.host.now() - view.keptAt < spool.everyMs - 20)) continue
      view.waiting = null
      view.keptAt = this.host.now()
      const look = createHash('sha1').update(picture.data).digest('base64')
      const shot = { at: picture.at - film.startedAt, view: view.instance.id, look, place: placeOf(picture.pageWidth), width: picture.width, height: picture.height }
      let known = film.known.get(look)
      if (!known) {
        const data = Buffer.from(picture.data, 'base64')
        writeSync(film.fd, data, 0, data.length, film.bytes)
        known = { ...shot, offset: film.bytes, bytes: data.length }
        film.known.set(look, known)
        film.bytes += data.length
      }
      film.shots.push({ ...known, ...shot })
    }
  }

  private read(film: Film<I>, shot: KeptShot): Buffer {
    const data = Buffer.alloc(shot.bytes)
    readSync(film.fd, data, 0, shot.bytes, shot.offset)
    return data
  }

  private async make(film: Film<I>, { folder, name, marks }: { folder: string; name: string; marks: readonly BrowserFilmMark[] }): Promise<BrowserFilm> {
    const started = this.host.now()
    const shots = withoutBlinking(film.shots.sort((a, b) => a.at - b.at))
    const spans = marks.map(({ from, until }) => ({ from: from - film.startedAt, until: Math.max(from, until) - film.startedAt }))
    const clock = new FilmClock(shots.map((shot) => shot.at), Math.max(shots.at(-1)!.at + FILM_LIMITS.keptMs, started - film.startedAt, ...spans.map((span) => span.until)))
    const layout = layoutOf(shots)
    const frames = framesOf(shots, clock)
    // a picture for each mark: the last frame of what it is about
    const shown = spans.map(({ until }) => Math.max(0, frames.findLastIndex((frame) => frame.at <= clock.at(until))))
    const seconds = spans.map(({ from, until }) => Math.floor(clock.jump(from, until) / 1000))
    mkdirSync(folder, { recursive: true })
    const files = new Map<number, string>()
    const made: BrowserFilm = { width: layout.width, height: layout.height, marks: [], steps: this.stepsOf(film, clock) }
    try {
      const video = await this.draw(film, layout, frames, clock, new Set(shown), seconds, (index, data) => {
        files.set(index, `${name}-${files.size + 1}.jpg`)
        writeFileSync(join(folder, files.get(index)!), data, { mode: 0o600 })
      })
      if (video) {
        made.video = { file: `${name}.webm`, seconds: clock.length / 1000, bytes: video.length }
        writeFileSync(join(folder, made.video.file), video, { mode: 0o600 })
      }
    } catch (error) {
      this.host.log.warn(`[browser-host] a film was not made, its pictures stay: ${this.host.redact(error instanceof Error ? error.message : String(error))}`)
    }
    // where the page that draws could not even give a picture: what the browser showed last until then, as it is
    for (const index of new Set(shown)) {
      if (files.has(index)) continue
      const shot = frames.slice(0, index + 1).findLast((frame) => frame.shots.length > 0)!.shots.at(-1)!
      files.set(index, `${name}-${files.size + 1}.jpg`)
      writeFileSync(join(folder, files.get(index)!), this.read(film, shot), { mode: 0o600 })
    }
    made.marks = spans.map((_, i) => ({ ...(made.video ? { second: Math.min(seconds[i]!, Math.floor(made.video.seconds)) } : {}), picture: files.get(shown[i]!)! }))
    this.host.log.info(`[browser-host] film made seconds=${Math.round(clock.length / 1000)} of=${Math.round((started - film.startedAt) / 1000)} pictures=${frames.length} bytes=${made.video?.bytes ?? 0} took=${this.host.now() - started}ms`)
    return made
  }

  /** The film's file, or null when this browser cannot encode one; `keep` gets the pictures of the frames that are `shown`. */
  private async draw(film: Film<I>, layout: FilmLayout, frames: ReadonlyArray<FilmFrame<KeptShot>>, clock: FilmClock, shown: ReadonlySet<number>, seconds: readonly number[], keep: (index: number, data: Uint8Array) => void): Promise<Uint8Array | null> {
    const page = await this.host.openPage()
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('it took too long')), this.host.timeoutMs ?? FILM_TIMEOUT_MS) })
    late.catch(() => {})
    const inTime = <T>(work: Promise<T>): Promise<T> => Promise.race([work, late])
    try {
      const codec = await inTime(page.begin({ width: layout.width, height: layout.height, bitsPerSecond: BITS_PER_SECOND }))
      const encoded: EncodedPicture[] = []
      const seen = new Set<Place>()
      let failed: string | undefined
      let wholeAt = Number.NEGATIVE_INFINITY
      let [batch, wanted, bytes]: [DrawnFrame[], number[], number] = [[], [], 0]
      const send = async () => {
        if (batch.length === 0) return
        const answer = await inTime(page.draw(batch))
        encoded.push(...answer.encoded)
        failed ??= answer.error
        answer.shown.forEach((data, i) => keep(wanted[i]!, data))
        ;[batch, wanted, bytes] = [[], [], 0]
      }
      const jumps = [...seconds].sort((a, b) => a - b).map((second) => second * 1000)
      for (const [index, frame] of frames.entries()) {
        const next = frames[index + 1]?.at ?? clock.length
        const drawn = frame.shots.map((shot) => {
          seen.add(shot.place)
          const data = this.read(film, shot).toString('base64')
          bytes += data.length
          return { place: shot.place, data, name: layout.named ? film.views.get(shot.view)!.name : '' }
        })
        const boxes: Partial<Record<Place, Box>> = seen.size > 1 && layout.both ? layout.both : layout.alone
        // drawn once more where a jump leads to while nothing moves, so that a player finds a picture there
        const again = codec ? [...SHARPEN_AFTER_MS.map((ms) => frame.at + ms), ...jumps.filter((at) => at > frame.at)].filter((at) => at < next - 50).sort((a, b) => a - b) : []
        for (const at of [frame.at, ...again]) {
          const isWhole = at - wholeAt >= WHOLE_EVERY_MS
          if (isWhole) wholeAt = at
          const isFirst = at === frame.at
          batch.push({ at, whole: isWhole, shots: isFirst ? drawn : [], boxes, isShown: isFirst && shown.has(index) })
          if (isFirst && shown.has(index)) wanted.push(index)
        }
        if (batch.length >= BATCH.frames || bytes >= BATCH.bytes) await send()
      }
      await send()
      if (!codec) return null
      const rest = await inTime(page.end())
      failed ??= rest.error
      if (failed) throw new Error(failed)
      encoded.push(...rest.encoded)
      if (encoded.length === 0) throw new Error('the encoder gave nothing')
      return webm({ width: layout.width, height: layout.height, codec, length: clock.length, pictures: encoded })
    } finally {
      clearTimeout(timer)
      await page.close()
    }
  }

  /** What was done in the browsers and when, in the time of the film. */
  private stepsOf(film: Film<I>, clock: FilmClock): BrowserFilmStep[] {
    const steps = [...film.views.values()].flatMap(({ steps, name }) => steps.flatMap((step) => {
      const at = step.startedAt - film.startedAt
      return step.command && step.status !== 'error' && at >= 0 ? [{ at, command: step.command, label: this.host.redact(step.label), browser: name }] : []
    }))
    return steps.sort((a, b) => a.at - b.at).slice(0, STEPS_KEPT).map(({ at, command, label, browser }) => ({
      second: Math.floor(clock.jump(at) / 1000), command, label, ...(film.views.size > 1 && browser ? { browser } : {}),
    }))
  }
}
