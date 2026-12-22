/** DSI-2: what the standards write with (audit, notifications, clock, comments), and their audit rows: ids and codes, never a rule's or a design's words. */
import type { OrgTx } from '@nexgile/db'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditSink } from '../audit/sink.ts'
import type { AppDeps } from '../http/deps.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../notifications/producers.ts'
import { auditActorOf } from '../specs/activity.ts'
import { commentsEnv, type CommentsEnv } from '../specs/comments.ts'
import type { SpecsChangeActor } from '../specs/store.ts'

export interface StandardsEnv {
  audit: AuditSink
  notifier: SpecsNotifier
  now: () => number
  comments: CommentsEnv
}

export const standardsEnv = (deps: AppDeps): StandardsEnv => ({ audit: deps.auditSink, notifier: createSpecsNotifier(deps.notifier), now: deps.now, comments: commentsEnv(deps) })

export type StandardsAction =
  | 'specs.standards.settings_changed'
  | 'specs.standards.file_added'
  | 'specs.standards.file_removed'
  | 'specs.standards.owner_changed'
  | 'specs.standards.rule_changed'
  | 'specs.standards.project_kinds_changed'
  | 'specs.standards.exception_requested'
  | 'specs.standards.exception_decided'
  | 'specs.standards.exception_ended'

const TARGETS = {
  'specs.standards.settings_changed': 'organization',
  'specs.standards.file_added': 'design_standard',
  'specs.standards.file_removed': 'design_standard',
  'specs.standards.owner_changed': 'design_standard',
  'specs.standards.rule_changed': 'design_standard',
  'specs.standards.project_kinds_changed': 'spec_project',
  'specs.standards.exception_requested': 'design_standard_exception',
  'specs.standards.exception_decided': 'design_standard_exception',
  'specs.standards.exception_ended': 'design_standard_exception',
} as const satisfies Record<StandardsAction, string>

export async function audit<A extends StandardsAction>(tx: OrgTx, env: Pick<StandardsEnv, 'audit'>, actor: SpecsChangeActor, action: A, targetId: string, details: AuditDetailsOf<A>): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: auditActorOf(actor.source, actor.userId),
      target: { type: TARGETS[action], id: targetId },
      outcome: 'success',
      details,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}
