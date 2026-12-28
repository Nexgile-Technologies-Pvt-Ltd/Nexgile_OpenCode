/**
 * CWK-5: how a runner sends the film of a cloud run's try, under `/internal/v1/runner/run-films` on the internal listener (PLT-15's runner
 * session token; the workspace and organisation come from the credential, and a run of another workspace answers 404).
 *
 * POST /internal/v1/runner/run-films                          runner.runFilms.begin     what it is of, and what comes
 * PUT  /internal/v1/runner/run-films/:filmId/pictures/:place  runner.runFilms.picture   one picture, whole
 * PUT  /internal/v1/runner/run-films/:filmId/parts/:partNumber runner.runFilms.part     one part of the video
 * POST /internal/v1/runner/run-films/:filmId/complete         runner.runFilms.complete  everything was sent
 *
 * Each of them may be sent again. `begin` for a film that is on its way says what is still missing, and for one that came, that it is there.
 * The film of a later try of the round takes the place of an earlier one; an earlier one answers 409 `film_outdated`. The picture of a line
 * is one request; the video comes in parts of `TRANSFER_PART_BYTES` for the reason that file-transfers.ts gives. A picture and a part carry
 * their SHA-256 in `X-Content-Sha256`.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { RUN_FILM_LIMITS, RunFilmStep } from '../schemas/cloud-run-film.ts'
import { CLOUD_RUN_STEP_LIMITS } from '../schemas/cloud-run-steps.ts'
import { CLOUD_RUN_TRY_LIMITS } from '../schemas/cloud-run-try.ts'
import { Sha256Hex } from '../schemas/file-transfers.ts'
import { TRANSFER_PART_BYTES } from './file-transfers.ts'

export const RUN_FILMS_ROUTE = 'run-films'
export const RUN_VIDEO_TYPE = 'video/webm'
export const RUN_PICTURE_TYPE = 'image/jpeg'

export const RunFilmBegin = z.strictObject({
  runId: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
  round: z.int().min(1).max(CLOUD_RUN_STEP_LIMITS.rounds),
  time: z.int().min(1).max(CLOUD_RUN_TRY_LIMITS.tries),
  /** When it was tried, as the try's own report says it. */
  at: z.iso.datetime({ offset: true }),
  width: z.int().min(1).max(10_000),
  height: z.int().min(1).max(10_000),
  /** Absent when it could not be made: then only the pictures come. */
  video: z.strictObject({ seconds: z.int().min(0).max(100_000), bytes: z.int().min(1).max(RUN_FILM_LIMITS.videoBytes), sha256: Sha256Hex }).optional(),
  /** Of a line by its number, or of something a user would do wrong by its place in `extras`. Its place here is its number in the path. */
  pictures: z
    .array(z.strictObject({ line: z.int().min(1).max(500).optional(), extra: z.int().min(0).max(100).optional() }).refine((p) => (p.line === undefined) !== (p.extra === undefined), 'a line or an extra'))
    .max(RUN_FILM_LIMITS.pictures),
  steps: z.array(RunFilmStep).max(RUN_FILM_LIMITS.steps),
})
export type RunFilmBegin = z.infer<typeof RunFilmBegin>

/** What is still to send. */
export const RunFilmWanted = z.object({
  id: z.uuid(),
  /** Null: no video is wanted (there is none, it is there, or the organisation has no room for it). */
  video: z.object({ partBytes: z.int().min(1), partCount: z.int().min(1) }).nullable(),
  /** The places of the pictures that did not come yet. */
  pictures: z.array(z.int().min(0)),
  /** It is complete: nothing is to send. */
  arrived: z.boolean(),
})
export type RunFilmWanted = z.infer<typeof RunFilmWanted>

export const RunFilmParams = z.strictObject({ filmId: z.uuid() })
export const RunFilmPictureParams = z.strictObject({ filmId: z.uuid(), place: z.coerce.number().int().min(0).max(RUN_FILM_LIMITS.pictures - 1) })
export const RunFilmPartParams = z.strictObject({ filmId: z.uuid(), partNumber: z.coerce.number().int().min(1).max(Math.ceil(RUN_FILM_LIMITS.videoBytes / TRANSFER_PART_BYTES)) })
export const RunFilmReceived = z.object({ sizeBytes: z.int().min(0) })
export const RunFilmCompleted = z.object({ id: z.uuid(), video: z.boolean() })
export type RunFilmCompleted = z.infer<typeof RunFilmCompleted>
