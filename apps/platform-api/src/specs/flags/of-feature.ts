/**
 * DGN-3: what is open about a feature and what was decided of it, for the design that says how the feature works inside (recovery/feature-designs.ts).
 *
 * - While the feature is a proposal its flags wait with that; once a person created it they are comments of its document. A flag keeps its key from
 *   the one to the other (`raised_from`), so that an answer which began before Create goes on with the same names.
 * - Of a comment that is no flag only a finding counts (`kind`): it says that something is wrong, missing or unclear. An ordinary remark does not, and
 *   neither does a comment that guests do not see: a design has readers of its own.
 * - What the other place says is read with the rights of whoever reads: the question alone is everybody's.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { FindingKind } from '@nexgile/platform-client'
import { placesOf, type StoredPlace } from '../comment-kinds.ts'
import type { ProposalFlag } from './stored.ts'

export interface FeatureFlag {
  /** How an answer names it. */
  key: string
  question: string
  kind: FindingKind
  /** The number of the requirement or criterion that it stands at. */
  number: string | null
  /** The words that it is about. */
  line: string
  /** What the other place says, what was written for now, and what one may answer; null and none where the reader may not open that place. */
  says: string | null
  wrote: string | null
  answers: string[]
  /** What became of it; null: it is open. */
  decision: { answer: string | null; at: Date; /** Who closed it. */ by: string | null } | null
  /** The files of Knowledge whose words are above. */
  fileIds: string[]
}

/** The key of a flag: of the place in its proposal, else of its comment. */
export const flagKeyOf = (from: string): string => createHash('sha256').update(from).digest('hex').slice(0, 8)

const NUMBER = /(?:REQ|AC|NFR)-[A-Z0-9-]{0,80}\d(?:\.\d+)*/i
const LINE_CHARS = 400
const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim()
const folded = (s: string) => oneLine(s).replace(/[*_`\\]/g, '').toLowerCase()

/** The number that a line of the feature begins with, or the nearest one above it. Pure. */
export function numberAt(markdown: string, words: string): string | null {
  const own = NUMBER.exec(words.slice(0, 80))?.[0]
  if (own) return own
  const looked = folded(words).slice(0, 80)
  if (looked === '') return null
  // a value that was changed since stands in the line and not in the words
  return nearestTo(markdown, (line) => line.includes(looked)) ?? (/\d/.test(looked) ? nearestTo(markdown, (line) => sameDigits(line).includes(sameDigits(looked))) : null)
}

const sameDigits = (s: string) => s.replace(/\d+(?:[.,]\d+)*/g, '0')

function nearestTo(markdown: string, isIt: (line: string) => boolean): string | null {
  let last: string | null = null
  for (const line of markdown.split('\n')) {
    if (/^ {0,3}#{1,2}\s/.test(line)) last = null
    last = NUMBER.exec(line.slice(0, 80))?.[0] ?? last
    if (isIt(folded(line))) return last
  }
  return null
}

const filesOf = (other: StoredPlace | null, rests: readonly string[] = []): string[] => [...new Set([...(other?.type === 'file' ? [other.fileId] : []), ...rests])]

/** The flags that wait with a proposed feature. `from`: `<answer>:<proposal>`. */
export async function flagsOfProposed(tx: OrgTx, userId: string, projectId: string, from: string, markdown: string, flags: readonly ProposalFlag[]): Promise<FeatureFlag[]> {
  const places = await placesOf(tx, userId, flags.map((f, n) => ({ id: String(n), projectId, documentId: '', other: f.other })))
  return flags.map((f, n) => {
    const isOpen = f.other === null || places.get(String(n))?.readable === true
    return {
      key: flagKeyOf(`${from}:${n}`),
      question: oneLine(f.question),
      kind: f.kind,
      number: numberAt(markdown, f.anchor.startsWith('#') ? f.anchorText : f.anchor),
      line: oneLine(f.quote ?? f.anchorText).slice(0, LINE_CHARS),
      says: isOpen ? f.says : null,
      wrote: isOpen ? f.wrote : null,
      answers: isOpen ? f.answers.map((a) => a.title) : [],
      decision: null,
      fileIds: isOpen ? filesOf(f.other, f.rests) : [],
    }
  })
}

interface Row {
  id: string
  raisedFrom: string | null
  kind: FindingKind
  quote: string
  other: StoredPlace | null
  says: string | null
  wrote: string | null
  question: string | null
  answers: string[]
  isOpen: boolean
  decidedAt: Date | null
  decidedBy: string | null
  chosen: string | null
}

/** The most that a design says something of; the ones after them stay comments of the page. */
export const FLAGS_READ = 60

/** The flags and findings of a document that is there: those that are open first, then those that somebody closed, each from the oldest on. */
export async function flagsOfDocument(tx: OrgTx, userId: string, projectId: string, documentId: string, markdown: string): Promise<FeatureFlag[]> {
  const rows = await tx.named('specs.flags.of_document')<Row>`
    select t.id, t.raised_from as "raisedFrom", t.kind, coalesce(t.anchor -> 'quote' ->> 'exact', '') as quote, t.other, t.flag ->> 'says' as says, t.flag ->> 'wrote' as wrote, t.status = 'open' as "isOpen",
      t.resolved_at as "decidedAt", t.resolved_by as "decidedBy", first.body as question,
      coalesce((select array_agg(a ->> 'title' order by n) from jsonb_array_elements(q.answers) with ordinality as x(a, n)), '{}') as answers,
      -- what was chosen: the answer of the suggestion that settled it, the words that say why the text stays, or the last thing that somebody wrote below it
      case when t.status = 'resolved' then coalesce(s.source_ref ->> 'answer', s.after_text, kept.body, (
        select c.body from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id and c.id <> first.id and c.deleted_at is null and c.source = 'person' order by c.seq desc limit 1)) end as chosen
    from spec_comment_threads t
      left join lateral (select c.id, c.body from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null order by c.seq limit 1) first on true
      left join spec_review_questions q on q.org_id = t.org_id and q.thread_id = t.id
      left join spec_comments kept on kept.org_id = t.org_id and kept.id = t.not_a_problem and kept.deleted_at is null
      left join spec_suggestions s on s.org_id = t.org_id and s.id = t.settled_by and s.status = 'accepted'
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.document_id = ${documentId} and t.kind is not null and not t.members_only
    order by t.status = 'open' desc, t.created_at, t.id limit ${FLAGS_READ}`
  const places = await placesOf(tx, userId, rows.map((t) => ({ id: t.id, projectId, documentId, other: t.other })))
  return rows.flatMap((t): FeatureFlag[] => {
    if (t.question === null) return []
    const mayRead = t.other === null || places.get(t.id)?.readable === true
    return [
      {
        key: flagKeyOf(t.raisedFrom ?? t.id),
        question: oneLine(t.question),
        kind: t.kind,
        number: numberAt(markdown, t.quote),
        line: oneLine(t.quote).slice(0, LINE_CHARS),
        says: mayRead ? t.says : null,
        wrote: mayRead ? t.wrote : null,
        answers: mayRead ? t.answers : [],
        decision: t.isOpen ? null : { answer: t.chosen === null ? null : oneLine(t.chosen).slice(0, LINE_CHARS), at: t.decidedAt!, by: t.decidedBy },
        fileIds: mayRead ? filesOf(t.other) : [],
      },
    ]
  })
}
