import type { OrgTx } from '@nexgile/db'

/**
 * Of the workspaces `w` those that have a machine or are about to get one; most of those that a company ever made sleep. In the words of the index
 * `workspaces_with_machine`, which PostgreSQL uses only then: whatever asks for a part of them says this first.
 */
export const hasMachine = (tx: OrgTx) =>
  tx.fragment`w.state <> 'deleted' and (w.state in ('provisioning', 'starting', 'running', 'stopping', 'deleting') or w.desired_state = 'running')`
