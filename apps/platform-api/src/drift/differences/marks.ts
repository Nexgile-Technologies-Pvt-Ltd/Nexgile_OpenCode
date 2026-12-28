/**
 * DFT-2: the mark of a difference on each passage of a document that it is about (docs/specs/drift-checks.md, "The mark on a document"):
 * a comment thread of the kind Differs, in the place of the comment that a run of Detect code drift wrote before.
 *
 * - **What has one**: a difference that counts (not one of a pull request that is not merged yet), on every passage whose words
 *   are in the document, while the document may have to change: nobody decided, or somebody decided that the text is wrong. Once somebody
 *   named the side that is right, those are the passages that say something else than it does.
 *   When a person says that the document is right, or that this is no difference, or when the sides agree again, the thread is
 *   resolved with a sentence that says so. A difference that is opened again opens its threads again. A thread that a person
 *   resolved by hand stays resolved until then.
 * - **What it says**: which other side says something else, and what the code says, in words made here, never by an agent; the
 *   question; the link. It is written again when the other side says something else since, or stands in other lines, unless a person
 *   changed it. Its other place is the code or the other document, which whoever reads it sees by their own rights. Where the
 *   organisation lets people see code by their own access at the Git host (BRN-4), nothing of the code is in it.
 * - **When**: the job `drift.differences.marks`, queued with every change of a difference's state (states.ts) and of what its places say. It
 *   reads the difference as it is then, and one passage has one thread (`drift_difference_places.thread_id`), however often it runs.
 *   While the kill switch is off no mark is written or opened again; those that have nothing to say any more are resolved.
 * - **Who**: the person whose run or chat found it, else who looks after it, else an Admin of the project: the first of them who
 *   may open the document. Nobody is notified of a mark; the people whom a difference waits for are told of that (tell.ts).
 *
 * Log: `drift.differences.marked` with counts, `drift.differences.mark_left_out` with a code; never a question, a quote or a path.
 */
import { isDeepStrictEqual } from 'node:util'
import type { OrgTx } from '@nexgile/db'
import { COMMENT_LIMITS, type CommentAnchor, type DifferenceState } from '@nexgile/platform-client'
import { sidesAgree } from '@nexgile/spec-model/differences'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { firstFoundForm, quoteForms } from '../../mcp/tools/quote-forms.ts'
import { orgGitSettings } from '../../modules/git/git-settings.ts'
import { documentAccess, readOnlyRow } from '../../specs/authz.ts'
import type { StoredPlace } from '../../specs/comment-kinds.ts'
import { anchorOf, checkBody, insertThread, renewFirstComment, reopenAnsweredThread, resolveAnsweredThread, type CommentActor, type CommentsEnv } from '../../specs/comments.ts'
import { adminsOf } from '../../specs/urgent-fixes/pull-request.ts'
import { codeSpan } from '../summary.ts'
import { differenceUrl } from './address.ts'
import type { DifferencesEnv } from './env.ts'
import { DIFFERENCES_MARKS_JOB, MARKS_ATTEMPTS } from './queue.ts'
import { readersOfLess } from './repositories.ts'
import { placesOf, type DifferenceRow, type PlaceRow } from './store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Of the code or the text that has no value of a few words. */
const SHOWN_CHARS = 120

export interface MarksEnv {
  differences: Pick<DifferencesEnv, 'db' | 'enabled' | 'logger'>
  comments: CommentsEnv
  publicUrl: string
}

interface Marked extends PlaceRow {
  threadId: string | null
  isOpen: boolean | null
  createdBy: string | null
  /** What the mark says, and its other place. */
  body: string | null
  other: StoredPlace | null
}

interface ToMark extends Pick<DifferenceRow, 'id' | 'projectId' | 'number' | 'question' | 'state' | 'beforeMerge' | 'endedWhy' | 'decidedBy' | 'rightPosition' | 'responsibleId'> {
  url: string
  /** The number of the one that this turned out to be. */
  sameAs: number | null
  /** Whom the agent worked for when it found it. */
  finder: string | null
  places: Marked[]
  /** The full names of the repositories; null: nothing of the code may stand in a comment. */
  repositories: ReadonlyMap<string, string> | null
}

// ---- its words ----

/** Words of the agent or of a document in a comment, with every sign of Markdown as it is. */
const plain = (text: string) => text.replace(/[\\`*_[\]<>&]/g, String.raw`\$&`)
/** Code in a comment, which has no tables: their escaped strokes are as they were. */
const inCode = (text: string) => codeSpan(text, SHOWN_CHARS).replaceAll(String.raw`\|`, '|')
const list = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)
const short = (p: Pick<PlaceRow, 'value' | 'says'>) => p.value ?? p.says?.split('\n').find((line) => line.trim() !== '') ?? null

/** What the mark on `place` says of the `others` of its difference. `hasCode`: whether what the code says may stand there. */
export function markText(difference: { number: number; question: string; url: string }, place: Pick<PlaceRow, 'kind'>, others: readonly Pick<PlaceRow, 'kind' | 'value' | 'says' | 'commit' | 'path'>[], hasCode: boolean): string {
  const code = others.filter((o) => o.kind === 'code')
  const texts = (['requirement', 'design'] as const).filter((kind) => others.some((o) => o.kind === kind))
  const names = [...(code.length > 0 ? ['the code'] : []), ...texts.map((kind) => (kind === 'design' ? (place.kind === 'design' ? 'another design' : 'the design') : place.kind === 'requirement' ? 'another requirement' : 'the requirement'))]
  const values = hasCode ? [...new Set(code.flatMap((o) => short(o) ?? []))] : []
  const said = values.length === 0 ? '' : names.length > 1 ? ` (the code: ${list(values.map(inCode))})` : `: ${list(values.map(inCode))}`
  const first = list(names)
  const paths = [...new Set(code.filter((o) => o.commit === code[0]!.commit).flatMap((o) => o.path ?? []))]
  return [
    `${first.charAt(0).toUpperCase()}${first.slice(1)} ${names.length > 1 ? 'say' : 'says'} something else${said}.`,
    `[Difference ${difference.number}](${difference.url}): ${plain(difference.question)}`,
    // the skill Fix design from drift reads the code where this line says
    ...(hasCode && paths.length > 0 ? [`Source: commit ${code[0]!.commit!.slice(0, 7)}, ${paths.join(', ')}`] : []),
  ].join('\n\n')
}

const mayHaveToChange = (state: DifferenceState) => state === 'open' || state === 'asked' || state === 'text_wrong'

type Decided = Pick<ToMark, 'state' | 'rightPosition'> & { places: readonly Side[] }
type Side = Pick<PlaceRow, 'position' | 'kind' | 'says' | 'value'>

/** The place that a person said is right, while it is there. */
const rightOf = (d: Decided): Side | undefined => (d.state === 'code_wrong' || d.state === 'text_wrong' ? d.places.find((p) => p.position === d.rightPosition) : undefined)

/** Whether the words of `place` may have to change: when a person named the side that is right, those that say something else. */
function hasToChange(d: Decided, place: Side): boolean {
  const right = rightOf(d)
  if (!right) return mayHaveToChange(d.state)
  const agrees = right.position === place.position || sidesAgree([right, place])
  // the documents are right against the code, as far as nobody can tell otherwise
  return d.state === 'code_wrong' ? agrees === false : agrees !== true
}

/** Why the passage has nothing to change any more. */
export function settledNote(d: Decided & Pick<ToMark, 'endedWhy' | 'sameAs'>, place: Side): string {
  if ((d.state === 'code_wrong' || d.state === 'text_wrong') && !hasToChange(d, place)) return `This document is right, and ${d.state === 'code_wrong' ? 'the code' : 'another one'} has to change.`
  if (d.state === 'not_a_difference') return 'This is no difference: both are fine as they are.'
  if (d.endedWhy === 'same') return d.sameAs === null ? 'This is the same as another difference.' : `This is the same as difference ${d.sameAs}.`
  return d.state === 'gone' ? 'Both sides say the same now.' : 'This passage is no longer there.'
}

// ---- the threads ----

async function readToMark(tx: OrgTx, publicUrl: string, id: string): Promise<ToMark | null> {
  const [d] = await tx.named('drift.differences.to_mark')<Omit<ToMark, 'url' | 'places' | 'repositories'> & { slug: string; key: string }>`
    select d.id, d.project_id as "projectId", d.number, d.question, d.state, d.before_merge as "beforeMerge", d.ended_why as "endedWhy", d.decided_by as "decidedBy", d.right_position as "rightPosition", d.responsible_user_id as "responsibleId",
      (select s.number from drift_differences s where s.org_id = d.org_id and s.id = d.same_as) as "sameAs",
      (select f.user_id from drift_difference_findings f where f.org_id = d.org_id and f.difference_id = d.id and f.user_id is not null order by f.found_at, f.id limit 1) as finder, o.slug, p.key
    from drift_differences d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null join organizations o on o.id = d.org_id
    where d.org_id = ${tx.orgId} and d.id = ${id} and not ${readOnlyRow(tx)}`
  if (!d) return null
  const threads = await tx.named('drift.differences.marks_of')<{ position: number; threadId: string; isOpen: boolean; createdBy: string | null; body: string | null; other: StoredPlace | null }>`
    select x.position, t.id as "threadId", t.status = 'open' as "isOpen", t.created_by as "createdBy", t.other, (select c.body from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id order by c.seq limit 1) as body from drift_difference_places x join spec_comment_threads t on t.org_id = x.org_id and t.id = x.thread_id
    where x.org_id = ${tx.orgId} and x.difference_id = ${id}`
  const places = ((await placesOf(tx, [id])).get(id) ?? []).map((p): Marked => ({ ...p, threadId: null, isOpen: null, createdBy: null, body: null, other: null, ...threads.find((t) => t.position === p.position) }))
  // guests do not read it (`membersOnly`); people with a role on a part of the project do, and see no code
  const isHidden = (await orgGitSettings(tx)).agentReadsPersonAccess || (await readersOfLess(tx, d.projectId)).parts
  const names = isHidden
    ? []
    : await tx.named('drift.differences.marks_repositories')<{ id: string; name: string }>`
        select distinct r.id, r.full_name as name from drift_difference_places x join repositories r on r.org_id = x.org_id and r.id = x.repository_id where x.org_id = ${tx.orgId} and x.difference_id = ${id}`
  const { slug, key, ...rest } = d
  return { ...rest, url: differenceUrl(publicUrl, slug, key, d.number), places, repositories: isHidden ? null : new Map(names.map((r) => [r.id, r.name])) }
}

/** Whether the document of `place` may have to change, so that it has a mark. */
const wantsMark = (d: ToMark, place: PlaceRow) => hasToChange(d, place) && !d.beforeMerge && place.documentId !== null && place.goneAt === null && place.says !== null

/**
 * The places that say something else than `place`. When none is known to, those of which it cannot be told; when none of these is there any
 * more, those that are gone; and all of them when all say the same, which a check found to differ in another way.
 */
function othersOf(d: ToMark, place: PlaceRow): PlaceRow[] {
  const all = d.places.filter((p) => p.position !== place.position).map((p) => ({ p, agrees: sidesAgree([place, p]), isThere: p.goneAt === null }))
  const choices = [all.filter((o) => o.isThere && o.agrees === false), all.filter((o) => o.isThere && o.agrees === null), all.filter((o) => !o.isThere && o.agrees !== true), all.filter((o) => o.isThere)]
  return (choices.find((o) => o.length > 0) ?? all).map((o) => o.p)
}

function otherPlace(others: readonly PlaceRow[], repositories: ToMark['repositories']): StoredPlace | null {
  const code = others.find((o) => o.kind === 'code')
  if (code) return repositories && { type: 'code', repository: (code.repositoryId && repositories.get(code.repositoryId)) ?? null, path: code.path!, line: code.lineFrom!, endLine: code.lineTo! }
  const text = others.find((o) => o.documentId !== null)
  return text ? { type: 'document', documentId: text.documentId!, anchor: text.anchor, quote: text.says && Array.from(text.says).slice(0, COMMENT_LIMITS.otherQuoteChars).join(''), range: null, offer: null } : null
}

/** The first of the people who look after the difference that may open the document. */
async function authorFor(tx: OrgTx, d: ToMark, documentId: string, by: string | null): Promise<string | null> {
  const asked = new Set<string>()
  for (const people of [async () => [by, d.finder, d.responsibleId], async () => adminsOf(tx, d.projectId)]) {
    for (const userId of await people()) {
      if (userId === null || asked.has(userId)) continue
      asked.add(userId)
      if ((await documentAccess(tx, { userId }, documentId)) !== 'none') return userId
    }
  }
  return null
}

const isNotFound = (err: unknown) => err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous')

/** Where the thread is: the sentence that the difference quotes, else the whole criterion or the heading, else the document. */
async function anchorFor(env: CommentsEnv, orgId: string, place: PlaceRow): Promise<CommentAnchor> {
  for (const exact of [place.says!, place.anchorText]) {
    if (!exact?.trim()) continue
    try {
      return await firstFoundForm(quoteForms({ exact }), async ({ quote }) => (await anchorOf(env, orgId, place.documentId!, { type: 'quote', quote: { exact: quote.exact } })).anchor)
    } catch (err) {
      if (!isNotFound(err)) throw err
    }
  }
  return { type: 'document' }
}

/** What an open mark has to say now, when that is something else than it says. Another commit alone is nothing new, and neither is code that nobody can find: the words from before stand. */
function newWords(d: ToMark, place: Marked): { body: string; other: StoredPlace | null } | null {
  const others = othersOf(d, place)
  if (!others.some((o) => o.goneAt === null)) return null
  const [body, other] = [markText(d, place, others, d.repositories !== null), otherPlace(others, d.repositories)]
  const withoutCommit = (text: string) => text.replace(/^Source: commit [0-9a-f]{7}, /m, '')
  return withoutCommit(body) === withoutCommit(place.body ?? '') && isDeepStrictEqual(other, place.other) ? null : { body, other }
}

async function writeMark(env: MarksEnv, orgId: string, d: ToMark, place: Marked, by: string | null): Promise<boolean> {
  const { db } = env.differences
  const documentId = place.documentId!
  const others = othersOf(d, place)
  const body = markText(d, place, others, d.repositories !== null)
  checkBody(env.comments, body, { document_id: documentId })
  const userId = await db.withOrg(orgId, (tx) => authorFor(tx, d, documentId, by), { name: 'drift.differences.mark_author' })
  // nobody of the project may open it: its document is gone too
  if (!userId) return false
  const anchor = await anchorFor(env.comments, orgId, place)
  return db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('drift.differences.mark_lock')`select pg_advisory_xact_lock(hashtextextended(${`drift_marks:${d.id}`}, 0))`
      // somebody may have decided it, or another job marked it, while the document was read
      const now = await readToMark(tx, env.publicUrl, d.id)
      const still = now?.places.find((p) => p.position === place.position)
      if (!now || !still || still.threadId !== null || !wantsMark(now, still)) return false
      const actor: CommentActor = { userId, source: 'automation' }
      const thread = await insertThread(env.comments, tx, actor, documentId, { anchor, body, mentions: [], kind: 'differs', other: otherPlace(others, d.repositories) })
      await tx.named('drift.differences.mark')`update drift_difference_places set thread_id = ${thread.id} where org_id = ${tx.orgId} and difference_id = ${d.id} and position = ${place.position}`
      return true
    },
    { userId, name: DIFFERENCES_MARKS_JOB },
  )
}

export interface MarksKept {
  written: number
  renewed: number
  resolved: number
  reopened: number
}

/** Brings the marks of a difference to how it stands now. Any number of times. `isReopened`: it was opened again, and its threads with it; `by`: whose change it is. */
export async function keepMarks(env: MarksEnv, orgId: string, differenceId: string, opts: { isReopened?: boolean; by?: string | null } = {}): Promise<MarksKept> {
  const out: MarksKept = { written: 0, renewed: 0, resolved: 0, reopened: 0 }
  const { db, logger } = env.differences
  const isOn = env.differences.enabled(orgId)
  const d = await db.withOrg(orgId, (tx) => readToMark(tx, env.publicUrl, differenceId), { name: 'drift.differences.to_mark' })
  if (!d) return out
  // who answers the comment: the person who decided, else in the name of who wrote it; nobody is notified
  const answers = (p: Marked): CommentActor | null => (d.decidedBy && !hasToChange(d, p) && d.state !== 'gone' ? { userId: d.decidedBy, source: 'person' } : p.createdBy ? { userId: p.createdBy, source: 'automation' } : d.responsibleId ? { userId: d.responsibleId, source: 'automation' } : null)
  const quiet = { events: env.comments.events, now: env.comments.now }
  for (const p of d.places) {
    if (p.documentId === null) continue
    const wants = wantsMark(d, p)
    try {
      if (p.threadId === null) {
        if (wants && isOn && (await writeMark(env, orgId, d, p, opts.by ?? null))) out.written++
        continue
      }
      const actor = answers(p)
      const thread = { threadId: p.threadId, documentId: p.documentId }
      if (!actor) continue
      const opts2 = { userId: actor.userId, name: DIFFERENCES_MARKS_JOB }
      const isOpenAgain = !p.isOpen && wants && isOn && Boolean(opts.isReopened) && (await db.withOrg(orgId, (tx) => reopenAnsweredThread(quiet, tx, actor, { ...thread, note: 'The sides say different things again.' }), opts2))
      if (isOpenAgain) out.reopened++
      if (p.isOpen && !wants && (await db.withOrg(orgId, (tx) => resolveAnsweredThread(quiet, tx, actor, { ...thread, note: settledNote(d, p) }), opts2))) out.resolved++
      const words = wants && isOn && (p.isOpen || isOpenAgain) ? newWords(d, p) : null
      if (words) {
        checkBody(env.comments, words.body, { document_id: p.documentId })
        if (await db.withOrg(orgId, (tx) => renewFirstComment(quiet, tx, actor, { ...thread, ...words }), opts2)) out.renewed++
      }
    } catch (err) {
      // a full document, words that a comment may not hold, a document that went meanwhile: the others are written all the same
      if (!(err instanceof ApiError) || !['limit_reached', 'secret_in_comment', 'validation_failed', 'not_found', 'personal_data_refused'].includes(err.code)) throw err
      logger.warn('A document has no mark of a difference', { event: 'drift.differences.mark_left_out', org_id: orgId, difference_id: d.id, document_id: p.documentId, error_code: err.code })
    }
  }
  if (out.written + out.renewed + out.resolved + out.reopened > 0) logger.info('The marks of a difference were brought up to date', { event: 'drift.differences.marked', org_id: orgId, project_id: d.projectId, difference_id: d.id, ...out })
  return out
}

export function registerDifferenceMarks(registry: JobRegistry, envOf: () => MarksEnv): void {
  if (registry.has(DIFFERENCES_MARKS_JOB)) return
  registry.register(DIFFERENCES_MARKS_JOB, {
    samplePayload: { differenceId: '00000000-0000-4000-8000-000000000003', by: '00000000-0000-4000-8000-000000000004', isReopened: true },
    maxAttempts: MARKS_ATTEMPTS,
    async handler({ differenceId, by, isReopened }, ctx) {
      if (!ctx.orgId || typeof differenceId !== 'string' || !UUID.test(differenceId)) return
      await keepMarks(envOf(), ctx.orgId, differenceId, { isReopened: isReopened === true, by: typeof by === 'string' && UUID.test(by) ? by : null })
    },
  })
}
