/**
 * Work items and live documents outside the api and worker roles (SPC-10 step 11): the `spec-work-items` development
 * seed (infra/dev/seed/spec-work-items.ts) and the tests' `createWorkItemsFixture` run generation in a process that
 * serves no co-editing. When the process has an open co-editing service on the same database (a test that started
 * one), they use it; otherwise a service of their own is started for the run on the defaults
 * (`defaultSpecsCollabConfig`, no socket, not made the process's service) and closed after. A server change writes the document's Markdown copy before it returns, and
 * instances that have the document open get the change through SPC-02's fan-out, as from any other instance.
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { defaultSpecsCollabConfig, type SpecsCollabConfig } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import { activeCollabService, CollabService } from '../collab/service.ts'
import { generateWorkItems, type GenerateResult } from './generate.ts'
import type { WorkItemsEnv } from './live.ts'
import type { WorkItemActor } from './service.ts'

export interface StandaloneInput {
  db: Db
  audit: AuditSink
  logger: Logger
  now?: () => number
  /** Fields of the co-editing settings of a service started for the run. */
  collab?: Partial<SpecsCollabConfig>
}

/** A work items env whose `applyServerChange` and `readLiveDocument` always reach a co-editing service. */
export type StandaloneEnv = WorkItemsEnv & Required<Pick<WorkItemsEnv, 'applyServerChange' | 'readLiveDocument'>>

/** Runs `fn` with a work items env on this process's co-editing service, or on one started (and closed) for the run. */
export async function withLiveDocuments<T>(input: StandaloneInput, fn: (env: StandaloneEnv) => Promise<T>): Promise<T> {
  const now = input.now ?? Date.now
  const base = { db: input.db, work: { audit: input.audit, now, logger: input.logger }, logger: input.logger }
  const on = (service: CollabService): StandaloneEnv => ({
    ...base,
    applyServerChange: (orgId, documentId, source, mutate) => service.applyServerChange(orgId, documentId, source, mutate),
    readLiveDocument: (orgId, documentId, read) => service.readLiveDocument(orgId, documentId, read),
  })
  const active = activeCollabService(input.db)
  if (active) return fn(on(active))
  const service = new CollabService({ db: input.db, config: defaultSpecsCollabConfig(input.collab), events: { audit: input.audit }, logger: input.logger, now })
  await service.start()
  try {
    return await fn(on(service))
  } finally {
    await service.close()
  }
}

/** `generateWorkItems` on a spec as `actor` (the seed), through `withLiveDocuments`. */
export function generateStandalone(input: StandaloneInput & { orgId: string; specId: string; actor: WorkItemActor }): Promise<GenerateResult> {
  return withLiveDocuments(input, (env) => generateWorkItems(env, input.orgId, input.specId, input.actor))
}
