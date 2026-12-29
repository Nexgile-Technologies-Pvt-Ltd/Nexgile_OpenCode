/**
 * The film of how a run's change was tried out (CWK-5), without React: its chapters (one for each "Done when" line and each thing a user
 * could do wrong), where its files are, what is seen in words, and the place in it that an address names. `RunFilm.tsx` plays it.
 */
import type { CloudRunFilm, CloudRunTry, CloudRunTryResult, RunFilmDeed, RunFilmStep, RunVideoState } from '@nexgile/platform-client'

export interface Chapter {
  key: string
  /** What had to hold. */
  text: string
  result: CloudRunTryResult
  /** What the agent did and saw. */
  sentence: string
  /** When it begins in the video. */
  second: number | null
  /** The place of its picture. */
  picture: number | null
}

export const lineKey = (line: number): string => `line-${line}`
export const extraKey = (place: number): string => `extra-${place}`

/** In the order of the page: the lines, then what a user could do wrong. `film`: null until it is read. */
export function chaptersOf(tried: Pick<CloudRunTry, 'lines' | 'extras'>, film: Pick<CloudRunFilm, 'pictures'> | null): Chapter[] {
  const pictureOf = (is: (picture: CloudRunFilm['pictures'][number]) => boolean) => film?.pictures.find(is)?.place ?? null
  return [
    ...tried.lines.map(({ line, text, result, sentence, second }) => ({ key: lineKey(line), text, result, sentence, second: second ?? null, picture: pictureOf((p) => p.line === line) })),
    ...tried.extras.map(({ what, result, sentence, second }, i) => ({ key: extraKey(i), text: what, result, sentence, second: second ?? null, picture: pictureOf((p) => p.extra === i) })),
  ]
}

/** Where the part that begins at `second` ends: with the next one that begins later. Null for the last. */
export function partEnd(chapters: readonly Pick<Chapter, 'second'>[], second: number): number | null {
  const later = chapters.flatMap((chapter) => (chapter.second !== null && chapter.second > second ? [chapter.second] : []))
  return later.length > 0 ? Math.min(...later) : null
}

/** What is seen at a second: the chapter that began last. Null before the first one. */
export function chapterAt(chapters: readonly Chapter[], second: number): Chapter | null {
  return chapters.reduce<Chapter | null>((now, chapter) => (chapter.second !== null && chapter.second <= second && (now === null || chapter.second >= now.second!) ? chapter : now), null)
}

export interface ToldSteps {
  /** Null for what was done before the first one. */
  chapter: Chapter | null
  steps: RunFilmStep[]
}

/** What was done, under the chapter it was done for, in the order of the video. */
export function toldSteps(chapters: readonly Chapter[], steps: readonly RunFilmStep[]): ToldSteps[] {
  const begins = chapters.filter((chapter) => chapter.second !== null).sort((a, b) => a.second! - b.second!)
  const told: ToldSteps[] = [{ chapter: null, steps: [] }, ...begins.map((chapter) => ({ chapter, steps: [] }))]
  for (const step of steps) {
    const chapter = chapterAt(begins, step.second)
    told.find((part) => part.chapter === chapter)!.steps.push(step)
  }
  return told.filter((part) => part.chapter !== null || part.steps.length > 0)
}

/** With a name of what it was done to, and without. */
const DEED_WORDS: Readonly<Record<RunFilmDeed, readonly [named: string, unnamed: string]>> = {
  open: ['specs.cloudRun.film.did.open', 'specs.cloudRun.film.did.openPage'],
  click: ['specs.cloudRun.film.did.click', 'specs.cloudRun.film.did.clickSomething'],
  fill: ['specs.cloudRun.film.did.fill', 'specs.cloudRun.film.did.fillField'],
  choose: ['specs.cloudRun.film.did.choose', 'specs.cloudRun.film.did.chooseSomething'],
  press: ['specs.cloudRun.film.did.press', 'specs.cloudRun.film.did.pressKey'],
  upload: ['specs.cloudRun.film.did.upload', 'specs.cloudRun.film.did.uploadFile'],
  drag: ['specs.cloudRun.film.did.drag', 'specs.cloudRun.film.did.dragSomething'],
  scroll: ['specs.cloudRun.film.did.scrollTo', 'specs.cloudRun.film.did.scroll'],
  point: ['specs.cloudRun.film.did.point', 'specs.cloudRun.film.did.pointSomewhere'],
  back: ['specs.cloudRun.film.did.back', 'specs.cloudRun.film.did.back'],
  forward: ['specs.cloudRun.film.did.forward', 'specs.cloudRun.film.did.forward'],
  phone: ['specs.cloudRun.film.did.phone', 'specs.cloudRun.film.did.phone'],
  wide: ['specs.cloudRun.film.did.wide', 'specs.cloudRun.film.did.wide'],
}
export const deedKey = ({ did, what }: Pick<RunFilmStep, 'did' | 'what'>): string => DEED_WORDS[did][what ? 0 : 1]

/** Why there is no video; null while there is one, or while it is on its way. */
export function noVideoKey({ video, noRoom }: { video: RunVideoState; noRoom: boolean }): string | null {
  if (video === 'gone') return 'specs.cloudRun.film.gone'
  if (video === 'none') return noRoom ? 'specs.cloudRun.film.noRoom' : 'specs.cloudRun.film.notMade'
  return null
}

const filmUrl = (orgId: string, runId: string, filmId: string) => `/api/v1/orgs/${encodeURIComponent(orgId)}/cloud-runs/${encodeURIComponent(runId)}/films/${encodeURIComponent(filmId)}`
/** Through the person's session (`specs.cloudRuns.filmVideo`): it leads to a link of the object storage that holds for a quarter of an hour. */
export const videoUrl = (orgId: string, runId: string, filmId: string): string => `${filmUrl(orgId, runId, filmId)}/video`
export const pictureUrl = (orgId: string, runId: string, filmId: string, place: number): string => `${filmUrl(orgId, runId, filmId)}/pictures/${place}`

/** The place in a run's films that an address names: `?round=1&at=14`. */
export interface FilmPlace {
  round: number | null
  at: number | null
}

const whole = (value: string | null, max: number): number | null => (value !== null && /^\d{1,6}$/.test(value) && Number(value) <= max ? Number(value) : null)

export function filmPlaceOf(search: string): FilmPlace {
  const asked = new URLSearchParams(search)
  return { round: whole(asked.get('round'), 100) || null, at: whole(asked.get('at'), 100_000) }
}

/** `search` with another place in it; everything else of it stays. */
export function withFilmPlace(search: string, { round, at }: FilmPlace): string {
  const next = new URLSearchParams(search)
  for (const [name, value] of [['round', round], ['at', at]] as const) {
    if (value === null) next.delete(name)
    else next.set(name, String(value))
  }
  const said = next.toString()
  return said ? `?${said}` : ''
}
