/**
 * How long the films of cloud runs are kept (CWK-5): `handoff.films.sweep`, once a day.
 *
 * - A video whose days are over goes: `spec_projects.settings.runVideos.days` (90 by default) after it came. The pictures stay as long as
 *   the run. A person sees "gone" from the hour on (`filmNote`), so this only frees the storage.
 * - A film of a try that no run shows any more, a day after it came: the round was tried again and that try has no film.
 * - An upload that nobody finished for a day: what came of it stays, without the video.
 * - Files whose film is gone, because the run, the item, the project or the film went.
 */
import type { JobRegistry, JobContext } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { deleteFilm } from './receive.ts'
import { readFilm, videoDays, videoUntil } from './store.ts'
import { runVideoSettingsOf } from './settings.ts'

export const FILMS_SWEEP_JOB = 'handoff.films.sweep'
const DAY_MS = 86_400_000
/** What one run of the job takes of each kind; the next day takes the rest. */
const AT_ONCE = 2000

export interface FilmKeepDeps {
  objects: Pick<ObjectsService, 'delete' | 'abortServerUpload'>
}
export interface FilmsSwept {
  videos: number
  films: number
  uploads: number
  files: number
}

export async function sweepFilms(deps: FilmKeepDeps, ctx: Pick<JobContext, 'db' | 'signal'> & { now(): Date }): Promise<FilmsSwept> {
  const now = ctx.now()
  const before = new Date(now.getTime() - DAY_MS)
  const out: FilmsSwept = { videos: 0, films: 0, uploads: 0, files: 0 }
  type Of = { orgId: string; id: string }
  const found = await ctx.db.system(
    'retention.sweep',
    async (tx) => ({
      videos: await tx.named('handoff.films.sweep_videos')<Of>`
        select f.org_id as "orgId", f.id from work_item_run_films f join work_item_runs r on r.org_id = f.org_id and r.id = f.run_id join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
        where f.video_id is not null
          and f.arrived_at <= ${now}::timestamptz - make_interval(days => ${videoDays(tx)})
        order by f.arrived_at limit ${AT_ONCE}`,
      films: await tx.named('handoff.films.sweep_films')<Of>`
        select f.org_id as "orgId", f.id from work_item_run_films f
        where f.created_at < ${before} and not exists (select 1 from work_item_run_tries t where t.org_id = f.org_id and t.run_id = f.run_id and t.round = f.round and t.time = f.time and t.tried_at = f.tried_at)
        order by f.created_at limit ${AT_ONCE}`,
      uploads: await tx.named('handoff.films.sweep_uploads')<Of>`select org_id as "orgId", id from work_item_run_films where arrived_at is null and created_at < ${before} order by created_at limit ${AT_ONCE}`,
      files: await tx.named('handoff.films.sweep_files')<Of>`
        select o.org_id as "orgId", o.id from objects o
        where o.class in ('run_film', 'run_film_picture') and o.state = 'ready' and o.created_at < ${before}
          and not exists (select 1 from work_item_run_films f where f.video_id = o.id) and not exists (select 1 from work_item_run_film_pictures p where p.picture_id = o.id)
        order by o.created_at limit ${AT_ONCE}`,
    }),
    { name: 'handoff.films.sweep' },
  )
  for (const { orgId, id } of found.videos) {
    if (ctx.signal.aborted) return out
    out.videos += await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const film = await readFilm(tx, { id }, { lock: true })
        // the project may keep them longer by now
        if (!film?.videoId || !film.arrivedAt || videoUntil(film.arrivedAt, runVideoSettingsOf(film.settings).days) > now.getTime()) return 0
        await deps.objects.delete(tx, orgId, film.videoId)
        await tx.named('handoff.films.video_over')`update work_item_run_films set video_id = null where org_id = ${orgId} and id = ${id}`
        return 1
      },
      { name: 'handoff.films.sweep_video' },
    )
  }
  for (const { orgId, id } of found.films) {
    if (ctx.signal.aborted) return out
    out.films += await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const film = await readFilm(tx, { id }, { lock: true })
        if (!film) return 0
        await deleteFilm(tx, deps.objects, film)
        return 1
      },
      { name: 'handoff.films.sweep_film' },
    )
  }
  for (const { orgId, id } of found.uploads) {
    if (ctx.signal.aborted) return out
    const over = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const film = await readFilm(tx, { id }, { lock: true })
        if (!film || film.arrivedAt) return null
        await tx.named('handoff.films.upload_over')`
          update work_item_run_films set arrived_at = ${now}, seconds = null, video_bytes = null, video_sha256 = null, upload_id = null, upload_object_id = null where org_id = ${orgId} and id = ${id}`
        return film
      },
      { name: 'handoff.films.sweep_upload' },
    )
    if (!over) continue
    out.uploads++
    if (over.uploadId && over.uploadObjectId) await deps.objects.abortServerUpload({ orgId, class: 'run_film', objectId: over.uploadObjectId, uploadId: over.uploadId }).catch(() => {})
  }
  for (const { orgId, id } of found.files) {
    if (ctx.signal.aborted) return out
    await ctx.db.withOrg(orgId, (tx) => deps.objects.delete(tx, orgId, id), { name: 'handoff.films.sweep_file' })
    out.files++
  }
  return out
}

export function registerFilmJobs(registry: JobRegistry, deps: () => FilmKeepDeps): void {
  if (registry.has(FILMS_SWEEP_JOB)) return
  registry.register(FILMS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 24 * 3600 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const swept = await sweepFilms(deps(), ctx)
      if (Object.values(swept).some((n) => n > 0)) ctx.log.info('Videos of cloud runs whose time was over were deleted', { event: 'handoff.films_swept', ...swept })
    },
  })
}
