/**
 * Live co-editing (SPC-02): the service of one instance and its socket route, as main.ts starts them on the `api`
 * role. Tests start the same pieces on their own registry (`startCollab`).
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import type { FlagService } from '../../flags/flags.ts'
import type { Authenticator } from '../../http/middleware/authenticate.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { WebSocketRouteRegistry } from '../../server.ts'
import { CollabService, setActiveCollabService } from './service.ts'
import { COLLAB_SOCKET_KIND, type CollabSocketDeps, collabSocketRoute } from './socket.ts'

export interface StartCollabOptions {
  db: Db
  config: SpecsCollabConfig
  logger: Logger
  authenticator: Authenticator
  /** The audit sink of the activity rows a new revision writes. */
  audit: AuditSink
  metrics?: HttpMetrics
  now?: () => number
  /** Where the socket route is registered (main.ts: the instance's registry); absent on the worker role. */
  webSockets?: WebSocketRouteRegistry
  /** CTL-4: the addresses from which an organisation is reached; from anywhere without them. */
  addresses?: CollabSocketDeps['addresses']
  /** OPS-16's flags: `specs.coediting` off turns every document read-only (step 2). Always on without them. */
  flags?: Pick<FlagService, 'isEnabled'>
  /** PLATFORM_SSO_ENFORCEMENT_OFF=1: nobody has to sign in through an organisation's provider. */
  ssoEnforcementOff?: boolean
}

/** OPS-16's `specs.coediting` for a person of an organisation, answered from the flag service's memory. */
export function coeditingOf(flags: Pick<FlagService, 'isEnabled'>): (orgId: string, userId: string) => boolean {
  return (orgId, userId) => flags.isEnabled('specs.coediting', { orgId, userId })
}

/** Starts the co-editing service (its listeners and the fan-out poll) and registers the socket route. */
export async function startCollab(options: StartCollabOptions): Promise<CollabService> {
  const m = options.metrics
  const service = new CollabService({
    db: options.db,
    config: options.config,
    events: { audit: options.audit },
    logger: options.logger,
    ...(options.now ? { now: options.now } : {}),
    ...(options.flags ? { coediting: coeditingOf(options.flags) } : {}),
    ...(options.ssoEnforcementOff ? { hasToSignIn: async () => false } : {}),
    ...(m
      ? {
          metrics: {
            rejected: (reason) => m.specsCollabRejected.inc({ reason }),
            closed: (code) => m.specsCollabCloses.inc({ code: String(code) }),
            persisted: (ms) => m.specsCollabPersistLatency.observe(undefined, ms / 1000),
            persistFailed: () => m.specsCollabPersistFailures.inc(),
            materialized: (ms) => m.specsCollabMaterialize.observe(undefined, ms / 1000),
            materializeFailed: () => m.specsCollabMaterializeFailures.inc(),
            connections: (n) => m.specsCollabConnections.set(n),
            rooms: (n) => m.specsCollabRooms.set(n),
            fanoutLatency: (ms) => m.specsCollabFanoutLatency.observe(undefined, ms / 1000),
            fanoutConnected: (up) => m.specsCollabFanoutConnected.set(up ? 1 : 0),
            message: (type) => m.specsCollabMessages.inc({ type }),
            updateBytes: (n) => m.specsCollabUpdateBytes.inc(undefined, n),
            applied: (ms) => m.specsCollabApplyLatency.observe(undefined, ms / 1000),
            propagated: (ms) => m.specsCollabPropagation.observe(undefined, ms / 1000),
            bufferedBytes: (n) => m.specsCollabBufferedBytes.set(n),
            versionWritten: (kind) => m.specsVersionsWritten.inc({ kind }),
          },
        }
      : {}),
  })
  await service.start()
  setActiveCollabService(service)
  if (options.webSockets && !options.webSockets.byKind(COLLAB_SOCKET_KIND)) {
    options.webSockets.register(
      collabSocketRoute({ config: options.config, db: options.db, authenticator: options.authenticator, logger: options.logger, service, ...(options.now ? { now: options.now } : {}), ...(options.addresses ? { addresses: options.addresses } : {}) }),
    )
  }
  return service
}

export { applyServerChange, CollabService, readLiveDocument, type ServerChangeOptions } from './service.ts'
export { onDocumentMaterialized, type DocumentMaterialized } from './materialize.ts'
export { notifyRightsChanged } from './rights.ts'
export { writeDocumentVersion, type DocumentVersionInput, type DocumentVersionKind } from './versions.ts'
export { ServerChangeStoredError, type ServerChangeMutate, type ServerChangeSource } from './room.ts'
export { COLLAB_SOCKET_KIND } from './socket.ts'
