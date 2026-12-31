/**
 * DPH-8: the lists of what the agent took from pictures and notes, in the database (`spec_agent_chat_messages.taken`): what the
 * cards of a chat hold and what its person made of them, the source that a line is of a criterion, and the criterion that is
 * written on a line. Everything runs in the caller's transaction, as the person of the chat.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatAnswers, RequirementSourceProblem, TakenLine } from '@nexgile/platform-client'
import { sameBytes } from './same.ts'
import { type CheckedSource, checkSourceTarget, type LineSource, partSource, type QuotedFiles, saidSource, SourceRefused, type SourceReader, textArray } from '../requirement-sources.ts'
import { addedLines, lastLine, lineKey, type CardOf, type StoredList } from './lists.ts'

export interface TakenCard {
  messageId: string
  askedAt: Date
  lists: StoredList[]
  /** What the person sent for it; null while they did not. */
  answers: AgentChatAnswers | null
  answeredAt: Date | null
}

/** The lists as a message holds them; none for anything else. */
export const takenOf = (raw: unknown): StoredList[] => (Array.isArray(raw) ? (raw as StoredList[]) : [])

/** The cards of a chat with lists, the oldest first. */
export async function cardsOf(tx: OrgTx, chatId: string): Promise<TakenCard[]> {
  const rows = await tx.named('specs.taken.cards')<{ messageId: string; askedAt: Date; taken: unknown; answers: AgentChatAnswers | null; answeredAt: Date | null }>`
    select m.id as "messageId", m.created_at as "askedAt", m.taken, a.answers, a.created_at as "answeredAt"
    from spec_agent_chat_messages m
      left join lateral (select p.answers, p.created_at from spec_agent_chat_messages p
        where p.org_id = m.org_id and p.chat_id = m.chat_id and p.role = 'person' and p.answers ->> 'messageId' = m.id::text order by p.created_at limit 1) a on true
    where m.org_id = ${tx.orgId} and m.chat_id = ${chatId} and m.role = 'agent' and m.taken is not null and m.status in ('streaming', 'done')
    order by m.created_at, m.id`
  return rows.map(({ taken, ...r }) => ({ ...r, lists: takenOf(taken) }))
}

/** What the lists of a new card have to know of the chat's earlier ones, and of what rests on the same pictures already. */
export async function cardContext(tx: OrgTx, projectId: string, cards: readonly TakenCard[], same: readonly string[]): Promise<CardOf> {
  const struck = new Map<string, Set<string>>()
  for (const { lists, answers } of cards) {
    // a card that was skipped as a whole says of no line that it is wrong
    const gone = new Set(answers?.skipped ? [] : (answers?.taken?.struck ?? []))
    for (const list of lists) for (const line of list.lines) if (gone.has(line.id)) struck.set(list.same, (struck.get(list.same) ?? new Set()).add(lineKey(line)))
  }
  const used = new Map<string, Map<string, NonNullable<TakenLine['at']>>>()
  const rows = await tx.named('specs.taken.used')<{ same: string; kind: string; name: string; says: string; anchor: string; title: string; documentId: string }>`
    select r.part ->> 'same' as same, r.part ->> 'kind' as kind, r.part ->> 'name' as name, r.part ->> 'says' as says, r.anchor, d.title, d.id as "documentId"
    from requirement_sources r join spec_documents d on d.id = r.document_id and d.org_id = r.org_id and d.deleted_at is null
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.part is not null and r.part ->> 'same' = any(${textArray([...new Set(same)])}::text[])
      and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
    order by r.activated_at desc`
  for (const { same: of, anchor, title, documentId, ...line } of rows) used.set(of, (used.get(of) ?? new Map()).set(lineKey(line), { anchor, title: title.slice(0, 300), documentId }))
  return { after: Math.max(0, ...cards.map((c) => lastLine(c.lists, c.answers?.taken ?? null))), struck, used }
}

type Found = { card: TakenCard; line: { kind: 'taken'; list: StoredList; line: TakenLine } | { kind: 'added'; text: string } } | { problem: Extract<RequirementSourceProblem, 'line_not_found' | 'line_struck' | 'line_not_agreed'> }

/** A line of the chat by its id, when the person agreed to it. */
export function lineOf(cards: readonly TakenCard[], id: string): Found {
  for (const card of cards) {
    const taken = card.answers?.taken
    const added = taken && !card.answers?.skipped ? addedLines(card.lists, taken).find((a) => a.id === id) : undefined
    if (added) return { card, line: { kind: 'added', text: added.text } }
    for (const list of card.lists) {
      const line = list.lines.find((l) => l.id === id)
      if (!line) continue
      if (!card.answers || card.answers.skipped || !taken) return { problem: 'line_not_agreed' }
      if (taken.struck.includes(id)) return { problem: 'line_struck' }
      return { card, line: { kind: 'taken', list, line } }
    }
  }
  return { problem: 'line_not_found' }
}

/** The knowledge file of the project that has these bytes, when the reader may open it: a picture is kept once. */
export async function sameFile(tx: OrgTx, projectId: string, sha256: string): Promise<{ id: string; version: number } | null> {
  const [row] = await tx.named('specs.taken.same_file')<{ id: string; version: number }>`
    select f.id, f.current_version as version from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and v.sha256 = ${sha256} and f.status not in ('deleted', 'refused', 'failed') order by f.created_at limit 1`
  return row ?? null
}

/** A line as the source of a criterion: its part of the picture, the words of the notes, or what the person said. */
export async function lineSource(tx: OrgTx, reader: SourceReader, projectId: string, cards: readonly TakenCard[], id: string, files: QuotedFiles): Promise<CheckedSource> {
  const found = lineOf(cards, id)
  if ('problem' in found) throw new SourceRefused(found.problem)
  const { card, line: of } = found
  if (of.kind === 'added') return saidSource({ commentId: null, words: of.text, by: reader.userId, at: card.answeredAt ?? card.askedAt })
  const { list, line } = of
  if (list.from === 'message') return saidSource({ commentId: null, words: line.quote || line.says || line.name, by: reader.userId, at: card.askedAt })
  if (!list.isPicture) {
    if (!line.quote || !list.refId) throw new SourceRefused('quote_missing')
    return checkSourceTarget(tx, reader, projectId, list.from === 'knowledge' ? { kind: 'knowledge', fileId: list.refId, quote: line.quote } : { kind: 'attachment', attachmentId: list.refId, quote: line.quote }, files)
  }
  const part = { kind: line.kind, name: line.name, says: line.says, box: line.box, page: list.page, picture: list.picture, width: list.width, height: list.height, same: list.same }
  if (list.from === 'frame') return partSource({ kind: 'frame', refId: list.refId!, label: list.name, url: list.same, part })
  if (list.from === 'knowledge') {
    const file = await files.file(list.refId!)
    if (!file) throw new SourceRefused('not_found')
    return partSource({ kind: 'knowledge', fileId: file.id, fileVersion: list.version ?? file.currentVersion, part })
  }
  // the picture was kept in Knowledge, where everybody who reads the page can open it; else it stays with the chat
  const kept = await sameFile(tx, projectId, list.same.slice(0, 64))
  if (kept && (await files.file(kept.id))) return partSource({ kind: 'knowledge', fileId: kept.id, fileVersion: kept.version, part })
  return partSource({ kind: 'attachment', refId: list.refId!, label: list.name, part })
}

/** The lines of the person's chats as sources (`checkNamedSources`); each chat is read once. */
export function takenLinesOf(tx: OrgTx, reader: SourceReader, projectId: string): LineSource {
  const chats = new Map<string, Promise<TakenCard[]>>()
  const cardsHere = async (chatId: string) => {
    const [own] = await tx.named('specs.taken.own_chat')<{ id: string }>`
      select id from spec_agent_chats where org_id = ${tx.orgId} and id = ${chatId} and user_id = ${reader.userId} and project_id = ${projectId}`
    return own ? cardsOf(tx, chatId) : []
  }
  return async ({ chatId, line }, files) => {
    if (!chats.has(chatId)) chats.set(chatId, cardsHere(chatId))
    return lineSource(tx, reader, projectId, await chats.get(chatId)!, line, files)
  }
}

/** Notes at the lines which criterion rests on them now, and answers the lines of the chat that nothing rests on yet. */
export async function noteWritten(tx: OrgTx, chatId: string, written: ReadonlyArray<{ line: string; anchor: string; title: string; documentId: string | null }>): Promise<Array<{ id: string; name: string }>> {
  const cards = (await cardsOf(tx, chatId)).filter((c) => c.answers && !c.answers.skipped)
  const at = new Map(written.map((w) => [w.line, { anchor: w.anchor.slice(0, 200), title: w.title.slice(0, 300), documentId: w.documentId }]))
  const open: Array<{ id: string; name: string }> = []
  for (const card of cards) {
    let changed = false
    const struck = new Set(card.answers?.taken?.struck ?? [])
    for (const list of card.lists) {
      for (const line of list.lines) {
        const now = at.get(line.id)
        if (now) {
          line.at = now
          changed = true
        }
        if (!line.at && !struck.has(line.id)) open.push({ id: line.id, name: line.name || line.says })
      }
    }
    if (changed) await tx.named('specs.taken.written')`update spec_agent_chat_messages set taken = ${JSON.stringify(card.lists)}::text::jsonb where id = ${card.messageId} and org_id = ${tx.orgId}`
  }
  return open
}
