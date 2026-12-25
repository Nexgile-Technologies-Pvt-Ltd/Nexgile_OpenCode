/** DSI-2: what happens about the standards in a project: a line of its history, the event for open pages, and the audit row. */
import type { OrgTx } from '@nexgile/db'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import { eventActor, recordSpecsEvent } from '../specs/activity.ts'
import type { SpecsChangeActor } from '../specs/store.ts'
import type { StandardsEnv } from './audit.ts'

const TARGETS = {
  'specs.standards.project_kinds_changed': 'spec_project',
  'specs.standards.exception_requested': 'design_standard_exception',
  'specs.standards.exception_decided': 'design_standard_exception',
  'specs.standards.exception_ended': 'design_standard_exception',
} as const

type ProjectAction = keyof typeof TARGETS

/**
 * What happens in a project, with its audit row: a line of the project's history, and the event that makes open pages
 * read again. An event without a document (an exception for every design, other kinds) is about each design of the project.
 */
export async function recordInProject<A extends ProjectAction>(tx: OrgTx, env: Pick<StandardsEnv, 'events'>, actor: SpecsChangeActor, action: A, at: { projectId: string; documentId?: string | null }, targetId: string, details: AuditDetailsOf<A>): Promise<void> {
  await recordSpecsEvent<ProjectAction>(tx, env.events, {
    projectId: at.projectId,
    ...(at.documentId ? { documentId: at.documentId } : {}),
    verb: action,
    objectType: TARGETS[action],
    objectId: targetId,
    eventType: 'standards.changed',
    ...eventActor(actor),
    ...(actor.meta ? { meta: actor.meta } : {}),
    data: details as never,
  })
}
