/**
 * The film of how the change of a cloud run was tried out, as its workspace sends it (CWK-5; the contract is `internal/run-films.ts` of
 * the platform client). The workspace comes from the runner's credential: a run of another one is not found.
 *
 * - `begin` keeps what the film is of and says what is wanted of it. It may come before the try's own report (`work_item_thread.tried`), or
 *   after. A film of a later try of the round takes the place of the one before, whose files are deleted.
 * - Pictures come first, each whole; then the parts of the video, and `complete` joins them. The words of the steps are masked for secret
 *   shapes, as the sentences of the try are.
 * - An organisation without room for it keeps the film without its video (`no_room`): the run is not failed for it.
 * - When everything came, the pull request is written again (`roundReported`): it names the video and shows the first picture.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { RUN_FILM_LIMITS } from '@nexgile/platform-client'
import { RUN_PICTURE_TYPE, RUN_VIDEO_TYPE, transferPartCount, transferPartLength, TRANSFER_PART_BYTES, type RunFilmBegin, type RunFilmCompleted, type RunFilmWanted } from '@nexgile/platform-client/internal'
import { workItemSyncText } from '@nexgile/shared/threads/work-items'
import type { RunnerPrincipal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { bodyBytesMoved } from '../../modules/storage/body-gc.ts'
import { MultipartIncompleteError, PartLengthError } from '../../modules/storage/object-store.ts'
import type { ObjectsService, ServerUploadRef } from '../../modules/storage/objects-service.ts'
import { isFinal, isUuid, readRun } from '../store.ts'
import { roundReported } from '../tries.ts'
import { picturesOfFilm, readFilm, type FilmRow } from './store.ts'

export type FilmDeps = Pick<AppDeps, 'db' | 'objects' | 'now' | 'logger'>
type Runner = Pick<RunnerPrincipal, 'orgId' | 'workspaceId'>

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const refused = (reason: string, message: string) => new ApiError('bad_request', message, { details: { reason } })
const isFull = (err: unknown): boolean => err instanceof ApiError && err.code === 'quota_exceeded'

const uploadOf = (orgId: string, film: Pick<FilmRow, 'uploadId' | 'uploadObjectId'>): ServerUploadRef | null =>
  film.uploadId && film.uploadObjectId ? { orgId, class: 'run_film', objectId: film.uploadObjectId, uploadId: film.uploadId } : null

/** Its files go with it. */
export async function deleteFilm(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, film: Pick<FilmRow, 'id' | 'videoId'>): Promise<void> {
  const files = (await picturesOfFilm(tx, film.id)).map((p) => p.pictureId)
  for (const id of [film.videoId, ...files]) if (id) await objects.delete(tx, tx.orgId, id)
  await tx.named('handoff.films.delete')`delete from work_item_run_films where org_id = ${tx.orgId} and id = ${film.id}`
}

/** One line, masked, within its length; undefined for one without words. */
const kept = (text: string | undefined, max: number): string | undefined => (text ? workItemSyncText(text.replace(/\s+/g, ' ').trim(), max) || undefined : undefined)

/** The film of the runner's own workspace, or 404. */
async function own(tx: OrgTx, runner: Runner, id: string, lock = false): Promise<FilmRow> {
  const film = await readFilm(tx, { id }, { lock })
  if (!film || film.workspaceId !== runner.workspaceId) throw new ApiError('not_found')
  return film
}

export async function beginFilm(deps: FilmDeps, runner: Runner, input: RunFilmBegin): Promise<RunFilmWanted> {
  const { db, objects } = deps
  if (!isUuid(input.runId)) throw new ApiError('not_found')
  const at = new Date(input.at)
  const dropped: ServerUploadRef[] = []
  const { film, wanted } = await db.withOrg(
    runner.orgId,
    async (tx) => {
      const run = await readRun(tx, input.runId, { lock: true })
      if (!run || run.workspaceId !== runner.workspaceId || run.steps.length === 0 || (run.threadId && run.threadId !== input.threadId) || input.round > run.round) throw new ApiError('not_found')
      // a run that was stopped or failed keeps what it had then, as its steps and tries do
      if (isFinal(run.status) && run.status !== 'finished') throw conflict('run_ended', 'The run has ended.')
      const before = await readFilm(tx, { runId: run.id, round: input.round }, { lock: true })
      const isSame = before !== null && before.time === input.time && before.triedAt.getTime() === at.getTime()
      if (before && !isSame) {
        if (before.triedAt.getTime() >= at.getTime()) throw conflict('film_outdated', 'There is a film of a later try.')
        const upload = uploadOf(runner.orgId, before)
        if (upload) dropped.push(upload)
        await deleteFilm(tx, objects, before)
      }
      const id = isSame ? before.id : Bun.randomUUIDv7()
      if (!isSame) {
        const steps = input.steps.map(({ what, browser, ...step }) => {
          const [name, window] = [kept(what, RUN_FILM_LIMITS.whatChars), kept(browser, RUN_FILM_LIMITS.browserChars)]
          return { ...step, ...(name ? { what: name } : {}), ...(window ? { browser: window } : {}) }
        })
        await tx.named('handoff.films.insert')`
          insert into work_item_run_films (id, org_id, run_id, round, time, tried_at, width, height, seconds, video_bytes, video_sha256, steps, picture_token, created_at)
          values (${id}, ${tx.orgId}, ${run.id}, ${input.round}, ${input.time}, ${at}, ${input.width}, ${input.height}, ${input.video?.seconds ?? null}, ${input.video?.bytes ?? null}, ${input.video?.sha256 ?? null}, ${steps}::jsonb,
            ${randomBytes(32).toString('base64url')}, ${new Date(deps.now())})`
        for (const [place, { line, extra }] of input.pictures.entries()) {
          await tx.named('handoff.films.picture_insert')`insert into work_item_run_film_pictures (org_id, film_id, place, line, extra) values (${tx.orgId}, ${id}, ${place}, ${line ?? null}, ${extra ?? null})`
        }
      }
      const film = (await readFilm(tx, { id }))!
      let noRoom = film.noRoom
      if (!film.arrivedAt && film.videoBytes !== null && !noRoom && !film.uploadId) {
        // said now, before 20 MB are sent for nothing; `complete` asks again
        noRoom = await objects.assertRoom(tx, film.videoBytes).then(() => false, (err: unknown) => (isFull(err) ? true : Promise.reject(err)))
        if (noRoom) await tx.named('handoff.films.no_room')`update work_item_run_films set no_room = true where org_id = ${tx.orgId} and id = ${id}`
      }
      return { film: { ...film, noRoom }, wanted: film.arrivedAt ? [] : (await picturesOfFilm(tx, id)).filter((p) => p.pictureId === null).map((p) => p.place) }
    },
    { name: 'handoff.films.begin' },
  )
  for (const upload of dropped) await objects.abortServerUpload(upload).catch(() => {})
  const isWanted = !film.arrivedAt && film.videoBytes !== null && !film.noRoom
  if (isWanted && !film.uploadId) {
    const upload = await objects.beginServerUpload({ orgId: runner.orgId, class: 'run_film', contentType: RUN_VIDEO_TYPE })
    const taken = await db.withOrg(
      runner.orgId,
      (tx) => tx.named('handoff.films.upload_begun')`
        update work_item_run_films set upload_id = ${upload.uploadId}, upload_object_id = ${upload.objectId} where org_id = ${tx.orgId} and id = ${film.id} and upload_id is null and arrived_at is null returning 1`,
      { name: 'handoff.films.upload_begun' },
    )
    // the same request at the same moment began one already, or the film was replaced
    if (taken.length === 0) await objects.abortServerUpload(upload).catch(() => {})
  }
  return { id: film.id, video: isWanted ? { partBytes: TRANSFER_PART_BYTES, partCount: transferPartCount(film.videoBytes!) } : null, pictures: wanted, arrived: film.arrivedAt !== null }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const startsWith = (bytes: Uint8Array, head: readonly number[]) => head.every((b, i) => bytes[i] === b)
const JPEG = [0xff, 0xd8, 0xff]
const WEBM = [0x1a, 0x45, 0xdf, 0xa3]

export async function receivePicture(deps: FilmDeps, runner: Runner, at: { filmId: string; place: number }, body: ReadableStream<Uint8Array> | null, declared: string): Promise<{ sizeBytes: number }> {
  const { db, objects } = deps
  const read = (tx: OrgTx) => own(tx, runner, at.filmId).then(async (film) => ({ film, picture: (await picturesOfFilm(tx, film.id)).find((p) => p.place === at.place) }))
  const { film, picture } = await db.withOrg(runner.orgId, read, { name: 'handoff.films.picture_read' })
  if (!picture) throw new ApiError('not_found')
  // the route's body limit is the largest picture, so it is held whole
  const bytes = new Uint8Array(await new Response(body).arrayBuffer())
  bodyBytesMoved(bytes.byteLength)
  if (sha256(bytes) !== declared) throw new ApiError('checksum_mismatch')
  if (!startsWith(bytes, JPEG)) throw refused('not_a_picture', 'A picture is a JPEG.')
  if (picture.pictureId !== null) return { sizeBytes: bytes.byteLength }
  await objects.putFromServer({ orgId: runner.orgId, class: 'run_film_picture', fileName: 'picture.jpg', contentType: RUN_PICTURE_TYPE, body: bytes, createdBy: null, ownerRef: `run_film:${film.id}` }, async (tx, row) => {
    const set = await tx.named('handoff.films.picture_set')`update work_item_run_film_pictures set picture_id = ${row.id} where org_id = ${tx.orgId} and film_id = ${film.id} and place = ${at.place} and picture_id is null returning 1`
    if (set.length === 0) throw conflict('picture_there', 'This picture is there already.')
  })
  return { sizeBytes: bytes.byteLength }
}

export async function receivePart(deps: FilmDeps, runner: Runner, at: { filmId: string; partNumber: number }, body: ReadableStream<Uint8Array> | null, declared: string): Promise<{ sizeBytes: number }> {
  const film = await deps.db.withOrg(runner.orgId, (tx) => own(tx, runner, at.filmId), { name: 'handoff.films.part_read' })
  const upload = uploadOf(runner.orgId, film)
  if (film.arrivedAt || film.videoBytes === null || !upload) throw conflict(film.arrivedAt ? 'film_there' : 'no_upload', 'No part of this film is waited for.')
  if (at.partNumber > transferPartCount(film.videoBytes)) throw refused('part_out_of_range', `This film has ${transferPartCount(film.videoBytes)} parts.`)
  const expected = transferPartLength(film.videoBytes, at.partNumber)
  const hash = createHash('sha256')
  let head: Uint8Array | null = null
  let size = 0
  const hashed = (body ?? new Response(new Uint8Array(0)).body!).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        head ??= chunk.slice(0, WEBM.length)
        hash.update(chunk)
        size += chunk.byteLength
        controller.enqueue(chunk)
      },
    }),
  )
  try {
    await deps.objects.putServerPart(upload, at.partNumber, hashed, expected)
  } catch (err) {
    if (err instanceof PartLengthError) throw refused('part_size', `Part ${at.partNumber} is ${expected} bytes long.`)
    if (err instanceof MultipartIncompleteError) {
      await forgetUpload(deps, runner.orgId, film)
      throw conflict('no_upload', 'The parts of this film are gone; begin it again.')
    }
    throw err
  }
  bodyBytesMoved(size)
  // a part that is sent again takes the place of the wrong one
  if (hash.digest('hex') !== declared) throw new ApiError('checksum_mismatch')
  if (at.partNumber === 1 && !(head && startsWith(head, WEBM))) throw refused('not_a_video', 'The video is a WebM file.')
  return { sizeBytes: size }
}

/** The next `begin` starts another upload. */
const forgetUpload = (deps: FilmDeps, orgId: string, film: Pick<FilmRow, 'id' | 'uploadId'>) =>
  deps.db.withOrg(orgId, (tx) => tx.named('handoff.films.upload_gone')`update work_item_run_films set upload_id = null, upload_object_id = null where org_id = ${tx.orgId} and id = ${film.id} and upload_id = ${film.uploadId}`, { name: 'handoff.films.upload_gone' })

export async function completeFilm(deps: FilmDeps, runner: Runner, filmId: string): Promise<RunFilmCompleted> {
  const { db, objects } = deps
  const film = await db.withOrg(runner.orgId, (tx) => own(tx, runner, filmId), { name: 'handoff.films.complete_read' })
  if (film.arrivedAt) return { id: film.id, video: film.videoId !== null }
  const arrived = async (tx: OrgTx, video: { id: string } | null, noRoom = film.noRoom) => {
    const run = await readRun(tx, film.runId, { lock: true })
    const set = await tx.named('handoff.films.arrived')`
      update work_item_run_films set arrived_at = ${new Date(deps.now())}, video_id = ${video?.id ?? null}, no_room = ${noRoom}, upload_id = null, upload_object_id = null
      where org_id = ${tx.orgId} and id = ${film.id} and arrived_at is null returning 1`
    if (!run || set.length === 0) throw conflict('film_replaced', 'This film is there already, or there is a later one.')
    await roundReported(tx, (await readRun(tx, run.id))!)
  }
  const without = (noRoom?: boolean) => db.withOrg(runner.orgId, (tx) => arrived(tx, null, noRoom), { name: 'handoff.films.arrived' })
  if (film.videoBytes === null || film.noRoom) {
    await without()
    return { id: film.id, video: false }
  }
  const upload = uploadOf(runner.orgId, film)
  if (!upload) throw conflict('no_upload', 'Nothing of the video of this film came; begin it again.')
  try {
    await objects.finishServerUpload(
      { ...upload, partCount: transferPartCount(film.videoBytes), sizeBytes: film.videoBytes, sha256: film.videoSha256, fileName: 'run.webm', contentType: RUN_VIDEO_TYPE, createdBy: null, ownerRef: `run_film:${film.id}`,
        lock: async (tx) => void (await readRun(tx, film.runId, { lock: true })) },
      (tx, row) => arrived(tx, row),
    )
    return { id: film.id, video: true }
  } catch (err) {
    if (isFull(err)) {
      await without(true)
      return { id: film.id, video: false }
    }
    if (err instanceof MultipartIncompleteError && err.reason !== 'upload_gone') throw conflict('parts_missing', 'Send every part of the video first.')
    if (err instanceof MultipartIncompleteError) {
      // the same request at the same moment joined them, or they are gone
      const now = await db.withOrg(runner.orgId, (tx) => own(tx, runner, filmId), { name: 'handoff.films.complete_read' })
      if (now.arrivedAt) return { id: film.id, video: now.videoId !== null }
      await forgetUpload(deps, runner.orgId, film)
      throw conflict('no_upload', 'The parts of this film are gone; begin it again.')
    }
    // what was joined was dropped with the failure: the next `begin` starts anew
    await forgetUpload(deps, runner.orgId, film)
    throw err
  }
}
