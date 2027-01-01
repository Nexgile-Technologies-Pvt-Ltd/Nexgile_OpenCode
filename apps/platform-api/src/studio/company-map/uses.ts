/**
 * Says to the company map which copies a project holds (CMP-5), in the transaction that saves its files. So whoever looks after an entry sees on the map's page "Versions" which projects have it,
 * and somebody who looks after the project hears when another text counts. The line `company_map` of each file decides, so a copy is one however it came: taken in the web app, or from Git.
 */
import { keyOfShared } from '@nexgile/agent-spec/library'
import type { OrgTx } from '@nexgile/db'
import { endUse, reportCopies } from '../../company-map/versions/uses.ts'
import { copiesInFiles } from './store.ts'

/** `paths`: the files that were just written or deleted. A branch says nothing: its project does, once it has the change. */
export async function holdsCopies(tx: OrgTx, project: { id: string; branchOf: string | null }, paths: Iterable<string>, at: number | Date): Promise<void> {
  if (project.branchOf !== null || !Iterator.from(paths).some((path) => keyOfShared(path) !== null)) return
  await reportCopies(tx, project.id, (await copiesInFiles(tx, project.id)).flatMap(({ path, at: moment }) => { const key = keyOfShared(path); return key && !Number.isNaN(Date.parse(moment)) ? [{ ...key, at: moment }] : [] }), at)
}
/** The project is gone for good. */
export const forgetCopies = (tx: OrgTx, projectId: string): Promise<void> => endUse(tx, 'studio', projectId)
