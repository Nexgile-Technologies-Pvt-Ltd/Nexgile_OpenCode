/** What the changes of question sets (SCP-6) work with. */
import type { AuditSink } from '../../audit/sink.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { recordSpecsEvent, eventActor, type SpecsEventContext } from '../activity.ts'
import { countInvitation } from '../guests/invitation-quota.ts'
import type { GuestsEnv } from '../guests/service.ts'
import { specsContext } from '../http.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import type { OpenPointsEnv } from '../open-points/service.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { suggestionsEnv, type SuggestionsEnv } from '../suggestions.ts'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { Db, OrgTx } from '@nexgile/db'
import { questionSetsOn } from './flag.ts'

export interface QuestionSetsEnv {
  db: Db
  now: () => number
  events: SpecsEventContext
  specs: SpecsContext
  audit: AuditSink
  logger: Pick<Logger, 'warn'>
  notifier: SpecsNotifier
  guests: GuestsEnv
  /** 429 past the invitations an organisation sends to people outside it. */
  countInvitation: (tx: OrgTx) => Promise<void>
  openPoints: OpenPointsEnv
  suggestions: SuggestionsEnv
  /** `specs.question_sets`, for a person or an organisation. */
  isOn: (who: { orgId: string; userId?: string }) => boolean
  /** `specs.guests`, for an organisation. */
  guestsOn: (orgId: string) => boolean
}

/** `ctx`: the request; the worker has none. */
export function questionSetsEnv(deps: AppDeps, ctx?: RequestContext): QuestionSetsEnv {
  const events: SpecsEventContext = { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
  const specs = ctx ? specsContext(deps, ctx) : { ...events, limits: deps.config.specs, now: deps.now }
  return {
    db: deps.db,
    now: deps.now,
    events,
    specs,
    audit: deps.auditSink,
    logger: deps.logger,
    notifier: createSpecsNotifier(deps.notifier),
    guests: { db: deps.db, now: deps.now, specs, audit: deps.auditSink, quotas: deps.usage.quotas, notices: { notifier: deps.notifier, publicUrl: deps.config.publicUrl } },
    countInvitation: (tx) => countInvitation(deps, tx),
    openPoints: openPointsEnv(deps),
    suggestions: suggestionsEnv(deps),
    isOn: (who) => questionSetsOn(deps.flags, who.orgId, who.userId),
    guestsOn: (orgId) => deps.flags.isEnabled('specs.guests', { orgId }),
  }
}

type SetVerb = 'created' | 'deleted' | 'sent' | 'answered' | 'closed' | 'reminded' | 'until_changed' | 'people_changed'

/** Writes what happened to a set. `actor` is null for the worker. */
export async function recordSet<V extends SetVerb>(tx: OrgTx, env: Pick<QuestionSetsEnv, 'events'>, actor: SpecsChangeActor | null, set: { id: string; projectId: string }, verb: V, data: Omit<AuditDetailsOf<`specs.question_set.${V}`>, 'project_id'>): Promise<void> {
  await recordSpecsEvent(tx, env.events, {
    projectId: set.projectId,
    verb: `specs.question_set.${verb}`,
    objectType: 'question_set',
    objectId: set.id,
    eventType: 'question_set.changed',
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system', actorUserId: null }),
    data: { project_id: set.projectId, ...data } as never,
  })
}
