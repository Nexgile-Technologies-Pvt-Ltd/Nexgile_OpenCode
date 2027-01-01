/**
 * The repositories that an organisation connected, as checksums (CTL-14): the desktop app asks by them which of the folders on a computer are the organisation's,
 * so that it tells of no other one. They are kept in memory, because every computer asks each minute, and made anew when a repository came, went or was read again.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { keysOfRepository } from '@nexgile/shared/chat-moves/addresses'

/** Organisations whose checksums stay in memory. */
const KEPT = 200

export class RepositorySums {
  private readonly kept = new Map<string, { state: string; sums: ReadonlySet<string> }>()

  async of(tx: OrgTx): Promise<ReadonlySet<string>> {
    const [now] = await tx.named('org_plugins.repositories_state')<{ state: string }>`
      select count(*)::text || ' ' || coalesce(max(synced_at)::text, '') as state from repositories where org_id = ${tx.orgId} and removed_at is null and provider <> 'import'`
    const before = this.kept.get(tx.orgId)
    this.kept.delete(tx.orgId)
    const entry = before?.state === now!.state ? before : { state: now!.state, sums: await read(tx) }
    this.kept.set(tx.orgId, entry)
    if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!)
    return entry.sums
  }
}

async function read(tx: OrgTx): Promise<ReadonlySet<string>> {
  const rows = await tx.named('org_plugins.repositories')<{ url: string }>`select clone_url as url from repositories where org_id = ${tx.orgId} and removed_at is null and provider <> 'import'`
  return new Set(rows.flatMap(({ url }) => keysOfRepository(url)).map((key) => createHash('sha256').update(key).digest('hex')))
}
