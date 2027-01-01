/**
 * The films of how the changes of cloud runs were tried out (CWK-5): `work_item_run_films`, one for the last try of each round, and
 * `work_item_run_film_pictures`. A film is one of a try as long as both say the same time (`time`, `tried_at`): a try that came later than
 * its film, or the other way around, finds its own. `receive.ts` takes them from the runners, `keep.ts` ends them.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { RUN_VIDEO_SETTING_DEFAULTS, type CloudRunFilm, type CloudRunFilmNote, type RunFilmStep, type RunVideoSettings } from '@nexgile/platform-client'

/** What a run reads of the film of a try. Times are Postgres's JSON of a timestamp. */
export interface TryFilmRow {
  id: string
  hasVideo: boolean
  /** The workspace made a video. */
  isFilmed: boolean
  noRoom: boolean
  createdAt: string
  arrivedAt: string | null
  /** The places of the pictures that came. */
  pictures: number[]
  pictureToken: string
}

/** `film` of the try `t`, for a query over `work_item_run_tries t`. */
export const filmOfTry = (tx: OrgTx) => tx.fragment`
  (select json_build_object('id', f.id, 'hasVideo', f.video_id is not null, 'isFilmed', f.seconds is not null, 'noRoom', f.no_room, 'createdAt', f.created_at, 'arrivedAt', f.arrived_at, 'pictureToken', f.picture_token,
     'pictures', (select coalesce(json_agg(p.place order by p.place), '[]'::json) from work_item_run_film_pictures p where p.org_id = f.org_id and p.film_id = f.id and p.picture_id is not null))
   from work_item_run_films f where f.org_id = t.org_id and f.run_id = t.run_id and f.round = t.round and f.time = t.time and f.tried_at = t.tried_at)`

/** How long a film may be on its way until it counts as lost. */
export const FILM_ARRIVES_MS = 3_600_000
const DAY_MS = 86_400_000

/** Until when a video that came at `arrivedAt` is kept. */
export const videoUntil = (arrivedAt: string | Date, days: number): number => new Date(arrivedAt).getTime() + days * DAY_MS

/** For how many days the project `p` of a query keeps videos, as `runVideoSettingsOf` reads it. */
export const videoDays = (tx: Pick<Tx, 'fragment'>) => tx.fragment`
  (case when p.settings->'runVideos'->>'days' ~ '^[0-9]{1,3}$' then (p.settings->'runVideos'->>'days')::int else ${RUN_VIDEO_SETTING_DEFAULTS.days}::int end)`

/** How long the video of the try `t` of a run of the project `p` is; null when nobody can watch one now. */
export const watchableSeconds = (tx: OrgTx, now: Date) => tx.fragment`
  (select y.seconds from work_item_run_films y where y.org_id = t.org_id and y.run_id = t.run_id and y.round = t.round and y.time = t.time and y.tried_at = t.tried_at
     and y.video_id is not null and y.arrived_at > ${now}::timestamptz - make_interval(days => ${videoDays(tx)}))`

/** What is said of its film; null for a try without one. `triedAt`, `isFilmed`: what the try itself says. */
export function filmNote(film: Omit<TryFilmRow, 'pictureToken'> | null, tried: { at: string; isFilmed: boolean }, { days }: Pick<RunVideoSettings, 'days'>, now: number): CloudRunFilmNote | null {
  const comes = (since: string) => now - new Date(since).getTime() < FILM_ARRIVES_MS
  if (!film) return tried.isFilmed && comes(tried.at) ? { id: null, video: 'coming', noRoom: false, until: null, pictures: 0 } : null
  const { id, noRoom, isFilmed, hasVideo, arrivedAt, createdAt } = film
  const note = { id, noRoom, until: null, pictures: film.pictures.length }
  if (!isFilmed || noRoom) return { ...note, video: 'none' }
  if (!arrivedAt) return { ...note, video: comes(createdAt) ? 'coming' : 'none' }
  const until = videoUntil(arrivedAt, days)
  return hasVideo && now < until ? { ...note, video: 'there', until: new Date(until).toISOString() } : { ...note, video: 'gone' }
}

export interface FilmRow {
  id: string
  runId: string
  round: number
  time: number
  triedAt: Date
  width: number
  height: number
  seconds: number | null
  videoBytes: number | null
  videoSha256: string | null
  videoId: string | null
  steps: RunFilmStep[]
  uploadId: string | null
  uploadObjectId: string | null
  noRoom: boolean
  createdAt: Date
  arrivedAt: Date | null
  /** Of the run's project. */
  projectId: string
  settings: unknown
  workspaceId: string
}

/** A film with its run's project. `lock` takes its row until the transaction ends. */
export async function readFilm(tx: OrgTx, by: { id: string } | { runId: string; round: number }, opts: { lock?: boolean } = {}): Promise<FilmRow | null> {
  const where = 'id' in by ? tx.fragment`f.id = ${by.id}` : tx.fragment`f.run_id = ${by.runId} and f.round = ${by.round}`
  const rows = await tx.named('handoff.films.get')<FilmRow>`
    select f.id, f.run_id as "runId", f.round, f.time, f.tried_at as "triedAt", f.width, f.height, f.seconds, f.video_bytes as "videoBytes", f.video_sha256 as "videoSha256", f.video_id as "videoId", f.steps,
      f.upload_id as "uploadId", f.upload_object_id as "uploadObjectId", f.no_room as "noRoom", f.created_at as "createdAt", f.arrived_at as "arrivedAt", r.project_id as "projectId", r.workspace_id as "workspaceId", p.settings
    from work_item_run_films f join work_item_runs r on r.org_id = f.org_id and r.id = f.run_id join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
    where f.org_id = ${tx.orgId} and ${where} ${opts.lock ? tx.fragment`for update of f` : tx.fragment``}`
  return rows[0] ?? null
}

export interface FilmPictureRow {
  place: number
  line: number | null
  extra: number | null
  pictureId: string | null
}
export async function picturesOfFilm(tx: OrgTx, filmId: string): Promise<FilmPictureRow[]> {
  return [...(await tx.named('handoff.films.pictures')<FilmPictureRow>`select place, line, extra, picture_id as "pictureId" from work_item_run_film_pictures where org_id = ${tx.orgId} and film_id = ${filmId} order by place`)]
}

/** The film with its pictures and steps, as who may see the run reads it. */
export async function filmJson(tx: OrgTx, film: FilmRow, settings: Pick<RunVideoSettings, 'days'>, now: number): Promise<CloudRunFilm> {
  const pictures = (await picturesOfFilm(tx, film.id)).filter((p) => p.pictureId !== null)
  const { id, noRoom, seconds } = film
  const note = filmNote(
    { id, noRoom, hasVideo: film.videoId !== null, isFilmed: seconds !== null, createdAt: film.createdAt.toISOString(), arrivedAt: film.arrivedAt?.toISOString() ?? null, pictures: pictures.map((p) => p.place) },
    { at: film.triedAt.toISOString(), isFilmed: true },
    settings,
    now,
  )!
  return { ...note, id, runId: film.runId, round: film.round, width: film.width, height: film.height, seconds, pictures: pictures.map(({ place, line, extra }) => ({ place, line, extra })), steps: film.steps }
}

/** The organisations a person is in. */
export async function organisationsOf(tx: Pick<Tx, 'named'>, userId: string): Promise<Array<{ id: string; slug: string }>> {
  return [...(await tx.named('handoff.films.my_organisations')<{ id: string; slug: string }>`
    select o.id, o.slug from memberships m join organizations o on o.id = m.org_id where m.user_id = ${userId} and o.deleted_at is null order by o.id`)]
}

/**
 * The picture that a Git host asks for with the film's token: the first one, while the project shows it there and the repository is private.
 * One of an organisation that is suspended, or whose own key was taken away, is shown to nobody.
 */
export async function publicPicture(tx: OrgTx, token: string): Promise<{ pictureId: string; settings: unknown } | null> {
  const rows = await tx.named('handoff.films.public_picture')<{ pictureId: string; settings: unknown }>`
    select i.picture_id as "pictureId", p.settings
    from work_item_run_films f join work_item_runs r on r.org_id = f.org_id and r.id = f.run_id join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
      join repositories g on g.org_id = r.org_id and g.id = r.repository_id
      join organizations o on o.id = f.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
      join lateral (select picture_id from work_item_run_film_pictures i where i.org_id = f.org_id and i.film_id = f.id and i.picture_id is not null order by i.place limit 1) i on true
    where f.org_id = ${tx.orgId} and f.picture_token = ${token} and g.private and g.removed_at is null and p.archived_at is null`
  return rows[0] ?? null
}
