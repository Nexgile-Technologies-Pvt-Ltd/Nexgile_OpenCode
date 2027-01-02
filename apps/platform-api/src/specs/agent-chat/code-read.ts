/**
 * RPO-5.1: what an answer read of the project's code, `spec_agent_chat_messages.code_read` (`AgentChatCodeRead`): how
 * many repositories the agent had in its folder when the turn started, how many it could open on demand, and the ones it
 * opened. Written when the turn starts (turns.ts), by `open_repository` while a repository is opened (each change moves
 * the answer's `seq` and wakes its streams, so the person sees the progress), and once more when the answer ends, with
 * the repositories an earlier question of the chat had opened and this one read too (service.ts). RPO-5.2: also how many
 * of the project's repositories `search_code_all` searched. RPO-10: and the releases whose code it read. An answer that
 * waits for the first clone of the project's repositories says so (`wait`), and when that ended.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_NOT_WHOLE_MAX, CODE_RELEASES_OPENED_MAX, CODE_REPOSITORIES_OPENED_MAX, type AgentChatCitation, type AgentChatCodeNotWhole, type AgentChatCodeRead, type AgentChatCodeSearch, type AgentChatOpenedRelease, type AgentChatOpenedRepository } from '@nexgile/platform-client'
import { openingStep, type KeptReading } from '../../code-index/reading.ts'
import { codeReadOf, notifyAnswer } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** A repository as the answer lists it. */
export function openedRepository(repo: { id: string; fullName: string }, reading: Pick<KeptReading, 'state' | 'percent' | 'error'>): AgentChatOpenedRepository {
  const step = openingStep(reading.state)
  return {
    id: repo.id,
    fullName: repo.fullName,
    state: step ? 'opening' : reading.state === 'failed' ? 'failed' : 'open',
    step,
    percent: step === 'cloning' ? reading.percent : null,
    error: reading.state === 'failed' ? (reading.error ?? 'git_error') : null,
  }
}

/** `read` with `repo` as it is now, in the place it had (`CODE_REPOSITORIES_OPENED_MAX` at most). */
export function withOpened(read: AgentChatCodeRead, repo: AgentChatOpenedRepository): AgentChatCodeRead {
  const at = read.opened.findIndex((r) => r.id === repo.id)
  if (at >= 0) return { ...read, opened: read.opened.map((r, i) => (i === at ? repo : r)) }
  return read.opened.length >= CODE_REPOSITORIES_OPENED_MAX ? read : { ...read, opened: [...read.opened, repo] }
}

/** `code_read` of the streaming answer, under its row lock; null when it does not stream any more. */
export async function lockCodeRead(tx: OrgTx, messageId: string): Promise<{ read: AgentChatCodeRead } | null> {
  const [row] = await tx.named('specs.agent_chat.code_read_lock')<{ codeRead: unknown }>`
    select code_read as "codeRead" from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId} and status = 'streaming' for no key update`
  return row ? { read: codeReadOf(row.codeRead) ?? { main: 0, onDemand: 0, opened: [] } } : null
}

/**
 * Records how far an opening is on the streaming answer, and wakes its streams when that changed. False when the answer
 * ended meanwhile.
 */
export const noteOpened = (tx: OrgTx, turn: { chatId: string; messageId: string }, repo: AgentChatOpenedRepository): Promise<boolean> => noteCodeRead(tx, turn, (read) => withOpened(read, repo))

/** `read` with what a search did: the widest search of the answer is the one it tells of, and one that runs only until there is another. */
export function withSearch(read: AgentChatCodeRead, search: AgentChatCodeSearch): AgentChatCodeRead {
  return read.search && (search.state === 'running' || read.search.repositories > search.repositories) ? read : { ...read, search }
}

/** The same for a search over the project's repositories: when it starts and when it ended, or that it did not (`null`). */
export const noteSearched = (tx: OrgTx, turn: { chatId: string; messageId: string }, search: AgentChatCodeSearch | null): Promise<boolean> =>
  noteCodeRead(tx, turn, (read) => {
    if (search) return withSearch(read, search)
    const { search: started, ...rest } = read
    return started?.state === 'running' ? rest : read
  })

/** `read` with the code of a release as it is now, in the place it had (`CODE_RELEASES_OPENED_MAX` at most). */
export function withRelease(read: AgentChatCodeRead, release: AgentChatOpenedRelease): AgentChatCodeRead {
  const releases = read.releases ?? []
  const same = (r: AgentChatOpenedRelease) => r.releaseId === release.releaseId && r.repositoryId === release.repositoryId
  if (releases.some(same)) return { ...read, releases: releases.map((r) => (same(r) ? release : r)) }
  return releases.length >= CODE_RELEASES_OPENED_MAX ? read : { ...read, releases: [...releases, release] }
}

/** WIS-1: the repositories whose files the agent of a chat may have changed since the last push: those that its workspace always has open, and those that it opened. */
export async function openInChat(tx: OrgTx, chatId: string, workspaceId: string): Promise<string[]> {
  const rows = await tx.named('specs.agent_chat.code_open')<{ id: string }>`
    select repository_id::text as id from workspace_repositories where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and not reading
    union
    select o ->> 'id' from spec_agent_chat_messages m cross join lateral jsonb_array_elements(case when jsonb_typeof(m.code_read -> 'opened') = 'array' then m.code_read -> 'opened' else '[]' end) o
    where m.org_id = ${tx.orgId} and m.chat_id = ${chatId} and o ->> 'state' = 'open'`
  return rows.map((r) => r.id)
}

/** RPO-10: the same for the code of a release. */
export const noteRelease = (tx: OrgTx, turn: { chatId: string; messageId: string }, release: AgentChatOpenedRelease): Promise<boolean> => noteCodeRead(tx, turn, (read) => withRelease(read, release))

/**
 * RPO-10: `read` with the releases that an earlier answer of the chat opened and this one links to (its marker names
 * them), at the commit the runner's session held now; `read` itself when there is none.
 */
export async function citedReleases(tx: OrgTx, chatId: string, read: AgentChatCodeRead | null, citations: readonly AgentChatCitation[], commits: ReadonlyMap<string, string> | undefined): Promise<AgentChatCodeRead | null> {
  const markers = citations.flatMap((c) => (c.kind === 'code' && c.release !== undefined ? [c.marker.toLowerCase()] : []))
  if (markers.length === 0) return read
  const cited = [...(await chatReleases(tx, chatId))].filter(([name, r]) => markers.some((m) => m.includes(`${name}/`)) && !read?.releases?.some((o) => o.releaseId === r.releaseId && o.repositoryId === r.repositoryId && o.state === 'open'))
  return cited.reduce<AgentChatCodeRead | null>((out, [name, r]) => withRelease(out ?? { main: 0, onDemand: 0, opened: [] }, { ...r, commit: commits?.get(name) ?? r.commit }), read)
}

/** The releases whose code the chat's answers had open, by the name their code links use (lower case); a later opening counts. */
export async function chatReleases(tx: OrgTx, chatId: string): Promise<Map<string, AgentChatOpenedRelease>> {
  const rows = await tx.named('specs.agent_chat.code_releases')<{ codeRead: unknown }>`
    select code_read as "codeRead" from spec_agent_chat_messages
    where chat_id = ${chatId} and org_id = ${tx.orgId} and code_read ? 'releases' order by created_at, id`
  return new Map(rows.flatMap((r) => (codeReadOf(r.codeRead)?.releases ?? []).filter((x) => x.state === 'open').map((x) => [x.name.toLowerCase(), x] as const)))
}

/** The agent's workspace still gets the project's code (`main` repositories), or has it now. */
export const noteWait = (tx: OrgTx, turn: { chatId: string; messageId: string }, main: number, wait: NonNullable<AgentChatCodeRead['wait']>): Promise<boolean> => noteCodeRead(tx, turn, (read) => ({ ...read, main, wait }))

/** HLP-4: the repositories that were not read whole when the answer began; none any more after a wait for the code. */
export const noteNotWhole = (tx: OrgTx, turn: { chatId: string; messageId: string }, main: number, notWhole: readonly AgentChatCodeNotWhole[]): Promise<boolean> =>
  noteCodeRead(tx, turn, ({ notWhole: _before, ...read }) => ({ ...read, main, ...(notWhole.length > 0 ? { notWhole: notWhole.slice(0, CODE_NOT_WHOLE_MAX) } : {}) }))

/**
 * `read` without its wait, which only a streaming answer tells of: null when it says nothing else. When an answer that waited in line began (TIM-4)
 * stays, because its time counts from there.
 */
export function withoutWait({ wait, ...read }: AgentChatCodeRead): AgentChatCodeRead | null {
  if (wait?.for === 'line' && wait.state === 'over') return { ...read, wait: { state: 'over', at: wait.at, for: 'line' } }
  return read.onDemand === 0 && read.opened.length === 0 && !read.search && !read.releases && !read.notWhole ? null : read
}

/** TIM-4: the answer waits in line for a workspace (`getting`), or has one now. */
export const noteInLine = (tx: OrgTx, turn: { chatId: string; messageId: string }, main: number, state: 'getting' | 'over', at: Date): Promise<boolean> =>
  noteCodeRead(tx, turn, (read) => ((read.wait?.for === 'line' && read.wait.state === state) || (state === 'over' && read.wait?.for !== 'line') ? read : { ...read, main, wait: { state, at: at.toISOString(), for: 'line' } }))

/** TIM-4: the question was given other words while its answer waits, so another page that shows the chat reads it again. */
export const noteChanged = (tx: OrgTx, turn: { chatId: string; messageId: string }, at: Date): Promise<boolean> =>
  noteCodeRead(tx, turn, (read) => (read.wait?.for === 'line' ? { ...read, wait: { ...read.wait, changed: at.toISOString() } } : read))

/** When the time of an answer that waited for the code counts from, or null for one that did not wait (or whose wait began `startingMs` ago). */
export function waitedUntil(read: AgentChatCodeRead | null, nowMs: number, startingMs: number): number | null {
  if (!read?.wait) return null
  const at = Date.parse(read.wait.at)
  return read.wait.state === 'over' ? at : Math.min(nowMs, at + startingMs)
}

async function noteCodeRead(tx: OrgTx, turn: { chatId: string; messageId: string }, change: (read: AgentChatCodeRead) => AgentChatCodeRead): Promise<boolean> {
  const held = await lockCodeRead(tx, turn.messageId)
  if (!held) return false
  const next = change(held.read)
  if (JSON.stringify(next) === JSON.stringify(held.read)) return true
  const [row] = await tx.named('specs.agent_chat.code_read_set')<{ seq: number }>`
    update spec_agent_chat_messages set code_read = ${JSON.stringify(next)}::text::jsonb, seq = seq + 1
    where id = ${turn.messageId} and org_id = ${tx.orgId} returning seq`
  if (row) await notifyAnswer(tx, turn.chatId, turn.messageId, row.seq)
  return true
}

/**
 * What the ended answer's note says: `read`, and the repositories opened on demand that the runner's session held at
 * the end (`commits`, by `owner/name` in lower case) which this answer did not open itself.
 */
export async function finalCodeRead(tx: OrgTx, messageId: string, streamed: AgentChatCodeRead, commits: ReadonlyMap<string, string> | undefined): Promise<AgentChatCodeRead | null> {
  const read = withoutWait(streamed)
  if (!read) return null
  if (!commits || commits.size === 0 || read.onDemand === 0) return read
  const rows = await tx.named('specs.agent_chat.code_read_held')<{ id: string; fullName: string }>`
    select r.id, r.full_name as "fullName"
    from spec_agent_chat_messages m
    join workspace_repositories wr on wr.workspace_id = m.workspace_id and wr.org_id = m.org_id and wr.reading
    join repositories r on r.id = wr.repository_id and r.org_id = wr.org_id
    where m.id = ${messageId} and m.org_id = ${tx.orgId} and lower(r.full_name) in ${tx.sql([...commits.keys()])}
    order by ${nameOrder(tx, tx.fragment`r.full_name`)}, r.id`
  return rows.reduce((out, r) => {
    const known = out.opened.find((o) => o.id === r.id)
    return known?.state === 'open' ? out : withOpened(out, openedRepository(r, { state: 'open', percent: null, error: null }))
  }, read)
}
