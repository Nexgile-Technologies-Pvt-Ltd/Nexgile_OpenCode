/**
 * What a thing was called before (QAL, #1865). The short name of a feature, a design, a product document or a skill, and the key of a
 * project, stand in addresses: in a mail, in a bookmark, in a chat. When somebody gives the thing another one, the address of before leads
 * to it all the same, until another thing has that name: what is called so now always comes first (`product-docs/ProjectDocPage.tsx`,
 * `reads.ts`, `authz.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import type { ProjectLevelDocKind } from '@nexgile/platform-client'

/** The oldest goes. */
export const FORMER_NAMES_MAX = 20

/** A Postgres text[] of names: letters, digits and dashes (a document may be called `null`). */
export const namesArray = (names: readonly string[]) => `{${names.map((name) => `"${name.replace(/["\\]/g, '')}"`).join(',')}}`

/** The names of before of a thing that was called `from` and is called `to` now, the last one at the end. */
export function formerNames(before: readonly string[], from: string | null, to: string): string[] {
  return [...before.filter((name) => name !== from && name !== to), ...(from === null ? [] : [from])].slice(-FORMER_NAMES_MAX)
}

/** The kinds whose names stand in the same part of an address. */
export const familyOf = (kind: ProjectLevelDocKind): readonly ProjectLevelDocKind[] => (kind === 'product' || kind === 'steering' ? ['product', 'steering'] : [kind])

/** `documentId` was the last that was called `name`: the address of before leads there, and no longer to one that had the name earlier. */
export async function lastCalled(tx: OrgTx, projectId: string, documentId: string, kind: ProjectLevelDocKind, name: string): Promise<void> {
  await tx.named('specs.former_names.document')`
    update spec_documents set former_names = array_remove(former_names, ${name})
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and id <> ${documentId}
      and kind = any(${namesArray(familyOf(kind))}::text[]) and ${name} = any(former_names)`
}

/** The same for the key of a project. */
export async function lastWithKey(tx: OrgTx, projectId: string, key: string): Promise<void> {
  await tx.named('specs.former_names.project')`
    update spec_projects set former_keys = array_remove(former_keys, ${key}) where org_id = ${tx.orgId} and id <> ${projectId} and ${key} = any(former_keys)`
}

/** The live project with this key; without one, the project that had it before. */
export async function projectIdOfKey(tx: OrgTx, key: string): Promise<string | null> {
  const [row] = await tx.named('specs.project.of_key')<{ id: string }>`
    select id from spec_projects where org_id = ${tx.orgId} and archived_at is null and (key = ${key} or ${key} = any(former_keys))
    order by key = ${key} desc limit 1`
  return row?.id ?? null
}
