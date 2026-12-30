/**
 * DPH-5: what a check leaves to people, in the document itself (docs/specs/checks.md#is-it-complete).
 *
 * - **An open question** is a comment at the requirement, with the reason, who might know, and up to three answers. An answer writes its criterion as
 *   a suggestion (RVW-5's questions). Nobody is told of it: whom to ask is for a person to decide.
 * - **What only a person can settle** (a statement that contradicts its source, a rule that stands twice) is a comment with the words of both, and
 *   the change that would settle it where there is one.
 * - **The cases** of each requirement whose words are still the ones that were looked at are kept in its list of cases (DPH-3).
 *
 * Only a requirement that is written gets any of it: one that waits as a suggestion, or on a card, is not there yet. It is placed once it is.
 */
import type { OrgTx } from '@nexgile/db'
import { COMMENT_LIMITS, REVIEW_WALK_LIMITS, type CommentAnchor, type CommentOffer, type FindingKind, type ReviewWalkAnswer } from '@nexgile/platform-client'
import type { SpecAnchor } from '@nexgile/spec-editor'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { furtherCriteria } from '@nexgile/spec-model/depth-edit'
import { wordsIn } from '@nexgile/spec-model/depth-shown'
import type { AskedQuestion, FindingCourse, RequirementCourse } from '@nexgile/spec-model/depth-course'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { ApiError } from '../../http/errors.ts'
import { insertThread } from '../comments.ts'
import type { StoredPlace } from '../comment-kinds.ts'
import { casesFor } from '../requirement-cases/list.ts'
import { requirementSha } from '../requirement-cases/rows.ts'
import { recordFoundCases, type FoundCase } from '../requirement-cases/states.ts'
import { textWithAccepted } from '../requirement-sources.ts'
import { writeQuestion } from '../review-walk/store.ts'
import type { DepthCheckEnv } from './check-env.ts'
import { criterionIn, requirementIn } from './check-lines.ts'
import { agentOf, documentRow, waitingOf } from './check-pages.ts'
import { questionsOf, readCheck, sourceOfQuestion, setPlaced, toPlace, writeCourses, type CheckedRequirementRow, type CheckedSource, type DepthCheckRow } from './check-store.ts'

type Requirement = ReturnType<typeof casedRequirementsOf>[number]

/** A requirement as it is written now, with a place in the live document for each of its lines. */
interface Written {
  requirement: Requirement
  sha: string
  /** The same of its words with what agents suggested and nobody decided yet. */
  waitingSha: string | undefined
  /** By the anchor of the criterion; `''`: the last line of the requirement, where a further criterion goes. */
  at: Map<string, SpecAnchor>
}

/** Puts everything there that can stand there now. Again changes nothing. */
export async function placeFindings(env: DepthCheckEnv, orgId: string, documentId: string): Promise<void> {
  const waiting = await env.db.withOrg(orgId, async (tx) => ((await documentRow(tx, documentId)) ? toPlace(tx, documentId) : []), { name: 'specs.depth_check.to_place' })
  if (waiting.length === 0) return
  const written = await writtenIn(env, orgId, documentId)
  if (!written || written.of.size === 0) return
  for (const [checkId, rows] of Map.groupBy(waiting, (r) => r.checkId)) {
    const check = await env.db.withOrg(orgId, (tx) => readCheck(tx, { id: checkId }), { name: 'specs.depth_check.placed_by' })
    const userId = check?.requestedBy
    if (!check || !userId || !env.isOn({ orgId, userId })) continue
    const there = rows.filter((r) => written.of.has(r.title))
    if (there.length > 0) await env.db.withOrg(orgId, (tx) => place(env, tx, { check, userId, documentId, ...written }, there), { userId, name: 'specs.depth_check.place' })
  }
}

async function writtenIn(env: DepthCheckEnv, orgId: string, documentId: string): Promise<{ markdown: string; kind: string; of: Map<string, Written> } | null> {
  const waiting = await env.db.withOrg(orgId, (tx) => waitingOf(tx, documentId), { name: 'specs.depth_check.waiting' })
  return env.readLive(orgId, documentId, ({ doc, adapter, kind }) => {
    const waitingShas = waiting.length === 0 ? null : new Map(casedRequirementsOf(textWithAccepted(doc, adapter, kind, waiting), kind).map((r) => [r.title, requirementSha(r)]))
    const markdown = adapter.toMarkdown(doc, kind)
    const live = adapter.read(doc, kind)
    const of = new Map<string, Written>()
    for (const requirement of casedRequirementsOf(markdown, kind)) {
      const section = requirementIn(live, requirement)
      if (!section || of.has(requirement.title)) continue
      const at = new Map<string, SpecAnchor>()
      const add = (key: string, line: { from: number; to: number } | null | undefined) => {
        if (line && line.to > line.from) at.set(key, adapter.anchorAt(doc, kind, line.from, line.to))
      }
      for (const c of requirement.criteria) add(c.anchor, criterionIn(section, c.text))
      const last = requirement.criteria.at(-1)
      add('', (last && criterionIn(section, last.text)) ?? section.lines.at(-1) ?? section.heading)
      const sha = requirementSha(requirement)
      of.set(requirement.title, { requirement, sha, waitingSha: waitingShas ? waitingShas.get(requirement.title) : sha, at })
    }
    return { markdown, kind, of }
  })
}

interface Placing {
  check: DepthCheckRow
  userId: string
  documentId: string
  markdown: string
  kind: string
  of: Map<string, Written>
}

async function place(env: DepthCheckEnv, tx: OrgTx, p: Placing, some: readonly CheckedRequirementRow[]): Promise<void> {
  // two at the same moment: the second one finds what the first one did
  await tx.named('specs.depth_check.place_lock')`select pg_advisory_xact_lock(hashtextextended(${`depth_check:${p.documentId}`}, 0))`
  const rows = (await toPlace(tx, p.documentId)).filter((r) => some.some((s) => s.id === r.id))
  const { language } = await casesFor(tx, p.check.projectId)
  const at = new Date(env.now())
  const open = rows.filter((r) => r.placedAt === null)
  if (open.length > 0) {
    const placed = await placeThreads(env, tx, p, open, language, at)
    await writeCourses(tx, placed.map((r) => ({ id: r.id, course: r.course })))
    await setPlaced(tx, placed.map((r) => r.id), 'placed', at)
    for (const r of placed) rows.splice(rows.findIndex((o) => o.id === r.id), 1, r)
  }
  // only what was said of these very words: those that stand there, or with what still waits
  const now = rows.flatMap((r) => (r.recordedAt === null && p.of.has(r.title) ? [{ ...r, written: p.of.get(r.title)! }] : []))
  const same = now.filter((r) => r.textSha === r.written.sha || r.textSha === r.written.waitingSha)
  if (same.length === 0) return
  const { userId, source, ...actor } = agentOf(p)
  await recordFoundCases(tx, env.specs, { userId: userId!, source, ...actor }, p.documentId, same.flatMap((r) => foundIn(r, r.written)), new Map(same.map((r) => [r.written.requirement.anchor, r.written.sha])))
  // while something waits, the rest is said once it was decided about
  await setPlaced(tx, same.flatMap((r) => (r.textSha === r.written.sha ? [r.id] : [])), 'recorded', at)
}

/** The comments of these requirements; each comes back with its threads. When the document takes no more of them, those that got theirs. */
async function placeThreads(env: DepthCheckEnv, tx: OrgTx, p: Placing, rows: readonly CheckedRequirementRow[], language: SpecLanguage, at: Date): Promise<CheckedRequirementRow[]> {
  const out = rows.map((r) => ({ ...r, course: structuredClone(r.course) as RequirementCourse }))
  const people = await namesOf(tx, out)
  const actor = agentOf(p)
  const thread = async (anchor: SpecAnchor, body: string, more: { kind: FindingKind; offer?: CommentOffer | null; other?: StoredPlace | null }): Promise<string> => {
    const made = await insertThread(env.comments, tx, { ...actor, userId: p.userId }, p.documentId, { anchor: { type: 'range', start: anchor.start, end: anchor.end, quote: anchor.quote } as CommentAnchor, body: cutChars(body, COMMENT_LIMITS.bodyChars), mentions: [], ...more })
    return made.id
  }
  try {
    for (const asked of questionsOf(out)) {
      const { question, row, cases, findings } = asked
      const about = [...cases.map((c) => out[c.row]!.course.cases[c.caseId]!.question!), ...findings.map((f) => out[f.row]!.course.findings[f.index]!.question!)]
      const there = about.find((q) => q.threadId)?.threadId ?? (await sameQuestion(tx, p.documentId, question.question))
      const { requirement, at: places } = p.of.get(out[row]!.title)!
      const anchor = places.get('')
      if (!there && !anchor) continue
      const threadId = there ?? (await thread(anchor!, bodyOf(question, people, sourceOfQuestion(asked, out), p.check.sources), { kind: 'missing' }))
      if (!there) {
        const answers = answersOf(question, p, requirement.anchor, language)
        await writeQuestion(tx, p.documentId, {
          threadId, question: cutChars(question.question, REVIEW_WALK_LIMITS.questionChars), why: cutChars(question.why, REVIEW_WALK_LIMITS.whyChars), answers, recommended: null, afterIds: [], anchor: anchor!, otherAnchor: null, jobId: p.check.agentJobId, model: null, madeAt: at,
        })
      }
      for (const q of about) q.threadId = threadId
    }
    for (const r of out) {
      const { at: places } = p.of.get(r.title)!
      for (const f of r.course.findings) {
        if (f.is !== 'told' || f.threadId) continue
        const anchor = places.get(f.offer?.where ?? f.where) ?? places.get(f.where) ?? places.get('')
        if (anchor) f.threadId = await thread(anchor, toldBody(f, r, p.check.sources), { kind: KINDS[f.kind], offer: places.has(f.offer?.where ?? '') ? offerOf(f) : null, other: otherOf(f, p.check.sources) })
      }
    }
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'limit_reached') throw err
    env.logger.info('A document takes no more comments of a check', { event: 'specs.depth_check.comments_full', org_id: tx.orgId, document_id: p.documentId })
  }
  return out
}

/** The comment that asks this already, also one that somebody resolved: nobody is asked twice. */
async function sameQuestion(tx: OrgTx, documentId: string, question: string): Promise<string | null> {
  const [row] = await tx.named('specs.depth_check.asked_already')<{ id: string }>`
    select t.id from spec_comment_threads t join spec_review_questions q on q.org_id = t.org_id and q.thread_id = t.id
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and q.question = ${cutChars(question, REVIEW_WALK_LIMITS.questionChars)} limit 1`
  return row?.id ?? null
}

async function namesOf(tx: OrgTx, rows: readonly CheckedRequirementRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(questionsOf(rows).flatMap((q) => q.question.who ?? []))]
  if (ids.length === 0) return new Map()
  const found = await tx.named('specs.depth_check.people')<{ id: string; name: string }>`
    select u.id, left(u.display_name, 200) as name from users u join memberships m on m.user_id = u.id where m.org_id = ${tx.orgId} and u.id = any(${`{${ids.join(',')}}`}::uuid[]) and u.display_name is not null and u.deleted_at is null`
  return new Map(found.map((f) => [f.id, f.name]))
}

const cutChars = (text: string, max: number) => Array.from(text).slice(0, max).join('')

const CHAT_SAYS = 'It was asked for otherwise in the chat in which this page was written.'
const quoted = (words: string, name: string) => `> ${words.replace(/\s+/g, ' ')}\n>\n> ${name}`

function bodyOf(q: AskedQuestion, people: ReadonlyMap<string, string>, at: { where: string; words: string } | null, sources: readonly CheckedSource[]): string {
  const who = q.who && people.get(q.who)
  const source = at && sourceOf(at.where, sources)
  const reader = q.reasons?.reader ? `The other one says: ${q.reasons.reader}` : source ? (isChat(source) ? CHAT_SAYS : `The other one points at this:\n\n${quoted(at!.words, source.name)}`) : ''
  const reasons = q.reasons ? [`Two agents do not agree. One wrote: ${q.reasons.writer}`, reader] : [q.why]
  return [`**Open question.** ${q.question}`, ...reasons, ...(who ? [`${who} might know.`] : [])].filter(Boolean).join('\n\n')
}

/** The answers of a question, each with the criterion that it writes. */
function answersOf(q: AskedQuestion, p: Placing, requirement: string, language: SpecLanguage): ReviewWalkAnswer[] {
  return q.answers.flatMap((a): ReviewWalkAnswer[] => {
    const further = furtherCriteria(p.markdown, p.kind, requirement, [a.text], language)
    if (!further) return []
    return [{ title: cutChars(a.title, REVIEW_WALK_LIMITS.titleChars), pro: '', con: '', side: 'here', change: 'insert', text: `\n${further.lines.join('\n')}`, settles: [] }]
  })
}

const KINDS: Readonly<Record<FindingCourse['kind'], FindingKind>> = { contradicts: 'contradicts', sources_differ: 'contradicts', left_out: 'missing', open: 'missing', twice: 'twice', unclear: 'unclear', not_asked: 'unclear' }

const SOURCE = 'source:'
/** The chat is the person's own: the document does not repeat it. */
const isChat = (source: CheckedSource | undefined) => source !== undefined && source.fileId === null && source.kind === 'message'
const sourceOf = (where: string, sources: readonly CheckedSource[]) => (where.startsWith(SOURCE) ? sources.find((s) => s.name === where.slice(SOURCE.length)) : undefined)

/** The words of a finding, and those that it does not fit with. */
function toldBody(f: FindingCourse, r: CheckedRequirementRow, sources: readonly CheckedSource[]): string {
  const said = (where: string, words: string) => {
    const source = sourceOf(where, sources)
    if (isChat(source)) return CHAT_SAYS
    return words ? quoted(words, source ? source.name : where === r.anchor ? r.title : where) : ''
  }
  return [f.why, said(f.where, f.words), f.other ? said(f.other.where, f.other.words) : ''].filter(Boolean).join('\n\n')
}

const offerOf = (f: FindingCourse): CommentOffer | null =>
  f.offer === null ? null : f.offer.text === null ? { change: 'delete', text: '', label: 'Take it out' } : { change: 'replace', text: cutChars(f.offer.text, COMMENT_LIMITS.offerChars), label: 'Take the new words' }

/** The file that says otherwise, so that its words can be opened. */
function otherOf(f: FindingCourse, sources: readonly CheckedSource[]): StoredPlace | null {
  for (const at of [f.other, f]) {
    const source = at && sourceOf(at.where, sources)
    if (source?.fileId && at?.words) return { type: 'file', fileId: source.fileId, quote: at.words }
  }
  return null
}

const FOUND = { answered: 'answered', question: 'question', not_needed: 'not_needed', gap: 'missing' } as const

/** The cases of a requirement as its list keeps them. What nobody looked at is not said, and what only a waiting criterion answers is missing. */
function foundIn(r: CheckedRequirementRow, { requirement, sha }: Written): FoundCase[] {
  const isThere = (at: { where: string; words: string } | null) => r.textSha === sha || !at || requirement.criteria.some((c) => c.anchor === at.where && wordsIn(c.text, at.words) !== null)
  return Object.entries(r.course.cases).flatMap(([caseId, c]): FoundCase[] => {
    if (!(c.is in FOUND)) return []
    if (c.is === 'answered' && !isThere(c.at)) return [{ anchor: requirement.anchor, caseId, state: 'missing' }]
    const state = FOUND[c.is as keyof typeof FOUND]
    return [{ anchor: requirement.anchor, caseId, state, ...(c.is === 'answered' && c.at ? { criteria: [c.at.where] } : {}), ...(state === 'answered' || state === 'missing' ? {} : { reason: c.question?.question ?? c.at?.words ?? c.why }), ...(c.question?.threadId ? { threadId: c.question.threadId } : {}) }]
  })
}
