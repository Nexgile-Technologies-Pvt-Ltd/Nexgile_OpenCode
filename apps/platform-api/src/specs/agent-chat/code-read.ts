/**
 * RPO-5.1: what an answer read of the project's code, `spec_agent_chat_messages.code_read` (`AgentChatCodeRead`): how
 * many repositories the agent had in its folder when the turn started, how many it could open on demand, and the ones it
 * opened. Written when the turn starts (turns.ts), by `open_repository` while a repository is opened (each change moves
 * the answer's `seq` and wakes its streams, so the person sees the progress), and once more when the answer ends, with
 * the repositories an earlier question of the chat had opened and this one read too (service.ts). RPO-5.2: also how many
 * of the project's repositories `search_code_all` searched.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_REPOSITORIES_OPENED_MAX, type AgentChatCodeRead, type AgentChatCodeSearch, type AgentChatOpenedRepository } from '@nexgile/platform-client'
import { openingStep, type KeptReading } from '../../code-index/reading.ts'
import { codeReadOf, notifyAnswer } from './store.ts'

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
    select code_read as "codeRead" from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId} and status = 'streaming' for update`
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
export async function finalCodeRead(tx: OrgTx, messageId: string, read: AgentChatCodeRead, commits: ReadonlyMap<string, string> | undefined): Promise<AgentChatCodeRead> {
  if (!commits || commits.size === 0 || read.onDemand === 0) return read
  const rows = await tx.named('specs.agent_chat.code_read_held')<{ id: string; fullName: string }>`
    select r.id, r.full_name as "fullName"
    from spec_agent_chat_messages m
    join workspace_repositories wr on wr.workspace_id = m.workspace_id and wr.org_id = m.org_id and wr.reading
    join repositories r on r.id = wr.repository_id and r.org_id = wr.org_id
    where m.id = ${messageId} and m.org_id = ${tx.orgId} and lower(r.full_name) in ${tx.sql([...commits.keys()])}
    order by lower(r.full_name), r.id`
  return rows.reduce((out, r) => {
    const known = out.opened.find((o) => o.id === r.id)
    return known?.state === 'open' ? out : withOpened(out, openedRepository(r, { state: 'open', percent: null, error: null }))
  }, read)
}
