/**
 * Whose words an entry of the map holds that no version of the package has yet (#1481). An entry can wait outside the package while people
 * write it, and its approval brings all of it in at once. Whoever approves it has not written it, so without this nobody would be its author,
 * and one person alone could write something, approve it and approve its release (docs/agents/studio-releases.md, "The second person").
 *
 * - Outside the package: who changed the entry, gave it to another owner, took a find for it or brought it back, and who put in what a
 *   program found, or said who is responsible for all of it. Who puts in the same again adds nothing.
 * - A find that waits beside an entry belongs to whoever put it in. Its words come in with whoever takes it.
 * - Words that were in a version of the package before are not here: the authors of that version count (`releases/editors.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import type { MapEntry } from '@nexgile/agent-ontology/entry'
import type { StudioMapKey } from '@nexgile/platform-client'
import { fileOf } from './catch-up.ts'
import { decidedOutside, wasInPackage, type MapRow } from './store.ts'

/** Among the writers: somebody whom nobody knows, because the entry is from before this was kept. Then its approvers count. */
export const UNKNOWN = 'unknown'

/** Who wrote what stands in this entry and in no version yet. */
export async function writersOf(tx: OrgTx, projectId: string, key: StudioMapKey, row: Pick<MapRow, 'inPackage' | 'removed' | 'writers'>): Promise<string[]> {
  if (row.writers) return row.writers
  if (row.inPackage || (row.removed && (await wasInPackage(tx, projectId, fileOf(key.kind, key.id))))) return []
  return [UNKNOWN, ...(await decidedOutside(tx, projectId, key))]
}

/**
 * After a program put something in for `userId`: who wrote the entry now, and whose the finds beside it are. Who had put something in before
 * stays, because the owner and the days that they said can stay in it.
 */
export async function writersAfterFind(tx: OrgTx, projectId: string, before: MapRow | undefined, entry: MapEntry, isNews: boolean, userId: string): Promise<Pick<MapRow, 'writers' | 'putBy'>> {
  const known = new Set(before?.entry.proposals?.map(({ digest }) => digest))
  const finds = (entry.proposals ?? []).filter(({ digest }) => !known.has(digest))
  return {
    ...(isNews && { writers: [...(before ? await writersOf(tx, projectId, { kind: entry.kind, id: entry.content.id }, before) : []), userId] }),
    ...(finds.length > 0 && { putBy: { ...before?.putBy, ...Object.fromEntries(finds.map(({ digest }) => [digest, userId])) } }),
  }
}
