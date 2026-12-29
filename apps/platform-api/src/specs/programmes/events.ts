/** How changes of programmes are recorded (SGN-4): in the programme, and in the project too when they concern one. */
import type { OrgTx } from '@nexgile/db'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'

export interface ProgrammesContext extends SpecsContext {
  notifier?: SpecsNotifier
}

type Verb = Parameters<typeof recordSpecsEvent>[2]['verb']
/** Changes of one project in a programme, written in both. */
type PairVerb = Extract<Verb, `specs.programme.${string}` | 'specs.programme_release.named' | 'specs.programme_release.left_out'>
/** Changes of what the programme alone has. */
type OwnVerb = Exclude<Extract<Verb, `specs.programme_release.${string}` | `specs.programme_week.${string}`>, PairVerb>

/** Writes the change in both: with the person on their own `side`, without a person on the other. `object`: the other of the two when left out. */
export async function record<V extends PairVerb>(
  tx: OrgTx,
  c: ProgrammesContext,
  actor: SpecsChangeActor,
  side: 'programme' | 'project',
  ids: { programmeId: string; projectId: string },
  verb: V,
  extra: Omit<AuditDetailsOf<V>, 'project_id' | 'other_project_id' | 'side'>,
  object?: { type: string; id: string },
): Promise<void> {
  for (const at of ['programme', 'project'] as const) {
    const [here, other] = at === 'programme' ? [ids.programmeId, ids.projectId] : [ids.projectId, ids.programmeId]
    await recordSpecsEvent(tx, c, {
      projectId: here,
      verb,
      objectType: object?.type ?? 'spec_project',
      objectId: object?.id ?? other,
      ...(at === side ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const, actorUserId: null }),
      data: { project_id: here, other_project_id: other, side: at, ...extra } as unknown as AuditDetailsOf<V>,
    })
  }
}

/** Writes a change of something of the programme's own; without `actor` the system made it. */
export async function recordOwn<V extends OwnVerb>(
  tx: OrgTx,
  c: ProgrammesContext,
  actor: SpecsChangeActor | null,
  programmeId: string,
  verb: V,
  objectType: 'programme_release' | 'programme_week',
  objectId: string,
  details: Omit<AuditDetailsOf<V>, 'project_id'>,
  /** What it was called, when this deletes it. */
  objectName?: string,
): Promise<void> {
  await recordSpecsEvent(tx, c, {
    projectId: programmeId,
    verb,
    objectType,
    objectId,
    ...(objectName === undefined ? {} : { objectName }),
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const, actorUserId: null }),
    data: { project_id: programmeId, ...details } as unknown as AuditDetailsOf<V>,
  })
}
