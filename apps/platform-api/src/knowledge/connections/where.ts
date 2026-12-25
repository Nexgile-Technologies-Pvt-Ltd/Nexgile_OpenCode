/**
 * SRC-8: where a connection reads, in a few words that stand beside its name, so that two of one kind are told apart: the
 * tenant (SharePoint), the host of the address (Confluence, Jira), or the domain of the service account (Google Drive).
 * A tenant that was entered by its ID says nothing to people, so the host of the first site stands there in its place:
 * `contoso.sharepoint.com`. Never the whole address of an account. Null for a kind that has none of these, and once the
 * connection is removed.
 */
import type { OrgTx } from '@nexgile/db'
import { isSilent } from '../../relay/store.ts'

/** Of the `knowledge_connections` row `c`. */
export const connectionAt = (tx: OrgTx) =>
  tx.fragment`coalesce(substring(c.config ->> 'tenant' from '^[^.]+[.].+$'), case when c.config ? 'tenant' then substring(c.config #>> '{places,0,ref}' from '^https://([^/?#]+)') end, substring(c.config ->> 'address' from '^[a-zA-Z]+://([^/?#]+)'), substring(c.config ->> 'account' from '@(.+)$'), c.config ->> 'tenant')`

/** SRC-10: when the relay of the `knowledge_sources` row `s` was heard of last; null for a source that no relay reads. */
export const relaySeenAt = (tx: OrgTx) =>
  tx.fragment`(select coalesce(l.last_seen_at, l.paired_at) from relays l where l.org_id = s.org_id and l.connection_id = s.connection_id and l.public_key is not null)`

/** Since when that relay does not answer, for the answer of a route: a source behind it waits then, and nobody there asked for it. */
export const awayOf = (seenAt: Date | null): { relayAwaySince?: string } => (seenAt !== null && isSilent({ lastSeenAt: seenAt }, Date.now()) ? { relayAwaySince: seenAt.toISOString() } : {})

/** The connection in one line, as a hit and the agents' tools name it. */
export const connectionLabel = (name: string | null, at: string | null): string | null => (name === null ? null : at === null ? name : `${name} (${at})`)
