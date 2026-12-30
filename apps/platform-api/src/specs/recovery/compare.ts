/**
 * SOU-1: the answers after the areas of a long run lay what people wrote beside what the run wrote (docs/specs/recovery-runs.md#what-a-run-reads).
 * An area sees its own code and looks for what is written about it; a sentence of the handbook about a rule that no area thought of was read by
 * nobody. So each text that counts is given to one answer whole, with the criteria of the pages beside it.
 *
 * - **Which texts:** the files and the done tickets that say what should be, as the person who started the run may read them, those first that
 *   an area read or rested on. One answer gets `COMPARED_CHARS` of them, and a run has at most `COMPARISONS_MOST` such answers: a long
 *   Knowledge is compared as far as that reaches, and the page of the run says of the rest that it was not read.
 * - **What was compared** is what these answers were given (`recovery_reads`), when they came to their end: one that failed counts for nothing.
 * - **Which pages:** those whose words are in the texts, each criterion with its id and the lines of code it rests on.
 *
 * Nothing here logs a name or a word of a file.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { mergeRanges, sourceAnchorsOf, wordsOf } from '@nexgile/spec-model'
import { standingOf } from '@nexgile/spec-model/source-trust'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { fileFolderPaths } from '../../knowledge/folders.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { readMessage } from '../agent-chat/store.ts'
import type { WithFlags } from '../flags/stored.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import { readsOfRun, type ReadOf } from './source-store.ts'
import { filesOf, ticketsOf, type RunFile, type RunTicket, type SourceReader } from './sources.ts'
import { readDocuments, type DocumentRow } from './work-store.ts'

/** Characters of files and tickets that one answer compares. */
export const COMPARED_CHARS = 90_000
/** Answers of one run that compare. */
export const COMPARISONS_MOST = 4
/** Characters of the pages that it compares them with. */
const PAGES_CHARS = 120_000
/** A text of which less than this fits is left to the next answer. */
const LEAST_CHARS = 1_000
const TICKETS_LOOKED_AT = 1_000
/** Files asked at once whether they are open to the person just now. */
const FILES_ASKED = 50

export type ComparedText = { file: RunFile & { folder: string[] }; text: string; isPart: boolean } | { ticket: RunTicket; text: string }

export interface TextsToCompare {
  texts: ComparedText[]
  /** The same as `recovery_reads` keeps it, with the characters of each. */
  reads: Array<{ what: ReadOf; chars: number }>
  /** Files and tickets that another answer has to compare. */
  left: number
}

/** What the answers of the run that compared and came to their end were given. */
async function comparedIn(tx: OrgTx, runId: string): Promise<{ files: Map<string, Array<{ from: number; to: number }>>; names: Set<string>; tickets: Set<string> }> {
  const rows = await tx.named('specs.recovery.compared')<{ fileId: string | null; reading: string | null; trackerId: string | null; key: string | null; ranges: Array<{ from: number; to: number }> }>`
    select r.file_id as "fileId", r.reading::text as reading, r.tracker_id as "trackerId", r.ticket_key as key,
      coalesce((select jsonb_agg(jsonb_build_object('from', lower(p), 'to', upper(p)) order by lower(p)) from unnest(r.parts) p), '[]'::jsonb) as ranges
    from recovery_reads r join recovery_jobs j on j.org_id = r.org_id and j.message_id = r.message_id and j.kind = 'sources' and j.state = 'done'
    where r.org_id = ${tx.orgId} and r.run_id = ${runId}`
  const files = new Map<string, Array<{ from: number; to: number }>>()
  for (const r of rows) if (r.fileId) files.set(`${r.fileId}:${r.reading}`, mergeRanges([...(files.get(`${r.fileId}:${r.reading}`) ?? []), ...r.ranges]))
  return { files, names: new Set(rows.flatMap((r) => (r.fileId ? [r.fileId] : []))), tickets: new Set(rows.flatMap((r) => (r.trackerId ? [`${r.trackerId}:${r.key}`] : []))) }
}

/** What a ticket that is done says: its text, and its comments with their numbers. One that is kept to a group stays out of it. */
async function wordsOfTickets(tx: OrgTx, tickets: readonly RunTicket[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const [trackerId, own] of Map.groupBy(tickets, (t) => t.trackerId)) {
    const rows = await tx.named('specs.recovery.compare_tickets')<{ key: string; body: string; comments: Array<{ number: number; body: string }> }>`
      select i.key, i.body, coalesce((select jsonb_agg(jsonb_build_object('number', c.number, 'body', c.body) order by c.number) from tracker_comments c where c.org_id = i.org_id and c.item_id = i.id and not c.limited), '[]'::jsonb) as comments
      from tracker_items i where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.state = 'here' and i.key = any(${textArray(own.map((t) => t.key))}::text[])`
    for (const row of rows) out.set(`${trackerId}:${row.key}`, redactSecretsInText([row.body.trim(), ...row.comments.map((c) => `Comment ${c.number}: ${c.body.trim()}`)].filter(Boolean).join('\n\n')))
  }
  return out
}

/**
 * The next texts that no answer of the run compared yet: files, then tickets, and files that not everybody of the project may open in an answer
 * of their own, so that Create asks about them (TRC-9) only for the flags that can hold their words.
 */
export const textsToCompare = (tx: OrgTx, who: SourceReader, runId: string, chars = COMPARED_CHARS): Promise<TextsToCompare> =>
  // the work of a run is planned for nobody: a file that only some may open is there for the person who started it
  tx.readFilesAs({ userId: who.userId }, () => textsLeft(tx, who, runId, chars))

async function textsLeft(tx: OrgTx, who: SourceReader, runId: string, chars: number): Promise<TextsToCompare> {
  const [compared, reads] = [await comparedIn(tx, runId), await readsOfRun(tx, runId)]
  const out: TextsToCompare = { texts: [], reads: [], left: 0 }
  let room = chars

  const addFiles = async (files: readonly RunFile[]): Promise<void> => {
    for (let i = 0; i < files.length; i += FILES_ASKED) {
      const some = files.slice(i, i + FILES_ASKED)
      // SRC-6.3: a file whose source could not say just now who may open it is not read either
      const open = await readableKnowledgeFiles(tx, who.userId, some.map((f) => f.id), { inProject: who.projectId, whenUnchecked: 'leave_out' })
      for (const file of some.filter((f) => open.has(f.id))) {
        if (room < LEAST_CHARS) {
          if (!compared.names.has(file.id)) out.left++
          continue
        }
        const text = await knowledgeFileText(tx, file.id)
        if (!text?.reading || !text.markdown.trim()) continue
        const done = compared.files.get(`${file.id}:${text.reading}`) ?? []
        const isDone = (part: number) => done.some((r) => r.from <= part && part < r.to)
        const first = text.parts.findIndex((p) => !isDone(p.part))
        if (first === -1) continue
        const from = first === 0 ? 0 : text.parts[first - 1]!.end
        const last = text.parts.findLastIndex((p, at) => at >= first && !isDone(p.part) && p.end - from <= room)
        if (last === -1) {
          out.left++
          room = 0
          continue
        }
        const words = text.markdown.slice(from, text.parts[last]!.end).trim()
        out.texts.push({ file: { ...file, folder: [] }, text: words, isPart: from > 0 || last < text.parts.length - 1 })
        out.reads.push({ what: { fileId: file.id, reading: text.reading, parts: text.parts.slice(first, last + 1).map((p) => p.part) }, chars: words.length })
        room -= words.length
        if (last < text.parts.length - 1) out.left++
      }
    }
  }

  const addTickets = async (): Promise<void> => {
    const { tickets } = await ticketsOf(tx, who.projectId, [], TICKETS_LOOKED_AT)
    const done = tickets.filter((t) => standingOf(t.told) === 'counts' && !compared.tickets.has(`${t.trackerId}:${t.key}`))
    const words = await wordsOfTickets(tx, done)
    for (const ticket of done) {
      const text = words.get(`${ticket.trackerId}:${ticket.key}`) ?? ''
      if (text.length + ticket.title.length > room) {
        out.left++
        continue
      }
      out.texts.push({ ticket, text })
      out.reads.push({ what: { trackerId: ticket.trackerId, ticketKey: ticket.key }, chars: text.length })
      room -= text.length + ticket.title.length
    }
  }

  const seen = new Set(reads.files.map((r) => r.fileId))
  const counting = (who.knowledge ? await filesOf(tx, who) : []).filter((f) => standingOf(f.told) === 'counts').toSorted((a, b) => Number(seen.has(b.id)) - Number(seen.has(a.id)))
  const closed = new Set((await restrictedAmong(tx, who.projectId, await peopleOf(tx, who.projectId), counting.map((f) => f.id))).map((f) => f.id))
  await addFiles(counting.filter((f) => !closed.has(f.id)))
  if (who.tickets) await addTickets()
  const restricted = counting.filter((f) => closed.has(f.id))
  if (out.texts.length === 0) await addFiles(restricted)
  else out.left += restricted.filter((f) => !compared.names.has(f.id)).length

  const folders = await fileFolderPaths(tx, out.texts.flatMap((t) => ('file' in t ? [t.file.id] : [])))
  for (const t of out.texts) if ('file' in t) t.file.folder = folders.get(t.file.id) ?? []
  return out
}

export interface ComparedPage extends Pick<DocumentRow, 'name' | 'title' | 'kind'> {
  /** Its criteria and rules, each with the lines of code it rests on. */
  lines: Array<{ id: string; text: string; code: string[] }>
  headings: string[]
  /** What was flagged already. */
  flagged: string[]
}

/** The pages of the run beside these texts: those first that have the most of their words. `more`: the names of those that do not fit. */
export async function pagesToCompare(tx: OrgTx, runId: string, texts: readonly ComparedText[], chars = PAGES_CHARS): Promise<{ pages: ComparedPage[]; more: string[] }> {
  const said = new Set(texts.flatMap((t) => wordsOf(t.text)))
  const messages = new Map<string, Awaited<ReturnType<typeof readMessage>>>()
  const pages: Array<ComparedPage & { hits: number; chars: number }> = []
  for (const doc of await readDocuments(tx, runId)) {
    if (!messages.has(doc.messageId)) messages.set(doc.messageId, await readMessage(tx, doc.messageId))
    const proposal = messages.get(doc.messageId)?.proposals.find((p) => p.id === doc.proposalId && p.kind === 'document') as (DocumentProposal & WithFlags) | undefined
    if (!proposal) continue
    const anchors = sourceAnchorsOf(proposal.markdown, doc.kind)
    const code = Map.groupBy((proposal.sources ?? []).flatMap((s) => ('code' in s ? [{ anchor: s.anchor, at: `${s.code.path}:${s.code.lineFrom}${s.code.lineTo > s.code.lineFrom ? `-${s.code.lineTo}` : ''}` }] : [])), (s) => s.anchor)
    const isLine = (id: string) => !id.startsWith('#')
    // a design is there for its headings: what it says of a rule stands in its feature
    const lines = doc.kind === 'feature' ? anchors.filter((a) => isLine(a.id)).map((a) => ({ id: a.id, text: a.text, code: (code.get(a.id) ?? []).map((c) => c.at) })) : []
    const page = { name: doc.name, title: doc.title, kind: doc.kind, lines, headings: anchors.filter((a) => !isLine(a.id)).map((a) => a.text), flagged: (proposal.flags ?? []).map((f) => `${f.anchor}: ${f.question}`) }
    const words = new Set(lines.flatMap((l) => wordsOf(l.text)))
    pages.push({ ...page, hits: [...words].filter((w) => said.has(w)).length, chars: lines.reduce((n, l) => n + l.text.length + l.code.join().length + 20, 0) + page.headings.join().length + page.flagged.join().length })
  }
  let room = chars
  const kept = new Set(pages.toSorted((a, b) => b.hits - a.hits).filter((p) => (room -= p.chars) >= 0))
  return { pages: pages.filter((p) => kept.has(p)).map(({ hits: _hits, chars: _chars, ...page }) => page), more: pages.filter((p) => !kept.has(p)).map((p) => p.name) }
}
