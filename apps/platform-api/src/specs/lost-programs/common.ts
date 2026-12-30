/** DBR-10: what the parts of `lost-programs` share: the program itself, refusals, and the activity of its changes. */
import type { OrgTx } from '@nexgile/db'
import type { LostProgramRefusal } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { findProgram, type ProgramRow } from './store.ts'

export const refused = (reason: LostProgramRefusal, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

export async function requireProgram(tx: OrgTx, projectId: string, id: string, lock = false): Promise<ProgramRow> {
  const program = await findProgram(tx, projectId, id, lock)
  if (!program) throw new ApiError('not_found')
  return program
}

type Verb = Extract<AuditAction, `specs.lost_program.${string}`>

/** `actor` null: the platform did it itself. */
export async function record<V extends Verb>(
  tx: OrgTx,
  ctx: Pick<SpecsContext, 'audit' | 'onActivityJob'>,
  actor: SpecsChangeActor | null,
  program: Pick<ProgramRow, 'id' | 'projectId'>,
  verb: V,
  data: Omit<AuditDetailsOf<V>, 'project_id' | 'program_id'>,
  objectName?: string,
): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: program.projectId,
    verb,
    objectType: 'lost_program',
    objectId: program.id,
    ...(actor ? eventActor(actor) : { source: 'system' as const, actorUserId: null }),
    data: { project_id: program.projectId, program_id: program.id, ...data } as unknown as AuditDetailsOf<V>,
    ...(objectName ? { objectName } : {}),
    ...(actor?.meta ? { meta: actor.meta } : {}),
  })
}
