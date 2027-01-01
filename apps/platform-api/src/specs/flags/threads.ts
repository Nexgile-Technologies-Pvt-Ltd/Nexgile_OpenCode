/**
 * SOU-2: the flags among the comment threads (docs/specs/comments.md#flags): what a thread keeps of the difference that an agent raised with the
 * page it wrote, and what its reader sees of it.
 *
 * - The thread's own words are the question alone. What the other place says, what was written for now, and the answers are read with the
 *   thread (`flagsOf`) by whoever may open that place, and by nobody else.
 * - `markOf` and `placeMarkOf` are hashes, not texts: by the first a flag that somebody closed is not raised again for the same words and
 *   the same source, by the second the same difference on other pages is found.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { FLAG_LIMITS, type CommentPlace, type FindingKind, type ThreadFlag } from '@nexgile/platform-client'
import type { SpecAnchor } from '@nexgile/spec-editor'
import { wordsOf } from '@nexgile/spec-model'
import { effectiveRole, findLiveDocumentProject } from '../authz.ts'
import type { StoredPlace } from '../comment-kinds.ts'
import type { SettledFlag } from './stored.ts'
import { questionsOf, writeQuestion, type StoredQuestion } from '../review-walk/store.ts'

/** `spec_comment_threads.flag`. `says` goes when the file it is about is removed. */
export interface StoredFlag {
  says?: string
  wrote: string
  /** DPH-5: who might know the answer. */
  who?: string
  /** WHL-4: a person decided it while the page waited to be taken over: what holds, and the words that it was about then. */
  decided?: Pick<SettledFlag, 'text' | 'why' | 'at' | 'line'>
}

/** What a new thread gets as a flag. */
export interface NewFlag {
  said: StoredFlag
  /** Which flag of which proposal: a thread is made once for each, and its other place was checked with the proposal. Null: an agent wrote it as a comment. */
  raisedFrom: string | null
  /** The words of the line it stands in. */
  line: string
  /** The answers to choose from; null for one without any. */
  ask: Pick<StoredQuestion, 'question' | 'answers' | 'recommended'> | null
}

/** The place of the change on the other side, as its words were quoted (`changeOf`). */
const otherAnchorOf = (other: StoredPlace | null): SpecAnchor | null =>
  other?.type === 'document' && other.range && other.quote !== null ? { ...other.range, quote: { ...other.range.quote, exact: other.quote } } : null

/** Keeps the answers of a new flag, for its thread at `anchor`. */
export async function writeAnswers(tx: OrgTx, documentId: string, threadId: string, ask: NonNullable<NewFlag['ask']>, anchor: SpecAnchor | null, other: StoredPlace | null, madeAt: Date): Promise<void> {
  await writeQuestion(tx, documentId, { ...ask, threadId, why: '', afterIds: [], anchor, otherAnchor: otherAnchorOf(other), jobId: null, model: null, madeAt })
}

const sha256 = (parts: readonly unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const folded = (text: string) => wordsOf(text).join(' ')

/** What the other place is, in the same words however it was quoted. Lines of code move, so for a mark that outlives a change their file is enough. */
export function keyOf(other: StoredPlace, exact: boolean): unknown[] {
  switch (other.type) {
    case 'document':
      return ['document', other.documentId, other.quote === null ? (other.anchor ?? '') : folded(other.quote)]
    case 'file':
      return ['file', other.fileId, folded(other.quote ?? '')]
    case 'ticket':
      return ['ticket', other.key, other.comment, folded(other.quote ?? '')]
    case 'attachment':
      return ['attachment', other.name, folded(other.quote ?? '')]
    case 'code':
      return ['code', other.repository, other.path, ...(exact ? [other.line, other.endLine] : [])]
  }
}

/** The id that a line begins with: the same rule has another one on the next page that is written about it. */
const OWN_ID = /^\s*(?:REQ|AC)-[A-Z0-9-]*\d(?:\.\d+)*\s*:?\s*/i

/** The mark of a flag: its kind, the words of the line it stands in, and what it rests on. */
export const markOf = (kind: FindingKind, words: string, other: StoredPlace | null): string => sha256([kind, folded(words.replace(OWN_ID, '')), other && keyOf(other, false)])

/** The mark of the other place alone; null for a flag without one. */
export const placeMarkOf = (other: StoredPlace | null): string | null => other && sha256(keyOf(other, true))

/** What `flagsOf` needs of a thread. */
export interface FlaggedThread {
  id: string
  projectId: string
  documentId: string
  status: 'open' | 'resolved'
  other: StoredPlace | null
  flag: StoredFlag | null
  flagPlace: string | null
  kept: boolean
}

type AlsoOn = ThreadFlag['alsoOn'][number]

/** The flags of these threads (of one project) as the person may read them, with the other places where the same difference is open. */
export async function flagsOf(tx: OrgTx, userId: string, rows: readonly FlaggedThread[], places: ReadonlyMap<string, CommentPlace>): Promise<Map<string, ThreadFlag>> {
  const flagged = rows.filter((t) => t.flag !== null && (t.other === null || places.get(t.id)?.readable === true))
  if (flagged.length === 0) return new Map()
  const questions = await questionsOf(tx, flagged.map((t) => t.id))
  const also = await alsoOn(tx, userId, flagged)
  const people = await peopleOf(tx, flagged)
  return new Map(
    flagged.map((t) => {
      const q = questions.get(t.id)
      const question = q
        ? { madeAt: q.madeAt.toISOString(), text: q.question, answers: q.answers.map(({ title, pro, con, side, change, text }) => ({ title, pro, con, side, change, text })), recommended: q.recommended }
        : null
      return [t.id, { says: t.flag!.says ?? '', wrote: t.flag!.wrote, question, kept: t.kept, ...(t.flag!.who && people.has(t.flag!.who) ? { who: { id: t.flag!.who, name: people.get(t.flag!.who)! } } : {}), alsoOn: (t.flagPlace && also.get(t.flagPlace)?.filter((o) => o.threadId !== t.id)) || [] }]
    }),
  )
}

/** The names of those who might know, as long as they are in the organisation. */
async function peopleOf(tx: OrgTx, flagged: readonly FlaggedThread[]): Promise<Map<string, string>> {
  const ids = [...new Set(flagged.flatMap((t) => t.flag?.who ?? []))]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.flags.who')<{ id: string; name: string }>`
    select u.id, left(u.display_name, 200) as name from users u join memberships m on m.user_id = u.id
    where m.org_id = ${tx.orgId} and u.id = any(${`{${ids.join(',')}}`}::uuid[]) and u.display_name is not null and u.deleted_at is null`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** The open flags of the project by what they rest on. For a person of the project: whoever only got one page is not told of the others. */
async function alsoOn(tx: OrgTx, userId: string, flagged: readonly FlaggedThread[]): Promise<Map<string, AlsoOn[]>> {
  const marks = [...new Set(flagged.flatMap((t) => (t.status === 'open' && t.flagPlace ? [t.flagPlace] : [])))]
  if (marks.length === 0) return new Map()
  const project = await findLiveDocumentProject(tx, flagged[0]!.projectId)
  if (!project || !(await effectiveRole(tx, { userId }, project))) return new Map()
  const rows = await tx.named('specs.flags.also_on')<AlsoOn & { mark: string }>`
    select mark, "threadId", "documentId", name, quote, "projectKey", "specSlug", kind, "docName" from (
      select t.flag_place as mark, t.id as "threadId", t.document_id as "documentId", left(coalesce(s.title, d.title), 400) as name, left(coalesce(t.anchor->'quote'->>'exact', ''), ${FLAG_LIMITS.alsoQuoteChars}) as quote, p.key as "projectKey", s.slug as "specSlug", d.kind, d.name as "docName",
        row_number() over (partition by t.flag_place order by t.created_at, t.id) as n
      from spec_comment_threads t join spec_documents d on d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null
      join spec_projects p on p.org_id = d.org_id and p.id = d.project_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where t.org_id = ${tx.orgId} and t.project_id = ${project.id} and t.status = 'open' and t.flag_place = any(${`{${marks.join(',')}}`}::text[]) and s.deleted_at is null
    ) f where n <= ${FLAG_LIMITS.alsoOn + 1} order by mark, n`
  const out = new Map<string, AlsoOn[]>()
  for (const { mark, ...page } of rows) out.set(mark, [...(out.get(mark) ?? []), page])
  // the flag itself may be past the limit
  for (const [mark, pages] of out) if (pages.length > FLAG_LIMITS.alsoOn) out.set(mark, pages.slice(0, FLAG_LIMITS.alsoOn))
  return out
}
