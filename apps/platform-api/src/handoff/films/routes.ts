/**
 * The routes of the films of cloud runs (CWK-5).
 *
 * For who may see the run (`specs.project.view` on its project; anybody else gets 404, whichever part of the address they know):
 * - `specs.cloudRuns.film`: its pictures and what was done, in words, with the state of its video.
 * - `specs.cloudRuns.filmVideo`, `.filmPicture`: a redirect to a link of the object storage that ends after minutes. A video whose days
 *   are over answers 404 from that moment, also before the job has deleted it.
 * - `specs.cloudRuns.find`: where a run is, for the link in a pull request, which names nothing but the run (`/run/<id>`): looked for in the
 *   organisations of the person who is signed in, with the same right.
 *
 * For anybody with the address: `specs.cloudRuns.publicPicture`, the first picture as the pull request of a private repository shows it. A Git
 * host fetches it without a sign-in, so the address holds 32 random bytes; it is only served while the project shows the picture there
 * and the repository is private. The video is never served like that.
 *
 * For the runner of the workspace that made it (internal listener): `runner.runFilms.*` (receive.ts).
 */
import type { HANDOFF_ROUTES, ROUTES } from '@nexgile/platform-client'
import { CONTENT_SHA256_HEADER, RUN_PICTURE_TYPE } from '@nexgile/platform-client/internal'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef, Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'
import { storageOrigins } from '../../specs/attachments.ts'
import { SpecsNotFound, specsCheckOf } from '../../specs/authz.ts'
import { actorOf, traceProject } from '../../specs/http.ts'
import { itemKeyOf, readRun } from '../store.ts'
import { runResource } from '../run-resource.ts'
import { beginFilm, completeFilm, receivePart, receivePicture } from './receive.ts'
import { runVideoSettingsOf } from './settings.ts'
import { filmJson, organisationsOf, picturesOfFilm, publicPicture, readFilm, type FilmRow } from './store.ts'

export const FILM_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** A film has up to 23 pictures, and a person looks at a few of them. */
export const FILM_FILES: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** A Git host asks for the picture from few addresses, for all its readers. */
export const PUBLIC_PICTURES: RateLimitRule = { key: 'ip', limit: 600, windowSeconds: 60 }
const RUNNER_CALLS: RateLimitRule = { key: 'runner', limit: 120, windowSeconds: 60 }
const RUNNER_FILES: RateLimitRule = { key: 'runner', limit: 600, windowSeconds: 60 }

type FilmRoutes = 'specs.cloudRuns.film' | 'specs.cloudRuns.filmVideo' | 'specs.cloudRuns.filmPicture' | 'specs.cloudRuns.find' | 'specs.cloudRuns.publicPicture'

export function filmHandlers(deps: AppDeps): Pick<Handlers<typeof HANDOFF_ROUTES>, FilmRoutes> {
  const see = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: runResource } as const
  const filmOf = async (tx: Parameters<typeof readFilm>[0], params: { runId: string; filmId: string }): Promise<FilmRow> => {
    const film = await readFilm(tx, { id: params.filmId })
    if (!film || film.runId !== params.runId) throw new ApiError('not_found')
    return film
  }
  /** A redirect to the file that `pick` names, for as long as its film shows it. */
  const file = async (ctx: RequestContext, params: { orgId: string; runId: string; filmId: string }, pick: (tx: Parameters<typeof readFilm>[0], film: FilmRow) => Promise<string | null>) => {
    ctx.responseHeaders.set('Cache-Control', 'private, no-store')
    const object = await deps.db.withOrg(
      params.orgId,
      async (tx) => {
        const film = await filmOf(tx, params)
        traceProject(ctx, film.projectId)
        const id = await pick(tx, film)
        return id && deps.objects.find(tx, id)
      },
      { name: 'handoff.films.file' },
    )
    if (!object || object.state !== 'ready') throw new ApiError('not_found')
    return { location: (await deps.objects.signDownload(object)).url }
  }
  return {
    'specs.cloudRuns.film': {
      authz: see,
      rateLimit: FILM_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const film = await filmOf(tx, params)
        traceProject(ctx, film.projectId)
        return filmJson(tx, film, runVideoSettingsOf(film.settings), deps.now())
      },
    },

    'specs.cloudRuns.filmVideo': {
      authz: { ...see, transaction: 'authz-only' },
      rateLimit: FILM_FILES,
      audit: null,
      redirectOrigins: storageOrigins,
      handle: (ctx, { params }) =>
        file(ctx, params, async (tx, film) => ((await filmJson(tx, film, runVideoSettingsOf(film.settings), deps.now())).video === 'there' ? film.videoId : null)),
    },

    'specs.cloudRuns.filmPicture': {
      authz: { ...see, transaction: 'authz-only' },
      rateLimit: FILM_FILES,
      audit: null,
      redirectOrigins: storageOrigins,
      handle: (ctx, { params }) => file(ctx, params, async (tx, film) => (await picturesOfFilm(tx, film.id)).find((p) => p.place === params.place)?.pictureId ?? null),
    },

    'specs.cloudRuns.find': {
      authz: async () => 'allow',
      rateLimit: FILM_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { userId } = actorOf(ctx)
        const check = specsCheckOf(deps)
        for (const org of await deps.db.withUser(userId, (tx) => organisationsOf(tx, userId), { name: 'handoff.runs.find_organisations' })) {
          const place = await deps.db.withOrg(
            org.id,
            async (tx) => {
              const run = await readRun(tx, params.runId)
              if (!run) return null
              try {
                await check(tx, { userId, source: 'person' }, 'project.view', { projectId: run.projectId })
              } catch (err) {
                if (err instanceof SpecsNotFound) return null
                throw err
              }
              return { orgSlug: org.slug, projectKey: run.projectKey, itemKey: itemKeyOf(run), runId: run.id }
            },
            { userId, name: 'handoff.runs.find' },
          )
          if (place) {
            deps.addressLists.require(ctx.principal, org.id)
            return place
          }
        }
        throw new ApiError('not_found')
      },
    },

    'specs.cloudRuns.publicPicture': {
      authz: { public: 'the first picture of a run in the pull request of a private repository, which its Git host fetches without a sign-in: found by 32 random bytes; the token must belong to :orgId or the route answers 404' },
      rateLimit: PUBLIC_PICTURES,
      audit: null,
      async handle(ctx, { params }) {
        // the kill switch of the runs shuts this door too: whoever looks has no session to end
        const off = deps.flags.firstDisabled(['specs.enabled', 'specs.run_in_cloud'], { orgId: params.orgId })
        if (off) throw new ApiError('feature_disabled', undefined, { details: { flag: off } })
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const found = await publicPicture(tx, params.file.slice(0, -'.jpg'.length))
            return found && runVideoSettingsOf(found.settings).pictureInPullRequest ? deps.objects.find(tx, found.pictureId) : null
          },
          { name: 'handoff.films.public_picture' },
        )
        if (!object || object.state !== 'ready') throw new ApiError('not_found')
        // the hosts keep a copy; an hour, so that a picture that is not shown any more goes from theirs too
        ctx.responseHeaders.set('Cache-Control', 'public, max-age=3600')
        ctx.responseHeaders.set('Content-Length', String(object.sizeBytes))
        return { body: await deps.objects.read(params.orgId, object.id), contentType: RUN_PICTURE_TYPE }
      },
    },
  }
}

type RunnerRoutes = 'runner.runFilms.begin' | 'runner.runFilms.picture' | 'runner.runFilms.part' | 'runner.runFilms.complete'

/** The SHA-256 a runner says of what it sends. */
function declaredSha(ctx: RequestContext): string {
  const sha = (ctx.headers.get(CONTENT_SHA256_HEADER) ?? '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new ApiError('bad_request', `A file carries its SHA-256 in ${CONTENT_SHA256_HEADER}.`, { details: { reason: 'part_sha256_missing' } })
  return sha
}

/** A run belongs to a workspace, and is filmed there or in the machine of its thread (MCH-1). */
const runOf = (ctx: RequestContext) => {
  const { orgId, homeWorkspaceId } = runnerPrincipal(ctx)
  return { orgId, workspaceId: homeWorkspaceId }
}

export function filmRunnerHandlers(deps: AppDeps): { [K in RunnerRoutes]: HandlerDef<(typeof ROUTES)[K]> } {
  const none = 'a try of a run is shown where the run is; what was asked for and by whom is audited with the run (work_item.cloud_run_*), and the stored video as object.uploaded'
  return {
    'runner.runFilms.begin': {
      authz: runnerRoute,
      rateLimit: RUNNER_CALLS,
      audit: { none },
      handle: (ctx, { body }) => beginFilm(deps, runOf(ctx), body),
    },
    'runner.runFilms.picture': {
      authz: runnerRoute,
      rateLimit: RUNNER_FILES,
      audit: { none },
      handle: (ctx, { params, bodyStream }) => receivePicture(deps, runOf(ctx), params, bodyStream ?? null, declaredSha(ctx)),
    },
    'runner.runFilms.part': {
      authz: runnerRoute,
      rateLimit: RUNNER_FILES,
      audit: { none },
      handle: (ctx, { params, bodyStream }) => receivePart(deps, runOf(ctx), params, bodyStream ?? null, declaredSha(ctx)),
    },
    'runner.runFilms.complete': {
      authz: runnerRoute,
      rateLimit: RUNNER_CALLS,
      audit: { none },
      async handle(ctx, { params }) {
        const p = runnerPrincipal(ctx)
        const done = await completeFilm(deps, runOf(ctx), params.filmId)
        ctx.log.info('The film of a cloud run arrived', { event: 'handoff.film_arrived', film_id: done.id, video: done.video, workspace_id: p.workspaceId, org_id: p.orgId })
        return done
      },
    },
  }
}
