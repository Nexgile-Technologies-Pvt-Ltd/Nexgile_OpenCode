/**
 * In whose workspace the chat or the thread of the app was that wrote a pull request which a program opened (PRQ-5). The Git host names only the program. The
 * workspaces tell each chat with its repository and its branch (`work_entries`, the list of all work), so a chat that was there before the pull request and stands on
 * its branch wrote it. What was found first stays, also when the chat goes on with something else. It is asked from both sides, because either can be known first.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { RunnerPersonPull } from '@nexgile/platform-client/internal'
import type { NewPull } from '../modules/git/person/hosts.ts'
import { uuidArray } from '../specs/work-items/rules.ts'

/** The chats are read once: under row-level security no index finds them by a word of `entry`, so each pull request would read all of them. */
async function remember(tx: OrgTx, o: { requests?: SqlFragment; chats?: SqlFragment }): Promise<void> {
  await tx.named('pull_requests.of_chats')`
    with wanted as materialized (
      select p.id, p.head_ref, coalesce(p.opened_at, 'infinity') as opened_at, lower(r.full_name) as repository from pull_requests p join repositories r on r.org_id = p.org_id and r.id = p.repository_id
      where p.org_id = ${tx.orgId} and p.closed_at is null and p.by_program and p.agent_workspace_id is null ${o.requests ?? tx.fragment``}),
    told as materialized (
      select e.workspace_id, e.entry ->> 'branch' as branch, lower(e.entry ->> 'repository') as repository, (e.entry ->> 'startedAt')::timestamptz as started_at from work_entries e
      where e.org_id = ${tx.orgId} ${o.chats ?? tx.fragment``} and e.entry ->> 'branch' = any(array(select head_ref from wanted))),
    found as materialized (
      select distinct on (q.id) q.id, t.workspace_id from wanted q join told t on t.branch = q.head_ref and t.repository = q.repository and t.started_at <= q.opened_at
        join workspaces w on w.org_id = ${tx.orgId} and w.id = t.workspace_id and w.kind = 'interactive'
      order by q.id, t.started_at, t.workspace_id)
    update pull_requests p set agent_workspace_id = found.workspace_id from found where p.org_id = ${tx.orgId} and p.id = found.id and p.agent_workspace_id is null`
}

/** These pull requests were read from their host. */
export async function findChatsOf(tx: OrgTx, pullRequestIds: readonly string[]): Promise<void> {
  if (pullRequestIds.length > 0) await remember(tx, { requests: tx.fragment`and p.id = any(${uuidArray(pullRequestIds)}::uuid[])` })
}

/** This workspace told where its chats stand. */
export const findPullRequestsOf = (tx: OrgTx, workspaceId: string): Promise<void> => remember(tx, { chats: tx.fragment`and e.workspace_id = ${workspaceId}::uuid` })

/**
 * The agent of a chat opened this one just now in the name of the person who works there (PRQ-6), which its Git host cannot tell from one that the person opened.
 * What the host says of it is read as soon as somebody wants the list (`is_stale`).
 */
export async function openedByChat(tx: OrgTx, o: { workspaceId: string; repositoryId: string } & NewPull & RunnerPersonPull, at: Date): Promise<void> {
  await tx.named('pull_requests.opened_by_chat')`
    insert into pull_requests as p (id, org_id, repository_id, number, title, url, state, head_ref, base_ref, author_login, author_name, opened_at, changed_at, is_stale, read_at, agent_workspace_id)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${o.repositoryId}, ${o.number}, ${o.title}, ${o.url}, ${o.draft ? 'draft' : 'open'}, ${o.head}, ${o.base}, ${o.author}, ${o.author}, ${at}, ${at}, true, ${at}, ${o.workspaceId})
    on conflict (org_id, repository_id, number) do update set agent_workspace_id = coalesce(p.agent_workspace_id, excluded.agent_workspace_id)`
}
