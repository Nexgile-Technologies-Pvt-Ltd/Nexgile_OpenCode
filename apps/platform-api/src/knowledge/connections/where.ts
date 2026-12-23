/**
 * SRC-8: where a connection reads, in a few words that stand beside its name, so that two of one kind are told apart: the
 * tenant (SharePoint), the host of the address (Confluence, Jira), or the domain of the service account (Google Drive).
 * Never the whole address of an account. Null for a kind that has none of these, and once the connection is removed.
 */
import type { OrgTx } from '@nexgile/db'

/** Of the `knowledge_connections` row `c`. */
export const connectionAt = (tx: OrgTx) =>
  tx.fragment`coalesce(c.config ->> 'tenant', substring(c.config ->> 'address' from '^[a-zA-Z]+://([^/?#]+)'), substring(c.config ->> 'account' from '@(.+)$'))`

/** The connection in one line, as a hit and the agents' tools name it. */
export const connectionLabel = (name: string | null, at: string | null): string | null => (name === null ? null : at === null ? name : `${name} (${at})`)
