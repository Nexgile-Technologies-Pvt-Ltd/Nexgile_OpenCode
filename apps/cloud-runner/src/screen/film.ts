/**
 * The film of an agent's try of a program on the workspace's screen (MCH-7): the same as of a web page
 * (`packages/browser-host/src/film/film.ts`), with the screen in the browser's place. Nothing is filmed while a person drives.
 * Each step of the agent is a mark: a picture of what came of it, and its second in the film.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserFilms, type BrowserHostLog, type FilmHost } from '@nexgile/browser-host'
import type { ComputerUseFilm, ComputerUseFilmAbout, ComputerUseStep } from '@nexgile/shared/computer-use/types'
import { logEvent } from '../log.ts'

/** Steps that a film keeps; those after them are in the film all the same. */
export const FILM_STEPS_KEPT = 100

interface Screen { id: string }

export interface ScreenFilmsOptions {
  /** A folder of the runner's own for what is kept until the film is made. */
  dir: string
  now: () => number
  /** Its word in a sentence. */
  what: 'screen' | 'phone'
  /** The screen's id in the live view. */
  screen: string
  tap: FilmHost<Screen>['tap']
  untap: () => void
  picture: (box: { maxWidth: number; maxHeight: number }) => Promise<{ data: string; width: number; height: number; pageWidth: number } | null>
  /** A person drives, or there is no screen. */
  isHidden: () => boolean
  openPage: FilmHost<Screen>['openPage']
  log: BrowserHostLog
}

export class ScreenFilms {
  private readonly films: BrowserFilms<Screen>
  private readonly screen: Screen
  private readonly steps = new Map<string, ComputerUseStep[]>()
  private count = 0

  constructor(private readonly options: ScreenFilmsOptions) {
    // What a runner left that was killed while it filmed
    rmSync(options.dir, { recursive: true, force: true })
    this.screen = { id: options.screen }
    this.films = new BrowserFilms<Screen>({
      now: options.now,
      every: (ms, run) => {
        const timer = setInterval(run, ms)
        timer.unref()
        return () => clearInterval(timer)
      },
      tap: options.tap,
      untap: options.untap,
      picture: (_screen, box) => options.picture(box),
      isHidden: options.isHidden,
      name: () => '',
      steps: () => [],
      redact: text => text,
      dir: sessionId => join(options.dir, sessionId.replace(/[^\w-]/g, '_')),
      openPage: options.openPage,
      log: options.log,
    })
  }

  get running(): boolean {
    return this.steps.size > 0
  }

  async start(sessionId: string): Promise<void> {
    this.steps.set(sessionId, [])
    await this.films.start(sessionId, [this.screen])
    // The live view says so in the log alone, and the agent would film nothing
    if (!this.films.isFilmed(this.screen.id)) {
      this.discard(sessionId)
      throw new Error(`The ${this.options.what} could not be filmed. Try again, or go on without a film.`)
    }
  }

  acted(sessionId: string, step: ComputerUseStep): void {
    const steps = this.steps.get(sessionId)
    if (steps && steps.length < FILM_STEPS_KEPT) steps.push(step)
  }

  /** A program opened its first window while a film runs. */
  opened(app: string): void {
    for (const sessionId of this.steps.keys()) this.acted(sessionId, { did: 'open', app, at: this.options.now() })
  }

  handedBack(): void {
    this.films.handedBack(this.screen)
  }

  /** The screen ended: what it showed stays in the film. */
  screenGone(): void {
    this.films.instanceGone(this.screen)
  }

  discard(sessionId: string): void {
    this.steps.delete(sessionId)
    this.films.discard(sessionId)
  }

  async finish(sessionId: string, folder: string, about?: ComputerUseFilmAbout): Promise<ComputerUseFilm | null> {
    const steps = this.steps.get(sessionId)
    if (!steps) return null
    const end = this.options.now()
    const ofSteps = steps.map(({ at }, i) => ({ from: at, until: Math.max(at, (steps[i + 1]?.at ?? end) - 1) }))
    const asked = about?.marks ?? []
    const name = about?.name ?? `film-${new Date(end).toISOString().replace(/\D/g, '').slice(0, 14)}-${++this.count}`
    try {
      const film = await this.films.finish(sessionId, { folder, name, marks: [...asked, ...ofSteps] })
      logEvent('screen.film', { result: film?.video ? 'made' : film ? 'pictures_only' : 'nothing_filmed', sessionId, ...(film?.video ? { seconds: Math.round(film.video.seconds), bytes: film.video.bytes } : {}) })
      if (!film) return null
      const marks = film.marks.slice(0, asked.length)
      const stepMarks = film.marks.slice(asked.length)
      if (about) {
        const kept = new Set(marks.map(({ picture }) => picture))
        for (const { picture } of stepMarks) if (!kept.has(picture)) rmSync(join(folder, picture), { force: true })
      }
      return {
        folder, width: film.width, height: film.height, ...(film.video ? { video: film.video } : {}),
        steps: steps.map(({ did, what, app }, i) => {
          const { second, picture } = stepMarks[i]!
          return { did, ...(what ? { what } : {}), ...(app ? { app } : {}), ...(second !== undefined ? { second } : {}), ...(about ? {} : { picture }) }
        }),
        ...(about ? { marks } : {}),
      }
    } finally {
      this.steps.delete(sessionId)
    }
  }
}
