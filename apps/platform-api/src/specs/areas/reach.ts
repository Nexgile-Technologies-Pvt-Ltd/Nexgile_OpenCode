/**
 * Whether one thing of a project belongs to the part somebody has a role on (SGN-7, docs/specs/areas.md), asked about another
 * person than the one who acts: may they be told of it, named in it, given it to do? The functions of the database that filter
 * what the person is shown answer (`area_documents_of` and those beside it), so none of the three can say more than their pages.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsRole } from '@nexgile/platform-client'

/** Whether people with a role on a part have it at all (the kill switch `specs.areas`, set by `createDeps`). */
let isOn: (orgId: string, userId: string) => boolean = () => true

export function useAreasSwitch(ask: (orgId: string, userId: string) => boolean): void {
  isOn = ask
}

export const areasOn = (orgId: string, userId: string): boolean => isOn(orgId, userId)

/**
 * The SQL condition that the person of the transaction sees all of `projectId`. `area_open()` alone is not that question: it is no for whoever has a role on a
 * part of any project, also in another one that is wholly theirs (#2552).
 */
export const seesWhole = (tx: OrgTx, projectId: string) =>
  tx.fragment`((select public.area_open()) or ((select public.guest_open()) and ${projectId}::uuid <> all ((select array(select public.area_projects()))::uuid[])))`

/** One thing of a project: a document, a spec, a work item or a test case by its id, or an item by its key. */
export type PartThing = { documentId: string } | { specId: string } | { itemId: string } | { itemKey: string } | { caseId: string }

/** The role `userId` has on the part that holds the thing; null when it is in none of theirs (also for people with a role on the whole project). */
export async function partRoleOn(tx: OrgTx, userId: string, thing: PartThing): Promise<SpecsRole | null> {
  if (!areasOn(tx.orgId, userId)) return null
  const at = async (of: ReturnType<OrgTx['fragment']>) =>
    (await tx.named('specs.areas.role_on')<{ role: SpecsRole }>`select p.role from ${of} t join area_projects_of(${userId}) p on p.project_id = t.project_id limit 1`)[0]?.role ?? null
  if ('documentId' in thing) return at(tx.fragment`(select project_id from area_documents_of(${userId}) where document_id = ${thing.documentId})`)
  if ('specId' in thing) return at(tx.fragment`(select project_id from area_specs_of(${userId}) where spec_id = ${thing.specId})`)
  if ('caseId' in thing) return at(tx.fragment`(select project_id from area_cases_of(${userId}) where case_id = ${thing.caseId})`)
  if ('itemId' in thing) return at(tx.fragment`(select project_id from area_items_of(${userId}) where item_id = ${thing.itemId})`)
  const [key, number] = [thing.itemKey.slice(0, thing.itemKey.lastIndexOf('-')), Number(thing.itemKey.slice(thing.itemKey.lastIndexOf('-') + 1))]
  return at(tx.fragment`(select a.project_id from area_items_of(${userId}) a join work_items w on w.org_id = ${tx.orgId} and w.id = a.item_id
    join spec_projects k on k.org_id = ${tx.orgId} and k.id = a.project_id where k.key = ${key} and w.number = ${number})`)
}
