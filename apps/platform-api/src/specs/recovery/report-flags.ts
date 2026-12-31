/**
 * SOU-2: the flags on the pages of a long run as lines of its report (docs/specs/recovery-runs.md#its-lines): those that wait with a page that
 * nobody took over yet, and the comments with a flag on the ones that are there, whoever raised them. They are decided at their sentence, and
 * the report says at once how.
 *
 * - The same words of another place, flagged on several pages, are one difference, as they are where a flag is decided (`alsoOn`). Two
 *   flags on one page are two.
 * - A flag whose other place the person may not open is only counted, as everywhere (`placesOf`).
 */
import type { OrgTx } from '@nexgile/db'
import type { CommentPlace, FindingKind, RecoveryReportSide } from '@nexgile/platform-client'
import { wordsOf } from '@nexgile/spec-model'
import { placesOf, type StoredPlace } from '../comment-kinds.ts'
import type { ProposalFlag } from '../flags/stored.ts'
import { keyOf, type StoredFlag } from '../flags/threads.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { ReportPage } from './report-pages.ts'
import { sameQuote } from './source-store.ts'

/** A difference, with every page it stands on. */
export interface FlagLine {
  /** `<thread>`, or `<proposal's page>.<number>`. */
  id: string
  /** What it is about, the same in every run. */
  same: string[]
  kind: FindingKind
  question: string | null
  says: string
  wrote: string
  /** The sentence that it stands at. */
  line: string
  other: CommentPlace | null
  /** The words of the other place, where they are those of a file or a ticket. */
  from: { fileId: string; quote: string } | { ticket: string; quote: string } | null
  /** Files that it rests on: whoever may not open one does not read it. */
  files: string[]
  /** Where it is decided: the first page on which it is open. `threadId` null: the page waits to be taken over. */
  page: ReportPage
  threadId: string | null
  pages: ReportPage[]
  asked: { id: string; at: Date } | null
  settled: Settled | null
}
interface Settled {
  /** The sentence as it is since, or the one that stays; null: somebody closed the flag without a decision about the text. */
  text: string | null
  why: string | null
  by: string | null
  at: string | null
}

interface FlagRow {
  id: string
  page: ReportPage
  threadId: string | null
  kind: FindingKind
  question: string | null
  says: string
  wrote: string
  line: string
  other: StoredPlace | null
  files: string[]
  asked: FlagLine['asked']
  settled: Settled | null
}

type Waiting = Pick<ProposalFlag, 'kind' | 'question' | 'says' | 'wrote' | 'quote' | 'anchorText' | 'other' | 'rests'>

const filesOf = (other: StoredPlace | null) => (other?.type === 'file' ? [other.fileId] : [])

/** The flags of the pages that wait, as their proposals have them. */
async function proposed(tx: OrgTx, pages: readonly ReportPage[]): Promise<FlagRow[]> {
  const waiting = new Map(pages.flatMap((p) => (p.documentId === null ? [[p.id, p] as const] : [])))
  if (waiting.size === 0) return []
  const rows = await tx.named('specs.recovery.report_flags_waiting')<{ id: string; flags: Waiting[] }>`
    select d.id, x -> 'flags' as flags from recovery_documents d join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(m.proposals) = 'array' then m.proposals else '[]'::jsonb end) x
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray([...waiting.keys()])}::uuid[]) and x ->> 'id' = d.proposal_id and jsonb_typeof(x -> 'flags') = 'array'`
  return rows.flatMap(({ id, flags }) =>
    flags.map(({ kind, question, says, wrote, quote, anchorText, other, rests }, n) => ({ id: `${id}.${n}`, page: waiting.get(id)!, threadId: null, kind, question: question || null, says, wrote, line: quote ?? anchorText, other, files: [...filesOf(other), ...(rests ?? [])], asked: null, settled: null })),
  )
}

type ThreadRow = Omit<FlagRow, 'id' | 'page' | 'files' | 'asked' | 'settled' | 'says' | 'wrote'> & {
  threadId: string
  documentId: string
  flag: StoredFlag
  isOpen: boolean
  kept: boolean
  /** What a suggestion wrote there. */
  now: string | null
  why: string | null
  by: string | null
  at: Date | null
  askedId: string | null
  askedAt: Date | null
}

/** The comments with a flag on the pages that are there. Who was asked: whoever was mentioned last, until they said something. */
async function threads(tx: OrgTx, pages: readonly ReportPage[]): Promise<FlagRow[]> {
  const there = new Map(pages.flatMap((p) => (p.documentId !== null && !p.isGone ? [[p.documentId, p] as const] : [])))
  if (there.size === 0) return []
  const rows = await tx.named('specs.recovery.report_flags')<ThreadRow>`
    select t.id as "threadId", t.document_id as "documentId", t.kind, t.flag, t.other, t.status = 'open' as "isOpen", t.kept, coalesce(t.anchor -> 'quote' ->> 'exact', '') as line, q.question,
      s.accepted_text as now, r.body as why, t.resolved_by as by, t.resolved_at as at, m.id as "askedId", m.at as "askedAt"
    from spec_comment_threads t
      left join spec_review_questions q on q.org_id = t.org_id and q.thread_id = t.id
      left join spec_comments r on r.org_id = t.org_id and r.id = t.not_a_problem
      left join lateral (select coalesce(x.accepted_text, x.after_text) as accepted_text from spec_suggestions x where x.org_id = t.org_id and x.id = t.settled_by) s on true
      left join lateral (
        select c.mentions[1] as id, c.created_at as at from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id and c.mentions <> '{}'
          and not exists (select 1 from spec_comments n where n.org_id = c.org_id and n.thread_id = c.thread_id and n.seq > c.seq and n.author_user_id = c.mentions[1])
        order by c.seq desc limit 1
      ) m on t.status = 'open'
    where t.org_id = ${tx.orgId} and t.document_id = any(${uuidArray([...there.keys()])}::uuid[]) and t.flag is not null and t.kind is not null and not t.members_only
    order by t.created_at, t.id`
  return rows.map(({ documentId, flag, isOpen, kept, now, why, by, at, askedId, askedAt, ...t }) => ({
    ...t,
    id: t.threadId,
    page: there.get(documentId)!,
    says: flag.says ?? '',
    wrote: flag.wrote,
    files: filesOf(t.other),
    asked: askedId && askedAt ? { id: askedId, at: askedAt } : null,
    settled: isOpen ? null : { text: kept ? t.line : now, why, by, at: at?.toISOString() ?? null },
  }))
}

const fromOf = (other: StoredPlace | null): FlagLine['from'] =>
  (other?.type === 'file' || other?.type === 'ticket') && other.quote ? (other.type === 'file' ? { fileId: other.fileId, quote: other.quote } : { ticket: other.key, quote: other.quote }) : null

/** Every difference that is flagged on the pages of a run, as this person may read it; `closed`: those that they may not. */
export async function flagsOfRun(tx: OrgTx, projectId: string, userId: string, pages: readonly ReportPage[]): Promise<{ flags: FlagLine[]; closed: number }> {
  const found = [...(await threads(tx, pages)), ...(await proposed(tx, pages))]
  if (found.length === 0) return { flags: [], closed: 0 }
  const places = await placesOf(tx, userId, found.map((f) => ({ id: f.id, projectId, documentId: f.page.documentId ?? '', other: f.other })))
  const groups = new Map<string, FlagRow[]>()
  const onPage = new Map<string, number>()
  for (const f of found) {
    const place = f.other ? JSON.stringify(keyOf(f.other, true)) : JSON.stringify(['nowhere', f.page.name, ...wordsOf(f.line)])
    // the second one of a page that rests on the same words is another difference
    const n = onPage.get(`${f.page.id} ${place}`) ?? 0
    onPage.set(`${f.page.id} ${place}`, n + 1)
    const key = `${place} ${n}`
    groups.set(key, [...(groups.get(key) ?? []), f])
  }
  const flags: FlagLine[] = []
  let closed = 0
  for (const [key, all] of groups) {
    const first = all.find((f) => f.settled === null) ?? all[0]!
    const other = first.other ? (places.get(first.id) ?? null) : null
    if (first.other && !other?.readable) {
      closed++
      continue
    }
    const { page, threadId, kind, question, says, wrote, line, settled } = first
    // the one that was asked about it can be asked on any of the pages
    const asked = settled ? null : (all.find((f) => f.settled === null && f.asked)?.asked ?? null)
    flags.push({ id: first.id, same: [key], kind, question, says, wrote, line, other, from: fromOf(first.other), files: first.files, page, threadId, pages: all.map((f) => f.page), asked, settled })
  }
  return { flags, closed }
}

const TYPES = { file: 'file', attachment: 'file', ticket: 'ticket', code: 'code', document: 'page' } as const

/** What the other place says, as a side of a line. */
export function sideOfFlag({ other, says }: Pick<FlagLine, 'other' | 'says'>): RecoveryReportSide | null {
  if (!other?.readable) return says ? { who: 'agent', name: null, says, headings: [], file: null, url: null } : null
  const name = other.code ? `${other.code.path}:${other.code.line}` : other.name
  return { who: TYPES[other.type], name, says: says || other.quote || null, headings: [], file: other.fileId ? { id: other.fileId, version: null, passage: null } : null, url: other.ticket?.url ?? null }
}

/** Whether a flag rests on these words of a file or a ticket: then it is what this promise is about, with what the page says of it. */
export const isAbout = ({ from }: Pick<FlagLine, 'from'>, promise: { fileId: string | null; ticketKey: string | null; quote: string }): boolean =>
  from !== null && ('fileId' in from ? from.fileId === promise.fileId : from.ticket === promise.ticketKey) && sameQuote(from.quote, promise.quote)

/** How many of the words of a difference a flag has to have to be the same one. */
const SAME = 0.5
const NUMBER = /^\p{N}/u

/**
 * Whether a flag says what the tree said of the feature before its page was written (`text`): both are an agent's words about the same two places,
 * so they share the longer ones, and every number.
 */
export function saysTheSame(flag: Pick<FlagLine, 'question' | 'says' | 'wrote' | 'line'>, text: string): boolean {
  const own = new Set(wordsOf([flag.question ?? '', flag.says, flag.wrote, flag.line].join(' ')))
  const words = [...new Set(wordsOf(text))]
  const long = words.filter((w) => w.length > 3 || NUMBER.test(w))
  return long.length > 0 && long.every((w) => !NUMBER.test(w) || own.has(w)) && long.filter((w) => own.has(w)).length >= SAME * long.length
}
