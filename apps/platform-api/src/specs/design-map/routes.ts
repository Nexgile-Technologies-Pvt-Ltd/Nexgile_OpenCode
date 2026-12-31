/**
 * MAP-1's routes (`SPECS_DESIGN_MAP_ROUTES`): a level of the map of a project's system, what is not to be touched beside a design
 * document (MAP-5), and "Update from the code".
 *
 * Whoever reads the project's designs sees the whole map: within a project no design is closed to some of its readers. A
 * guest of single documents, and somebody who works in one area only, have no right on the project's designs: 403 or 404, as
 * on the list of designs. A source of an oddity that is not theirs is not named here at all, and neither is what a difference says in code
 * that they may not open: the map has its number alone.
 *
 * `fromCode` reads the Git hosts and writes suggestions, each in its own transaction; what it does is in from-code/propose.ts. `change` writes
 * what a form of the map says into its document (change.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { DESIGN_MAP_LIMITS, type DesignMapRun, type SPECS_DESIGN_MAP_ROUTES } from '@nexgile/platform-client'
import { scopesOf } from '../../authz/authorize.ts'
import { scopesCover } from '../../authz/scopes.ts'
import { DIFFERENCES_FLAG } from '../../drift/differences/index.ts'
import { actionsOf } from '../../drift/differences/rights.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { personScopeCheck } from '../agent-jobs/person-scope.ts'
import { specsCheckOf } from '../authz.ts'
import { deputiesNow, standsInFor } from '../deputies/store.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { CATCH_UP_IN_REQUEST, catchUpDocumentFacts, hasFactsBehind } from '../document-facts.ts'
import { designsByFeature } from '../feature-designs/places.ts'
import { fullDepthOn } from '../full-depth.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { ODDITIES_FLAG } from '../open-points/oddities.ts'
import { OPEN_POINTS_FLAG } from '../open-points/service.ts'
import { shortRoom } from '../project-room.ts'
import { readDrawnMap } from '../recovery/store.ts'
import { readerOf } from '../requirement-sources.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { readAround } from './around.ts'
import { buildMap, levelOf, marksBeside, type PointPlace } from './build.ts'
import { changeMap } from './change.ts'
import { FROM_CODE, updateFromCode } from './from-code/propose.ts'
import { knownOf } from './known.ts'
import { pointsOf, readMap, waitingIn, type MapOptions } from './read.ts'

/** Each may read every connected repository and write a suggestion for each part. */
const FROM_CODE_REQUESTS: readonly RateLimitRule[] = [{ key: 'user', limit: DESIGN_MAP_LIMITS.fromCodePerMinute, windowSeconds: 60 }]

/** DGN-1: the last long run that drew the map; null: none did. */
async function runOfMap(tx: OrgTx, projectId: string, overviews: readonly string[]): Promise<DesignMapRun | null> {
  const drew = await readDrawnMap(tx, projectId, overviews)
  const drawn = drew?.map.drawn
  // the page that it drew is gone: what it says is of no map that is there
  if (!drawn || (drawn.document !== null && !overviews.includes(drawn.document.id))) return null
  const { id, madeMap, map } = drew
  return { id, drawnAt: drawn.at, madeMap, parts: drawn.parts, notRead: map.notRead, hidden: map.hidden, broken: map.broken, left: drawn.left }
}

export const mapOptionsOf = (deps: AppDeps) => (orgId: string): MapOptions => ({
  integrations: deps.flags.isEnabled('specs.integration_sheets', { orgId }),
  oddities: deps.flags.isEnabled(OPEN_POINTS_FLAG, { orgId }) && deps.flags.isEnabled(ODDITIES_FLAG, { orgId }) && { differences: deps.flags.isEnabled('specs.drift_differences', { orgId }), now: new Date(deps.now()) },
})

export function designMapHandlers(deps: AppDeps): Handlers<typeof SPECS_DESIGN_MAP_ROUTES> {
  const optionsOf = mapOptionsOf(deps)
  const scopeOf = personScopeCheck({ db: deps.db, git: deps.git })
  return {
    'specs.designMap.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const { userId, scopes } = readerOf(ctx.principal)
        const at = { orgId: params.orgId, userId }
        // every role on a project reads its tests, so what is left to ask is what a token's scopes leave of that
        const tests = deps.flags.isEnabled('specs.tests', at) && (!scopes || scopesCover(scopes, 'tests.read'))
        const read = () =>
          deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const map = buildMap(await readMap(tx, params.projectId, optionsOf(params.orgId)))
              const away = await standsInFor(tx, userId, params.projectId, deputiesNow(deps, params.orgId))
              const around = await readAround(tx, params.projectId, map, {
                show: query.show,
                differences: deps.flags.isEnabled(DIFFERENCES_FLAG, at),
                tests,
                runs: ctx.org?.projectGuest === undefined,
                me: [userId, ...away.map((p) => p.userId)],
                now: deps.now(),
                logger: deps.logger,
              })
              const level = levelOf(map, query.level, knownOf(map, around))
              const isInDepth = level?.level === 'system' && fullDepthOn(deps.flags, params.orgId, userId)
              const run = isInDepth ? await runOfMap(tx, params.projectId, level.documents.map((d) => d.id)) : null
              // DGN-5: how each feature works inside, or the place where somebody writes it
              const byFeature = isInDepth ? await designsByFeature(tx, params.projectId) : null
              const room = await shortRoom(tx, params.projectId, userId, 'designs', null, deps.now())
              return { level: level && { ...level, waiting: await waitingIn(tx, level.documents), ...(run ? { run } : {}), ...(byFeature ? { byFeature } : {}), ...(room ? { room } : {}) }, isBehind: (isInDepth || (tests && query.show === 'tests')) && (await hasFactsBehind(tx, params.projectId)) }
            },
            { userId, name: 'specs.designMap.read' },
          )
        let now = await read()
        if (now.isBehind) {
          // the criteria of a text that was written a moment ago, and that a feature has one
          await catchUpDocumentFacts(deps.db, params.orgId, { projectId: params.projectId }, CATCH_UP_IN_REQUEST)
          now = await read()
        }
        if (!now.level) throw new ApiError('not_found', 'The map has no such part. It may have another name by now: open the whole system.')
        return now.level
      },
    },

    'specs.designMap.marks': {
      // which code the reader may open is asked at the Git host, where that counts (BRN-4)
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const { userId } = readerOf(ctx.principal)
        const options = optionsOf(params.orgId)
        const { marks, isForParts, isGuest } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const found = options.oddities ? await pointsOf(tx, params.projectId, options.oddities) : []
            // most projects have none: their documents are not read for it
            if (found.length === 0) return { marks: [], isForParts: false, isGuest: false }
            const map = buildMap({ ...(await readMap(tx, params.projectId, { ...options, oddities: false })), points: found })
            const { isForParts, isGuest } = await actionsOf(tx, { userId, source: 'person', scopes: scopesOf(ctx.principal) ?? undefined }, params.projectId)
            return { marks: marksBeside(map, query), isForParts, isGuest }
          },
          { userId, name: 'specs.designMap.marks', ...(ctx.org?.projectGuest ? { files: 'nobody' as const, areas: true } : {}) },
        )
        const hasPlaces = marks.some((m) => m.places.length > 0)
        const readable = isForParts || isGuest ? new Set<string>() : hasPlaces ? ((await scopeOf({ ...params, userId }))?.readable ?? null) : null
        const isShown = (p: PointPlace) => readable === null || (p.repositoryId !== null && readable.has(p.repositoryId.toLowerCase()))
        return {
          items: marks.slice(0, DESIGN_MAP_LIMITS.entries).map(({ places, ...m }) => {
            const shown = places.filter(isShown)
            return { ...m, places: shown.map(({ repositoryId: _, ...p }) => p), hasHiddenPlaces: shown.length < places.length }
          }),
        }
      },
    },

    'specs.designMap.fromCode': {
      // the Git hosts are read and suggestions are written, each in its own transaction
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: FROM_CODE_REQUESTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const env = { ...coverageEnv(deps), suggestions: suggestionsEnv(deps), specs: specsContext(deps, ctx), check: specsCheckOf(deps) }
        const userId = actorOf(ctx).userId!
        const deep = fullDepthOn(deps.flags, params.orgId, userId) ? { readable: (await scopeOf({ ...params, userId }))?.readable ?? null } : null
        return updateFromCode(env, { ...actorOf(ctx), userId, ...FROM_CODE }, params, { ...optionsOf(params.orgId), deep })
      },
    },

    'specs.designMap.change': {
      // the text of a live document is changed, and its suggestion is kept, each in its own transaction
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const env = { suggestions: suggestionsEnv(deps), specs: specsContext(deps, ctx), check: specsCheckOf(deps) }
        return changeMap(env, { ...actorOf(ctx), userId: actorOf(ctx).userId! }, params, body, optionsOf(params.orgId))
      },
    },
  }
}
