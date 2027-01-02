/**
 * LST: a connection did not work, and now it does, because somebody entered another credential or gave the right that was missing. What failed
 * meanwhile goes on at once. Its own next turn can be a day away, and whoever mended the connection looks now.
 */
import type { OrgTx } from '@nexgile/db'
import { isMeetingKind, type KnowledgeConnectionKind } from '@nexgile/platform-client'
import { filesDueOf } from '../../specs/frames/of-connection.ts'
import { goOnWithTrackersOf } from '../../trackers/of-connection.ts'
import { lookSoon } from '../meetings/store.ts'
import { syncSoon } from '../sync.ts'

export async function goOnWith(tx: OrgTx, { id, kind }: { id: string; kind: KnowledgeConnectionKind }, now: Date): Promise<void> {
  const sources = await tx.named('knowledge.connections.go_on')<{ id: string }>`
    select id from knowledge_sources where org_id = ${tx.orgId} and connection_id = ${id} and state = 'active' order by id for no key update`
  for (const source of sources) await syncSoon(tx, source.id, now)
  await goOnWithTrackersOf(tx, id, now)
  await filesDueOf(tx, id, now)
  if (isMeetingKind(kind)) await lookSoon(tx, id, null, now)
}
