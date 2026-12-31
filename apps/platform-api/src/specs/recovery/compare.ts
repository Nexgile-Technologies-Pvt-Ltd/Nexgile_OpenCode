/**
 * SOU-1: the answers after the areas of a long run lay what people wrote beside what the run wrote (docs/specs/recovery-runs.md#what-a-run-reads).
 * An area sees its own code and looks for what is written about it; a sentence of the handbook about a rule that no area thought of was read by
 * nobody. So each text that counts is given to one answer whole, with the criteria of the pages beside it.
 *
 * - **Which texts:** the files and the done tickets that say what should be, as the person who started the run may read them, those first that
 *   an area read or rested on. One answer gets few of them (`COMPARED_CHARS`), so that it goes through them sentence by sentence, and a run has at
 *   most `COMPARISONS_MOST` such answers: of a long Knowledge each gets more, as far as that reaches, and the page of the run says of the rest that
 *   it was not read.
 * - **What was compared** is what these answers were given (`recovery_reads`), when they came to their end: one that failed counts for nothing.
 * - **Which pages:** for each text those that share its rare words, the nearest first, each criterion with its id and the lines of code it rests on.
 *
 * Nothing here logs a name or a word of a file.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { mergeRanges, sourceAnchorsOf, wordsOf } from '@nexgile/spec-model'
import { linesToAgents } from '@nexgile/spec-model/product-odd'
import { standingOf } from '@nexgile/spec-model/source-trust'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { fileFolderPaths } from '../../knowledge/folders.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { readMessage } from '../agent-chat/store.ts'
import type { WithFlags } from '../flags/stored.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import { uuidArray } from '../work-items/rules.ts'
import { earlierPages, newSince, ticketKey } from './earlier-pages.ts'
import { filesLeftOutOf } from './left-out.ts'
import { readsOfRun, type ReadOf } from './source-store.ts'
import { isTestFile } from './plan.ts'
import { filesOf, ticketsOf, type RunFile, type RunTicket, type SourceReader } from './sources.ts'
import { readDocuments, readJobs, type DocumentRow } from './work-store.ts'

/** Characters of files and tickets that one answer compares: `least`, and up to `most` where the answers that are left would not reach everything. */
export const COMPARED_CHARS = { least: 15_000, most: 45_000 } as const
/** Answers of one run that compare. */
export const COMPARISONS_MOST = 8
/** Characters of the pages that it compares them with. */
export const PAGES_CHARS = 160_000
/** A text of which less than this fits is left to the next answer. */
const LEAST_CHARS = 1_000
const TICKETS_LOOKED_AT = 1_000
/** Files asked at once whether they are open to the person just now. */
const FILES_ASKED = 50

/** `isNew`: no answer of an earlier run compared it as it is now, and pages of such runs stand beside it (earlier-pages.ts). */
export type ComparedText = ({ file: RunFile & { folder: string[] }; text: string; isPart: boolean } | { ticket: RunTicket; text: string }) & { isNew?: true }

export interface TextsToCompare {
  texts: ComparedText[]
  /** The same as `recovery_reads` keeps it, with the characters of each. */
  reads: Array<{ what: ReadOf; chars: number }>
  /** Files and tickets that another answer has to compare. */
  left: number
}

/** What the answers of the run that compared and came to their end were given. */
async function comparedIn(tx: OrgTx, runId: string): Promise<{ files: Map<string, Array<{ from: number; to: number }>>; names: Set<string>; /** Characters of files. */ chars: number; tickets: Set<string> }> {
  const rows = await tx.named('specs.recovery.compared')<{ fileId: string | null; reading: string | null; trackerId: string | null; key: string | null; chars: number; ranges: Array<{ from: number; to: number }> }>`
    select r.file_id as "fileId", r.reading::text as reading, r.tracker_id as "trackerId", r.ticket_key as key, r.chars::float8 as chars,
      coalesce((select jsonb_agg(jsonb_build_object('from', lower(p), 'to', upper(p)) order by lower(p)) from unnest(r.parts) p), '[]'::jsonb) as ranges
    from recovery_reads r join recovery_jobs j on j.org_id = r.org_id and j.message_id = r.message_id and j.kind = 'sources' and j.state = 'done'
    where r.org_id = ${tx.orgId} and r.run_id = ${runId}`
  const files = new Map<string, Array<{ from: number; to: number }>>()
  for (const r of rows) if (r.fileId) files.set(`${r.fileId}:${r.reading}`, mergeRanges([...(files.get(`${r.fileId}:${r.reading}`) ?? []), ...r.ranges]))
  return { files, names: new Set(rows.flatMap((r) => (r.fileId ? [r.fileId] : []))), chars: rows.reduce((n, r) => n + (r.fileId ? r.chars : 0), 0), tickets: new Set(rows.flatMap((r) => (r.trackerId ? [`${r.trackerId}:${r.key}`] : []))) }
}

/** What a ticket says: its text, and its comments with their numbers. One that is kept to a group stays out of it. */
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

/** Tickets that are shown by such lines. */
const SPEAKING_MOST = 20

export interface SpeakingTicket {
  key: string
  title: string
  /** Null: its title or its own text. */
  lines: Array<{ comment: number | null; words: string }>
}

/** The number of the comment that a line of `wordsOfTickets` stands in. */
const commentAt = (lines: readonly string[], line: number): number | null => {
  const head = lines.slice(0, line).findLast((l) => COMMENT_LINE.test(l))
  return head ? Number(COMMENT_LINE.exec(head)![1]) : null
}
const COMMENT_LINE = /^Comment (\d+): /

/**
 * WLK-2: of the tickets that decide nothing (open, refused) the lines that may tell an agent what to do. No answer reads such a ticket for itself, and
 * people are told of these words all the same (orders.ts). Once in a run: later answers get none.
 */
export async function speakingTickets(tx: OrgTx, who: SourceReader, runId: string): Promise<SpeakingTicket[]> {
  if (!who.tickets || (await readJobs(tx, runId, { kind: 'sources', state: 'done' })).length > 0) return []
  const tickets = (await ticketsOf(tx, who.projectId, [], TICKETS_LOOKED_AT)).tickets.filter((t) => standingOf(t.told) !== 'counts')
  const words = await wordsOfTickets(tx, tickets)
  return tickets
    .map((t) => {
      const text = `${t.title}\n${words.get(`${t.trackerId}:${t.key}`) ?? ''}`
      const lines = text.split(/\r?\n/)
      return { key: t.key, title: t.title, lines: linesToAgents(text).map((l) => ({ comment: commentAt(lines, l.line), words: l.words.replace(COMMENT_LINE, '') })) }
    })
    .filter((t) => t.lines.length > 0)
    .slice(0, SPEAKING_MOST)
}

/** Characters of the text of these files, about. */
async function charsOfFiles(tx: OrgTx, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0
  const [row] = await tx.named('specs.recovery.compare_sizes')<{ chars: number }>`
    select coalesce(sum(char_length(text)), 0)::float8 as chars from knowledge_chunks where org_id = ${tx.orgId} and file_id = any(${uuidArray(ids)}::uuid[])`
  return row!.chars
}

/** Of `chars` that are left, what the next answer compares when `answers` came to their end. The last one takes what it can: a part that fits nowhere else is not left over. */
export const helpingOf = (chars: number, answers: number): number =>
  answers >= COMPARISONS_MOST - 1 ? COMPARED_CHARS.most : Math.min(COMPARED_CHARS.most, Math.max(COMPARED_CHARS.least, Math.ceil(chars / (COMPARISONS_MOST - answers))))

/**
 * The next texts that no answer of the run compared yet: files, then tickets, and files that not everybody of the project may open in an answer
 * of their own, so that Create asks about them (TRC-9) only for the flags that can hold their words.
 */
export const textsToCompare = (tx: OrgTx, who: SourceReader, runId: string): Promise<TextsToCompare> =>
  // the work of a run is planned for nobody: a file that only some may open is there for the person who started it
  tx.readFilesAs({ userId: who.userId }, () => textsLeft(tx, who, runId))

interface Counting {
  files: RunFile[]
  /** Those of them that not everybody of the project may open. */
  closed: Set<string>
  tickets: RunTicket[]
}

/** The files and tickets that count for a run that this person started, without those that it leaves out. */
export async function whatCounts(tx: OrgTx, who: SourceReader, leftOut: ReadonlySet<string>, o: { isCompared?(ticket: string): boolean; isSeen?(file: string): boolean } = {}): Promise<Counting> {
  const { isCompared = () => false, isSeen = () => false } = o
  const files = (who.knowledge ? await filesOf(tx, who) : []).filter((f) => !leftOut.has(f.id) && standingOf(f.told) === 'counts').toSorted((a, b) => Number(isSeen(b.id)) - Number(isSeen(a.id)))
  const closed = new Set((await restrictedAmong(tx, who.projectId, await peopleOf(tx, who.projectId), files.map((f) => f.id))).map((f) => f.id))
  const tickets = who.tickets ? (await ticketsOf(tx, who.projectId, [], TICKETS_LOOKED_AT)).tickets.filter((t) => standingOf(t.told) === 'counts' && !isCompared(`${t.trackerId}:${t.key}`)) : []
  return { files, closed, tickets }
}

/**
 * #2420: a run that wrote no page has only those of the runs before to lay something beside, and there only what is new since (earlier-pages.ts). `compared`
 * gets what was compared then. Of a run with pages of its own, and of one that has none at all beside it, everything counts.
 */
async function besidePages(tx: OrgTx, runId: string, all: Counting, compared: Map<string, Array<{ from: number; to: number }>>): Promise<Counting> {
  if ((await readDocuments(tx, runId)).length > 0 || (await earlierPages(tx, runId)).length === 0) return all
  const open = all.files.filter((f) => !all.closed.has(f.id))
  const fresh = await newSince(tx, runId, { files: open.map((f) => f.id), tickets: all.tickets })
  for (const [key, ranges] of fresh.before.files) compared.set(key, mergeRanges([...(compared.get(key) ?? []), ...ranges]))
  return { files: open.filter((f) => fresh.files.has(f.id)), closed: new Set(), tickets: all.tickets.filter((t) => fresh.tickets.has(ticketKey(t.trackerId, t.key))) }
}

async function textsLeft(tx: OrgTx, who: SourceReader, runId: string): Promise<TextsToCompare> {
  const [compared, reads, leftOut] = [await comparedIn(tx, runId), await readsOfRun(tx, runId), await filesLeftOutOf(tx, runId)]
  const out: TextsToCompare = { texts: [], reads: [], left: 0 }
  let room = 0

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

  const addTickets = (): void => {
    for (const ticket of tickets) {
      const text = words.get(`${ticket.trackerId}:${ticket.key}`) ?? ''
      const chars = text.length + ticket.title.length
      // one with a long discussion is an answer of its own
      if (chars > (out.texts.length === 0 ? COMPARED_CHARS.most : room)) {
        out.left++
        continue
      }
      out.texts.push({ ticket, text })
      out.reads.push({ what: { trackerId: ticket.trackerId, ticketKey: ticket.key }, chars: text.length })
      room -= chars
    }
  }

  const seen = new Set(reads.files.map((r) => r.fileId))
  const all = await whatCounts(tx, who, leftOut, { isCompared: (key) => compared.tickets.has(key), isSeen: (id) => seen.has(id) })
  const { files: counting, closed, tickets } = await besidePages(tx, runId, all, compared.files)
  const words = await wordsOfTickets(tx, tickets)
  const answers = (await readJobs(tx, runId, { kind: 'sources', state: 'done' })).length
  const ofFiles = (await charsOfFiles(tx, counting.map((f) => f.id))) - compared.chars
  room = helpingOf(Math.max(0, ofFiles) + words.values().reduce((n, w) => n + w.length, 0), answers)
  await addFiles(counting.filter((f) => !closed.has(f.id)))
  addTickets()
  const restricted = counting.filter((f) => closed.has(f.id))
  if (out.texts.length === 0) await addFiles(restricted)
  else out.left += restricted.filter((f) => !compared.names.has(f.id)).length

  const folders = await fileFolderPaths(tx, out.texts.flatMap((t) => ('file' in t ? [t.file.id] : [])))
  for (const t of out.texts) if ('file' in t) t.file.folder = folders.get(t.file.id) ?? []
  return out
}

export interface ComparedPage extends Pick<DocumentRow, 'name' | 'title' | 'kind'> {
  /** Its criteria and rules, each with the first lines of code it rests on: a test only when nothing else does it. */
  lines: Array<{ id: string; text: string; code: string[] }>
  headings: string[]
  /** What was flagged already. */
  flagged: string[]
  /** #2420: a run before wrote it, and it is in the project: only what is new is compared with it (earlier-pages.ts). */
  isEarlier?: true
}

/**
 * The pages by how near they are to the texts: the nearest of each text, then the second of each, and so on, so that a long page about everything does
 * not take the place of the one that a short text is about. A word counts the more, the fewer pages have it.
 */
export function pagesByText(pages: ReadonlyArray<ReadonlySet<string>>, texts: ReadonlyArray<ReadonlySet<string>>): number[] {
  const on = new Map<string, number>()
  for (const words of pages) for (const w of words) on.set(w, (on.get(w) ?? 0) + 1)
  const worth = (w: string) => Math.log(1 + pages.length / on.get(w)!) ** 2
  const near = texts.map((text) =>
    pages
      .map((words, at) => ({ at, score: [...words].reduce((n, w) => n + (text.has(w) ? worth(w) : 0), 0) / Math.sqrt(Math.max(1, words.size)) }))
      .filter((p) => p.score > 0)
      .toSorted((a, b) => b.score - a.score || a.at - b.at)
      .map((p) => p.at),
  )
  const order = new Set<number>()
  for (let rank = 0; rank < pages.length; rank++) for (const own of near) if (own[rank] !== undefined) order.add(own[rank]!)
  return [...order]
}

/**
 * The features of the tree that no page of this run is about, because one of before is, or because a person left them out. What a text says of them
 * does not belong on a page about something else, also when that is the nearest one of a small second run. `shown`: documents that the answer sees.
 */
export async function featuresElsewhere(tx: OrgTx, runId: string, shown: readonly string[] = []): Promise<string[]> {
  const rows = await tx.named('specs.recovery.features_elsewhere')<{ name: string }>`
    select f.name from recovery_features f where f.org_id = ${tx.orgId} and f.run_id = ${runId} and (f.state = 'left_out' or f.document_id is not null)
      and (f.document_id is null or f.document_id <> all(${uuidArray(shown)}::uuid[]))
      and not exists (select 1 from recovery_documents d where d.org_id = f.org_id and d.run_id = f.run_id and (d.feature_id = f.id or d.document_id = f.document_id)) order by f.code, f.id`
  return rows.map((r) => r.name)
}

/** The pages of the run beside these texts, those that are nearest to one of them first (`pagesByText`). `more`: the names of those that do not fit. */
export async function pagesToCompare(tx: OrgTx, runId: string, texts: readonly ComparedText[], chars = PAGES_CHARS): Promise<{ pages: ComparedPage[]; more: string[] }> {
  const messages = new Map<string, Awaited<ReturnType<typeof readMessage>>>()
  const pages: Array<ComparedPage & { words: Set<string>; chars: number }> = []
  for (const doc of await readDocuments(tx, runId)) {
    if (!messages.has(doc.messageId)) messages.set(doc.messageId, await readMessage(tx, doc.messageId))
    const proposal = messages.get(doc.messageId)?.proposals.find((p) => p.id === doc.proposalId && p.kind === 'document') as (DocumentProposal & WithFlags) | undefined
    if (!proposal) continue
    const anchors = sourceAnchorsOf(proposal.markdown, doc.kind)
    const code = Map.groupBy((proposal.sources ?? []).flatMap((s) => ('code' in s ? [{ anchor: s.anchor, path: s.code.path, at: `${s.code.path}:${s.code.lineFrom}${s.code.lineTo > s.code.lineFrom ? `-${s.code.lineTo}` : ''}` }] : [])), (s) => s.anchor)
    const placeOf = (id: string) => (code.get(id) ?? []).toSorted((a, b) => Number(isTestFile(a.path)) - Number(isTestFile(b.path))).slice(0, 1)
    const isLine = (id: string) => !id.startsWith('#')
    // a design is there for its headings: what it says of a rule stands in its feature
    const lines = doc.kind === 'feature' ? anchors.filter((a) => isLine(a.id)).map((a) => ({ id: a.id, text: a.text, code: placeOf(a.id).map((c) => c.at) })) : []
    const page = { name: doc.name, title: doc.title, kind: doc.kind, lines, headings: anchors.filter((a) => !isLine(a.id)).map((a) => a.text), flagged: (proposal.flags ?? []).map((f) => `${f.anchor}: ${f.question}`) }
    pages.push({ ...page, words: new Set([doc.title, ...lines.map((l) => l.text)].flatMap(wordsOf)), chars: lines.reduce((n, l) => n + l.text.length + l.code.join().length + 20, 0) + page.headings.join().length + page.flagged.join().length })
  }
  const features = pages.filter((p) => p.lines.length > 0)
  const near = pagesByText(features.map((p) => p.words), texts.map((t) => new Set(wordsOf(t.text)))).map((at) => features[at]!)
  let room = chars
  const kept = new Set<(typeof pages)[number]>()
  // a page that shares no word with a text, and a design, only where there is room
  for (const page of [...near, ...pages.filter((p) => !near.includes(p))]) {
    if (page.chars > room) continue
    kept.add(page)
    room -= page.chars
  }
  return { pages: pages.filter((p) => kept.has(p)).map(({ words: _words, chars: _chars, ...page }) => page), more: pages.filter((p) => !kept.has(p)).map((p) => p.name) }
}
