/**
 * Notifications of people who have a role on a part of a project only (SGN-7, docs/specs/areas.md): they get the types that say so
 * (`part` in the catalogue), about something in their part, when their role there gives what the type asks for. Asked when it is
 * made and again when its email is sent.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_ACTIONS } from '@nexgile/platform-client'
import { partRoleOn } from '../specs/areas/reach.ts'
import { actionsOfSpecsRole } from '../specs/authz.ts'
import { notificationTypeSpec, type NotificationType } from './catalogue.ts'
import { uuidArray } from './preferences.ts'

export async function partMayReceive(tx: OrgTx, userId: string, type: NotificationType, payload: unknown): Promise<boolean> {
  const { part, resource } = notificationTypeSpec(type)
  if (!part) return false
  const role = await partRoleOn(tx, userId, part(payload as never))
  if (role === null) return false
  const asked = SPECS_ACTIONS.find((a) => `specs.${a}` === resource?.action)
  return asked === undefined || actionsOfSpecsRole(role).includes(asked)
}

/** Those of `userIds` who may receive it because of a part they have a role on. */
export async function partReceivers(tx: OrgTx, userIds: readonly string[], type: NotificationType, payload: unknown): Promise<string[]> {
  if (userIds.length === 0 || !notificationTypeSpec(type).part) return []
  const rows = await tx.named('notifications.people_with_parts')<{ id: string }>`
    select u.id::text as id from unnest(${uuidArray(userIds)}::uuid[]) as u(id) where exists (select 1 from area_projects_of(u.id))`
  const out: string[] = []
  for (const { id } of rows) if (await partMayReceive(tx, id, type, payload)) out.push(id)
  return out
}
