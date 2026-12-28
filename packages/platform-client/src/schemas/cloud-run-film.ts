/**
 * CWK-5: the film of how the change of a cloud run was tried out: a video without its waiting times, a picture for each "Done when" line, and
 * what was done, in words. The workspace's runner sends it (`internal/run-films.ts`); who may see the run may see it. The video is kept for
 * the days that the project says (`RunVideoSettings`), its pictures as long as the run.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

/** What an agent does in a browser, as people are told it. */
export const RUN_FILM_DEEDS = ['open', 'click', 'fill', 'choose', 'press', 'upload', 'drag', 'scroll', 'point', 'back', 'forward', 'phone', 'wide'] as const
export type RunFilmDeed = (typeof RUN_FILM_DEEDS)[number]

export const RUN_FILM_LIMITS = {
  videoBytes: 32 * 1024 * 1024,
  pictureBytes: 2 * 1024 * 1024,
  /** One for each line and each extra of a try (`CLOUD_RUN_TRY_LIMITS`). */
  pictures: 23,
  steps: 200,
  whatChars: 200,
  browserChars: 60,
} as const

/** `coming`: it is on its way. `there`: it can be played. `gone`: its days are over. `none`: there is none, only pictures. */
export const RUN_VIDEO_STATES = ['coming', 'there', 'gone', 'none'] as const
export type RunVideoState = (typeof RUN_VIDEO_STATES)[number]

const second = z.int().min(0).max(100_000)

/** What a run says of the film of a round's try. */
export const CloudRunFilmNote = z.strictObject({
  /** Null while nothing of it came. */
  id: Id.nullable(),
  video: z.enum(RUN_VIDEO_STATES),
  /** There is no video because the storage of the organisation was full. */
  noRoom: z.boolean(),
  /** Until when the video is kept; null without one. */
  until: Timestamp.nullable(),
  /** How many pictures there are. */
  pictures: z.int().min(0).max(RUN_FILM_LIMITS.pictures),
})
export type CloudRunFilmNote = z.infer<typeof CloudRunFilmNote>

export const RunFilmStep = z.strictObject({
  second,
  did: z.enum(RUN_FILM_DEEDS),
  /** The name of the button or field, or the address of the page in the application. */
  what: z.string().min(1).max(RUN_FILM_LIMITS.whatChars).optional(),
  /** In which of its windows, when there are several. */
  browser: z.string().min(1).max(RUN_FILM_LIMITS.browserChars).optional(),
})
export type RunFilmStep = z.infer<typeof RunFilmStep>

/** Of a line by its number, or of something a user would do wrong by its place in `extras`, from 0. */
export const RunFilmPicture = z.strictObject({ place: z.int().min(0).max(100), line: z.int().min(1).max(500).nullable(), extra: z.int().min(0).max(100).nullable() })
export type RunFilmPicture = z.infer<typeof RunFilmPicture>

export const CloudRunFilm = CloudRunFilmNote.omit({ pictures: true }).extend({
  id: Id,
  runId: Id,
  round: z.int().min(1).max(100),
  width: z.int().min(1).max(10_000),
  height: z.int().min(1).max(10_000),
  seconds: second.nullable(),
  pictures: z.array(RunFilmPicture).max(RUN_FILM_LIMITS.pictures),
  steps: z.array(RunFilmStep).max(RUN_FILM_LIMITS.steps),
})
export type CloudRunFilm = z.infer<typeof CloudRunFilm>

/** Where a run is, for a link that names nothing but the run (as a pull request has it). */
export const CloudRunPlace = z.strictObject({
  orgSlug: z.string().min(1).max(100),
  projectKey: z.string().min(1).max(20),
  /** Null for a run that is of no work item. */
  itemKey: z.string().max(40).nullable(),
  runId: Id,
})
export type CloudRunPlace = z.infer<typeof CloudRunPlace>

/** What a project says about the videos of its runs. */
export const RUN_VIDEO_SETTING_DEFAULTS = { days: 90, pictureInPullRequest: true } as const
export const RUN_VIDEO_DAYS = { min: 1, max: 365 } as const
export const RunVideoSettings = z.strictObject({
  /** For how many days a video is kept. Its pictures stay. */
  days: z.int().min(RUN_VIDEO_DAYS.min).max(RUN_VIDEO_DAYS.max),
  /** The first picture stands in the pull request of a private repository. */
  pictureInPullRequest: z.boolean(),
})
export type RunVideoSettings = z.infer<typeof RunVideoSettings>
