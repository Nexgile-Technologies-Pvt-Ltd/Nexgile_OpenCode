/**
 * SRC-2 (#893): the routes of the connections to document systems (`knowledge.connect`: Owners and Admins; another
 * member gets 403, someone outside the organisation 404). The rules are in service.ts.
 *
 * Creating, checking, resuming, changing the credential and choosing places call the document system, so these routes
 * authorize in a transaction of their own and do the rest in the service's. How often an organisation may try a
 * credential or an address is counted once the person is authorized, refused tries included, so the routes cannot be
 * used to guess a secret or to look around in a network.
 *
 * SRC-4.2 (#902): choosing what a source reads (choose.ts). Finding a place and counting it call the document system too;
 * the numbers and the start do not. SRC-6 (#908): so do who reads the copies, and the names of those that nobody reads,
 * and how many there are in the organisation (SRC-7).
 */
import type { OrgTx } from '@nexgile/db'
import { isChatKind, TRY_SWITCHES, type KNOWLEDGE_CONNECTION_ROUTES, type KnowledgeConnection } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf } from '../../specs/http.ts'
import { placeJson } from '../connectors/folder-picker.ts'
import { siteOf } from '../connectors/sharepoint.ts'
import type { KnowledgeContext } from '../files.ts'
import { choiceOf, countSource, discardPreview, findPlaces, PLACE_REQUESTS_PER_ORG_HOUR, previewOf, PREVIEWS_PER_ORG_HOUR, recountSource, startSource, type ChooseDeps } from './choose.ts'
import { changeSourceReaders, readersOf } from '../readers/rules.ts'
import { closedFiles, unreadFiles } from '../readers/closed.ts'
import { setOriginals } from '../source-originals.ts'
import { lookAgainAs } from '../systems/people.ts'
import { signInsOf } from '../systems/store.ts'
import { KNOWLEDGE_THREADS_FLAG, threadsOn } from '../threads/routes.ts'
import { findConnection, kindOfSource } from './store.ts'
import {
  changeCredential,
  checkNow,
  CONNECTION_CHECKS_PER_ORG_HOUR,
  CONNECTION_TRIES_PER_ORG_HOUR,
  createConnection,
  findPlace,
  getConnection,
  getConnections,
  getConnectionStates,
  lookAfterConnection,
  pauseConnection,
  removeConnection,
  resumeConnection,
  setConnectionStates,
  setConnectionOwner,
  setConnectionValidity,
  updateConnection,
  type ConnectionCaller,
} from './service.ts'

const CONNECTED_SOURCES_FLAG = TRY_SWITCHES.sharepoint
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
/** A page of spaces after another, and the numbers every two seconds. */
const LOOKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const PER_ORG_HOUR = { checks: CONNECTION_CHECKS_PER_ORG_HOUR, tries: CONNECTION_TRIES_PER_ORG_HOUR, places: PLACE_REQUESTS_PER_ORG_HOUR, previews: PREVIEWS_PER_ORG_HOUR } as const
const SOURCE_ROWS = 'connections/choose.ts writes specs.knowledge.source_counted, source_created and source_filters_changed in the transaction of the change'
const OWN_ROWS = 'connections/service.ts writes its own audit rows (specs.knowledge.connection_*) in the transaction of each change'

export function knowledgeConnectionHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_CONNECTION_ROUTES> {
  const connections = deps.knowledgeConnections
  const choosing: ChooseDeps = { connections, config: deps.config.knowledge, quotas: deps.usage.quotas, textOnly: (orgId) => deps.flags.isEnabled('specs.knowledge_text_only', { orgId }) }
  const context = (ctx: RequestContext): KnowledgeContext => ({
    audit: deps.auditSink,
    config: deps.config.knowledge,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
  })
  const callerOf = (ctx: RequestContext, orgId: string): ConnectionCaller => {
    const { userId, meta } = actorOf(ctx)
    return { orgId, userId, meta }
  }
  const quota = async (of: keyof typeof PER_ORG_HOUR, orgId: string) => {
    const key = `specs.knowledge_connections.${of}`
    const hit = await deps.rateLimitStore.hit(`${key}:${orgId}`, PER_ORG_HOUR[of], 3600)
    if (hit.allowed) return
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: key })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
  /** Where each person signs in, whether the one who asks has done so. */
  const readBy = async (ctx: RequestContext, orgId: string, found: readonly KnowledgeConnection[], here?: OrgTx): Promise<KnowledgeConnection[]> => {
    if (!found.some((c) => c.signIn)) return [...found]
    const look = (tx: OrgTx) => signInsOf(tx, actorOf(ctx).userId, deps.now())
    const signIns = await (here ? look(here) : deps.db.withOrg(orgId, look, { name: 'knowledge.connections.own_sign_in' }))
    return found.map((c) => (c.signIn ? { ...c, signIn: signIns.get(c.id) ?? { mine: 'needed', people: 0 } } : c))
  }
  const answer = async (ctx: RequestContext, orgId: string, found: KnowledgeConnection, here?: OrgTx) => ({ connection: (await readBy(ctx, orgId, [found], here))[0]! })
  /** SWI-2: each document system is opened by itself, so the switch of the route says only that one of them is. What is not there is a 404 of the route. */
  const requireOpen = async (tx: OrgTx, of: { connectionId: string } | { sourceId: string }): Promise<void> => {
    const kind = 'connectionId' in of ? (await findConnection(tx, of.connectionId))?.kind : await kindOfSource(tx, of.sourceId)
    if (kind && !deps.flags.isPlaceOn(CONNECTED_SOURCES_FLAG, kind, { orgId: tx.orgId })) throw new ApiError('feature_disabled', 'Folders of this system are turned off for now.', { details: { flag: CONNECTED_SOURCES_FLAG } })
  }
  const requireOpenAt = (orgId: string, connectionId: string) => deps.db.withOrg(orgId, (tx) => requireOpen(tx, { connectionId }), { name: 'knowledge.connections.is_open' })
  const authz = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const calls = { ...authz, transaction: 'authz-only' } as const

  return {
    'specs.knowledgeConnections.list': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return { connections: await readBy(ctx, params.orgId, await getConnections(tx, deps.now()), tx) }
      },
    },

    'specs.knowledgeConnections.create': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        if (isChatKind(body.kind) && !threadsOn(deps, params.orgId, body.kind)) throw new ApiError('feature_disabled', 'Connecting a chat is turned off for now.', { details: { flag: KNOWLEDGE_THREADS_FLAG } })
        await quota('tries', params.orgId)
        return answer(ctx, params.orgId, await createConnection(connections, context(ctx), callerOf(ctx, params.orgId), body))
      },
    },

    'specs.knowledgeConnections.get': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return answer(ctx, params.orgId, await getConnection(tx, params.connectionId, deps.now()), tx)
      },
    },

    'specs.knowledgeConnections.update': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        if (body.places !== undefined) await quota('checks', params.orgId)
        return answer(ctx, params.orgId, await updateConnection(connections, callerOf(ctx, params.orgId), params.connectionId, body))
      },
    },

    'specs.knowledgeConnections.delete': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, query }) {
        const removed = await removeConnection(orgScope(ctx).tx, connections, context(ctx), callerOf(ctx, params.orgId), params.connectionId, query.copies)
        ctx.log.info('Knowledge connection removed', { event: 'knowledge.connection_removed', connection_id: params.connectionId, copies: query.copies, ...removed })
        return undefined
      },
    },

    'specs.knowledgeConnections.check': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await quota('checks', params.orgId)
        const caller = callerOf(ctx, params.orgId)
        const checked = await checkNow(connections, caller, params.connectionId)
        return answer(ctx, params.orgId, checked.signIn && checked.kind === 'mcp' ? await lookAgainAs(connections, caller, checked) : checked)
      },
    },

    'specs.knowledgeConnections.setCredential': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await quota('tries', params.orgId)
        return answer(ctx, params.orgId, await changeCredential(connections, callerOf(ctx, params.orgId), params.connectionId, body))
      },
    },

    'specs.knowledgeConnections.pause': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return answer(ctx, params.orgId, await pauseConnection(tx, connections, callerOf(ctx, params.orgId), params.connectionId), tx)
      },
    },

    // SRC-9: also while the feature is off: it calls nothing
    'specs.knowledgeConnections.lookAfter': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return answer(ctx, params.orgId, await lookAfterConnection(connections, callerOf(ctx, params.orgId), tx, params.connectionId), tx)
      },
    },

    'specs.knowledgeConnections.resume': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await quota('checks', params.orgId)
        return answer(ctx, params.orgId, await resumeConnection(connections, callerOf(ctx, params.orgId), params.connectionId))
      },
    },

    'specs.knowledgeConnections.places': {
      authz: calls,
      rateLimit: LOOKS,
      audit: null,
      async handle(_ctx, { params, query }) {
        await requireOpenAt(params.orgId, params.connectionId)
        await quota('places', params.orgId)
        return findPlaces(choosing, params.orgId, params.connectionId, query)
      },
    },

    'specs.knowledgeConnections.findPlace': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        await requireOpenAt(params.orgId, params.connectionId)
        await quota('checks', params.orgId)
        const { place, missingRights } = await findPlace(connections, callerOf(ctx, params.orgId), params.connectionId, body.address)
        return { place: placeJson(siteOf(place)), missingRights }
      },
    },

    'specs.knowledgeConnections.createSource': {
      authz: calls,
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, body }) {
        await requireOpenAt(params.orgId, params.connectionId)
        await quota('previews', params.orgId)
        const preview = await countSource(choosing, context(ctx), callerOf(ctx, params.orgId), params.connectionId, body)
        ctx.log.info('Knowledge source is counted', { event: 'knowledge.source_counted', source_id: preview.sourceId, connection_id: params.connectionId, project_id: preview.projectId })
        return { preview }
      },
    },

    'specs.knowledgeConnections.choice': {
      authz,
      rateLimit: LOOKS,
      audit: null,
      async handle(ctx, { params }) {
        return { choice: await choiceOf(orgScope(ctx).tx, callerOf(ctx, params.orgId), params.sourceId) }
      },
    },

    'specs.knowledgeConnections.recount': {
      authz,
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, body }) {
        await requireOpen(orgScope(ctx).tx, { sourceId: params.sourceId })
        await quota('previews', params.orgId)
        const preview = await recountSource(orgScope(ctx).tx, choosing, context(ctx), callerOf(ctx, params.orgId), params.sourceId, body.filters)
        ctx.log.info('Knowledge source is counted', { event: 'knowledge.source_counted', source_id: preview.sourceId, connection_id: preview.connectionId, project_id: preview.projectId })
        return { preview }
      },
    },

    'specs.knowledgeConnections.discard': {
      authz,
      rateLimit: CHANGES,
      audit: { none: 'nothing of it was copied: that it was counted is in the log (specs.knowledge.source_counted)' },
      async handle(ctx, { params }) {
        await discardPreview(orgScope(ctx).tx, callerOf(ctx, params.orgId), params.sourceId, new Date(deps.now()))
        return undefined
      },
    },

    'specs.knowledgeConnections.preview': {
      authz,
      rateLimit: LOOKS,
      audit: null,
      async handle(ctx, { params }) {
        return { preview: await previewOf(orgScope(ctx).tx, choosing, params.sourceId) }
      },
    },

    'specs.knowledgeConnections.start': {
      authz,
      rateLimit: CHANGES,
      audit: { none: SOURCE_ROWS },
      async handle(ctx, { params, body }) {
        // SRC-8: sharing from the start is sharing, so it stops with the same kill switch
        if (body.projects && !deps.flags.isEnabled('specs.knowledge_shared_sources', { orgId: params.orgId, userId: actorOf(ctx).userId })) {
          throw new ApiError('feature_disabled', 'Sharing a source with projects is turned off for now.', { details: { flag: 'specs.knowledge_shared_sources' } })
        }
        await requireOpen(orgScope(ctx).tx, { sourceId: params.sourceId })
        const { source, started } = await startSource(orgScope(ctx).tx, choosing, context(ctx), callerOf(ctx, params.orgId), params.sourceId, body)
        if (started) ctx.log.info('Knowledge source started', { event: 'knowledge.source_started', source_id: source.id, project_id: source.projectId, kind: source.kind })
        return { source }
      },
    },

    // SRC-6: who reads what a source copies
    'specs.knowledgeConnections.readers.get': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return readersOf(orgScope(ctx).tx, params.sourceId)
      },
    },

    'specs.knowledgeConnections.readers.set': {
      authz,
      rateLimit: CHANGES,
      audit: { none: 'readers/rules.ts writes specs.knowledge.source_readers_set in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { source, changed, files } = await changeSourceReaders(orgScope(ctx).tx, context(ctx), callerOf(ctx, params.orgId), params.sourceId, body)
        if (changed) ctx.log.info('Readers of a knowledge source set', { event: 'knowledge.source_readers_set', source_id: source.id, project_id: source.projectId, rule: body.rule, files })
        return { source }
      },
    },

    // SRC-11: also while its switch is off, which refuses `at_source` only, so that a source can always be copied again
    'specs.knowledgeConnections.originals.set': {
      authz,
      rateLimit: CHANGES,
      audit: { none: 'source-originals.ts writes specs.knowledge.source_originals_set in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { source, changed, files, bytes } = await setOriginals(orgScope(ctx).tx, choosing, context(ctx), callerOf(ctx, params.orgId), params.sourceId, body.originals, new Date(deps.now()))
        if (changed) ctx.log.info('A knowledge source keeps other bytes', { event: 'knowledge.source_originals_set', source_id: source.id, project_id: source.projectId, originals: body.originals, files, bytes })
        return { source }
      },
    },

    'specs.knowledgeConnections.closedFiles': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        // 404 for a source that is not there, and a script's, which has none
        await readersOf(tx, params.sourceId)
        return closedFiles(tx, params.sourceId, query)
      },
    },

    'specs.knowledgeConnections.unreadFiles': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return unreadFiles(orgScope(ctx).tx)
      },
    },

    'specs.knowledgeConnections.states.get': {
      authz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return getConnectionStates(orgScope(ctx).tx, params.connectionId)
      },
    },

    'specs.knowledgeConnections.states.set': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        return setConnectionStates(connections, callerOf(ctx, params.orgId), orgScope(ctx).tx, params.connectionId, body)
      },
    },

    'specs.knowledgeConnections.validity.set': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        return answer(ctx, params.orgId, await setConnectionValidity(connections, callerOf(ctx, params.orgId), orgScope(ctx).tx, params.connectionId, body), orgScope(ctx).tx)
      },
    },

    // SRC-10: the code is told here once, and is in no log and no audit row
    'specs.knowledgeConnections.pairingCode': {
      authz,
      rateLimit: CHANGES,
      audit: { none: 'relay/service.ts writes specs.knowledge.relay_code_made in the transaction of the change' },
      async handle(ctx, { params }) {
        await quota('tries', params.orgId)
        return deps.relays.newCode(orgScope(ctx).tx, callerOf(ctx, params.orgId), params.connectionId)
      },
    },

    'specs.knowledgeConnections.owner.set': {
      authz,
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        return answer(ctx, params.orgId, await setConnectionOwner(connections, callerOf(ctx, params.orgId), orgScope(ctx).tx, params.connectionId, body), orgScope(ctx).tx)
      },
    },
  }
}
