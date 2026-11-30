/**
 * Live co-editing (SPC-02): the service of one instance and its socket route, as main.ts starts them on the `api`
 * role. Tests start the same pieces on their own registry (`startCollab`).
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import type { Authenticator } from '../../http/middleware/authenticate.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { WebSocketRouteRegistry } from '../../server.ts'
import { CollabService, setActiveCollabService } from './service.ts'
import { COLLAB_SOCKET_KIND, collabSocketRoute } from './socket.ts'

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
          },
        }
      : {}),
  })
  await service.start()
  setActiveCollabService(service)
  if (options.webSockets && !options.webSockets.byKind(COLLAB_SOCKET_KIND)) {
    options.webSockets.register(
      collabSocketRoute({ config: options.config, db: options.db, authenticator: options.authenticator, logger: options.logger, service, ...(options.now ? { now: options.now } : {}) }),
    )
  }
  return service
}

export { applyServerChange, CollabService } from './service.ts'
export { onDocumentMaterialized, type DocumentMaterialized } from './materialize.ts'
export { notifyRightsChanged } from './rights.ts'
export { writeDocumentVersion, type DocumentVersionInput } from './versions.ts'
export type { ServerChangeMutate, ServerChangeSource } from './room.ts'
export { COLLAB_SOCKET_KIND } from './socket.ts'
