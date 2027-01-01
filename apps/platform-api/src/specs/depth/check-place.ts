/**
 * DPH-5: what a check leaves to people, in the document itself (docs/specs/checks.md#is-it-complete).
 *
 * - **An open question** is a flag at the requirement (SOU-2), with the reason, who might know, and up to three answers. An answer writes its
 *   criterion as a suggestion. Nobody is told of it: whom to ask is for a person to decide.
 * - **What only a person can settle** (a statement that contradicts its source, a rule that stands twice) is a flag at its line with the words of
 *   the other side, and the change that would settle it where there is one.
 * - **The cases** of each requirement whose words are still the ones that were looked at are kept in its list of cases (DPH-3).
 *
 * Only a requirement that is written gets any of it: one that waits as a suggestion, or on a card, is not there yet. It is placed once it is.
 */
import type { OrgTx } from '@nexgile/db'
import { ANSWER_LIMITS, COMMENT_LIMITS, FLAG_LIMITS, type CommentOffer, type FindingKind, type ReviewWalkAnswer } from '@nexgile/platform-client'
import type { SpecAnchor } from '@nexgile/spec-editor'
import { wordsOf } from '@nexgile/spec-model'
import { casedRequirementsOf, type CasedCriterion } from '@nexgile/spec-model/cased-requirements'
import { furtherCriteria } from '@nexgile/spec-model/depth-edit'
import { wordsIn } from '@nexgile/spec-model/depth-shown'
import type { AskedQuestion, FindingCourse, RequirementCourse } from '@nexgile/spec-model/depth-course'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { ApiError } from '../../http/errors.ts'
import { insertThread, rangeAnchor } from '../comments.ts'
import type { StoredPlace } from '../comment-kinds.ts'
import { casesFor } from '../requirement-cases/list.ts'
import { requirementSha } from '../requirement-cases/rows.ts'
import { recordFoundCases, type FoundCase } from '../requirement-cases/states.ts'
import { sha256Hex } from '../question-sets/same.ts'
import { textWithAccepted } from '../requirement-sources.ts'
import type { DepthCheckEnv } from './check-env.ts'
import { criterionIn, requirementIn } from './check-lines.ts'
import { agentOf, askedOn, documentRow, waitingOf } from './check-pages.ts'
import { questionsOf, readCheck, sourceOfQuestion, setPlaced, toPlace, writeCourses, type CheckedRequirementRow, type CheckedSource, type DepthCheckRow } from './check-store.ts'

type Requirement = ReturnType<typeof casedRequirementsOf>[number]

/** A requirement as it is written now, with a place in the live document for each of its lines. */
interface Written {
  requirement: Requirement
  sha: string
  /** The same of its words with what agents suggested and nobody decided yet. */
  waitingSha: string | undefined
  /** By the anchor of the criterion; `''`: the last line of the requirement, where a further criterion goes; `WHOLE`: its heading. */
  at: Map<string, SpecAnchor>
}

/** What is said of a requirement and of none of its lines, such as two sources that differ, stands at its heading. */
const WHOLE = ' whole'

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

async function writtenIn(env: DepthCheckEnv, orgId: string, documentId: string): Promise<{ markdown: string; kind: string; isWaiting: boolean; of: Map<string, Written> } | null> {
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
      add(WHOLE, section.heading)
      const sha = requirementSha(requirement)
      of.set(requirement.title, { requirement, sha, waitingSha: waitingShas ? waitingShas.get(requirement.title) : sha, at })
    }
    return { markdown, kind, isWaiting: waiting.length > 0, of }
  })
}

interface Placing {
  check: DepthCheckRow
  userId: string
  documentId: string
  markdown: string
  kind: string
  /** Something that an agent suggested on this page waits for a person. */
  isWaiting: boolean
  of: Map<string, Written>
}

async function place(env: DepthCheckEnv, tx: OrgTx, p: Placing, some: readonly CheckedRequirementRow[]): Promise<void> {
  // the page before its requirements, as for whoever takes the page back
  await tx.named('specs.depth_check.place_page')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${p.documentId} for no key update`
  // two at the same moment: the second one finds what the first one did
  await tx.named('specs.depth_check.place_lock')`select pg_advisory_xact_lock(hashtextextended(${`depth_check:${p.documentId}`}, 0))`
  const rows = (await toPlace(tx, p.documentId)).filter((r) => some.some((s) => s.id === r.id))
  const { language } = await casesFor(tx, p.check.projectId)
  const at = new Date(env.now())
  const open = rows.filter((r) => r.placedAt === null)
  if (open.length > 0) {
    const placed = await placeThreads(env, tx, p, open, language)
    await writeCourses(tx, placed.map((r) => ({ id: r.id, course: r.course })))
    await setPlaced(tx, placed.map((r) => r.id), 'placed', at)
    for (const r of placed) rows.splice(rows.findIndex((o) => o.id === r.id), 1, r)
  }
  // only what was said of these very words: those that stand there, or with what still waits
  const now = rows.flatMap((r) => (r.recordedAt === null && p.of.has(r.title) ? [{ ...r, written: p.of.get(r.title)! }] : []))
  const same = now.filter((r) => r.textSha === r.written.sha || r.textSha === r.written.waitingSha)
  if (same.length === 0) return
  const { userId, source, ...actor } = agentOf(p)
  const criteria = [...p.of.values()].flatMap((w) => w.requirement.criteria)
  const asked = same.some((r) => Object.values(r.course.cases).some(isAskedOnPage)) ? await askedOn(tx, p.documentId) : []
  await recordFoundCases(tx, env.specs, { userId: userId!, source, ...actor }, p.documentId, same.flatMap((r) => foundIn(r, r.written, criteria, asked)), new Map(same.map((r) => [r.written.requirement.anchor, r.written.sha])))
  // while something waits, the rest is said once it was decided about: also what a requirement answers that does not stand here yet
  const isSaid = (r: (typeof same)[number]) => !p.isWaiting || Object.values(r.course.cases).every((c) => c.is !== 'answered' || !c.at || answerIn(r.written.requirement.criteria, criteria, c.at))
  await setPlaced(tx, same.flatMap((r) => (r.textSha === r.written.sha && isSaid(r) ? [r.id] : [])), 'recorded', at)
}

/** The comments of these requirements; each comes back with its threads. When the document takes no more of them, those that got theirs. */
async function placeThreads(env: DepthCheckEnv, tx: OrgTx, p: Placing, rows: readonly CheckedRequirementRow[], language: SpecLanguage): Promise<CheckedRequirementRow[]> {
  const out = rows.map((r) => ({ ...r, course: structuredClone(r.course) as RequirementCourse }))
  const actor = agentOf(p)
  const thread = async (anchor: SpecAnchor, body: string, said: { kind: FindingKind; says: string; from: string; line: string; who?: string | null; answers?: ReviewWalkAnswer[]; offer?: CommentOffer | null; other?: StoredPlace | null }): Promise<string> => {
    const { kind, says, from, line, who, answers = [], offer, other } = said
    const made = await insertThread(env.comments, tx, { ...actor, userId: p.userId }, p.documentId, {
      anchor: rangeAnchor(anchor),
      body: cutChars(body, COMMENT_LIMITS.bodyChars),
      mentions: [],
      kind,
      offer: offer ?? null,
      other: other ?? null,
      flag: { said: { says: cutChars(says, FLAG_LIMITS.saysChars), wrote: '', ...(who ? { who } : {}) }, raisedFrom: from, line, ask: answers.length > 0 ? { question: cutChars(body, ANSWER_LIMITS.questionChars), answers, recommended: null } : null },
    })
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
      const source = sourceOfQuestion(asked, out)
      // the key is of one answer of the writer: another answer for the same requirement can use it again
      const threadId = there ?? (await thread(anchor!, question.question, {
        kind: 'missing', says: saysOfQuestion(question, source, p.check.sources), from: `depth:${out[row]!.id}:${question.key}:${sha256Hex(question.question).slice(0, 12)}`, line: requirement.title, who: question.who, answers: answersOf(question, p, requirement.anchor, language), other: placeOf([source], p.check.sources),
      }))
      for (const q of about) q.threadId = threadId
    }
    const isNew = (f: FindingCourse) => f.is === 'told' && !f.threadId
    const before = out.some((r) => r.course.findings.some(isNew)) ? await toldBefore(tx, p.documentId) : []
    for (const r of out) {
      const { at: places } = p.of.get(r.title)!
      for (const [n, f] of r.course.findings.entries()) {
        if (!isNew(f)) continue
        const anchor = places.get(f.offer?.where ?? f.where) ?? places.get(f.where) ?? places.get(WHOLE) ?? places.get('')
        if (!anchor) continue
        const said = { kind: FINDING_FLAGS[f.kind], says: saysOfFinding(f, r, p.check.sources), line: anchor.quote.exact, other: placeOf([f.other, f], p.check.sources) }
        f.threadId = before.find((t) => isSameFinding(t, said))?.id ?? (await thread(anchor, f.why, { ...said, from: `depth:${r.id}:told:${n}`, offer: places.has(f.offer?.where ?? '') ? offerOf(f) : null }))
      }
    }
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'limit_reached') throw err
    env.logger.info('A document takes no more comments of a check', { event: 'specs.depth_check.comments_full', org_id: tx.orgId, document_id: p.documentId })
  }
  return out
}

/** The comment of a check that asks this already, also one that somebody resolved: nobody is asked twice. */
async function sameQuestion(tx: OrgTx, documentId: string, question: string): Promise<string | null> {
  const [row] = await tx.named('specs.depth_check.asked_already')<{ id: string }>`
    select t.id from spec_comment_threads t join spec_comments c on c.org_id = t.org_id and c.thread_id = t.id
    where t.org_id = ${tx.orgId} and t.document_id = ${documentId} and t.raised_from like 'depth:%' and c.body = ${cutChars(question, COMMENT_LIMITS.bodyChars)} limit 1`
  return row?.id ?? null
}

interface ToldFinding {
  kind: FindingKind | null
  /** The words that it stands at. */
  line: string
  says: string
  other: StoredPlace | null
}

/** What earlier checks of this document told, also what somebody resolved. */
const toldBefore = (tx: OrgTx, documentId: string): Promise<Array<ToldFinding & { id: string }>> => tx.named('specs.depth_check.told_already')<ToldFinding & { id: string }>`
  select id, kind, coalesce(anchor->'quote'->>'exact', '') as line, coalesce(flag->>'says', '') as says, other from spec_comment_threads
  where org_id = ${tx.orgId} and document_id = ${documentId} and raised_from like 'depth:%:told:%' order by created_at desc, id limit ${TOLD_MAX}`
const TOLD_MAX = 500

/**
 * The next check quotes a sentence more, or one less, of the same place: that is the same finding while the line it stands at has the same words, and nobody is told it
 * twice. Without words on the other side nobody can tell.
 */
function isSameFinding(a: ToldFinding, b: ToldFinding): boolean {
  const [mine, theirs] = [saidWords(a.says), saidWords(b.says)]
  if (!mine || !theirs || a.kind !== b.kind || mine.name !== theirs.name || fileOf(a.other) !== fileOf(b.other) || spaced(a.line) !== spaced(b.line)) return false
  const [short, long] = [mine.words, theirs.words].sort((x, y) => x.length - y.length) as [string, string]
  return short.trim() !== '' && long.includes(short)
}
const fileOf = (place: StoredPlace | null) => (place?.type === 'file' ? place.fileId : null)
/** The words with a space around each, so that a piece of them begins and ends with a word. */
const spaced = (text: string) => ` ${wordsOf(text).join(' ')} `

const cutChars = (text: string, max: number) => Array.from(text).slice(0, max).join('')

const CHAT_SAYS = 'It was asked for otherwise in the chat in which this page was written.'
/** The words of a source, as a flag says them. */
const quoted = (words: string, name: string) => `${name}: "${words.replace(/\s+/g, ' ').trim()}"`
/** `quoted`, read back; null for what is no quote. */
function saidWords(says: string): { name: string; words: string } | null {
  const at = says.indexOf(': "')
  return at < 1 ? null : { name: says.slice(0, at), words: spaced(says.slice(at + 3)) }
}

/** Why nobody but a person can answer it: what is known, or what each of the two agents says. */
function saysOfQuestion(q: AskedQuestion, at: { where: string; words: string } | null, sources: readonly CheckedSource[]): string {
  const source = at && sourceOf(at.where, sources)
  if (!q.reasons) return q.why
  const reader = [q.reasons.reader, source && (isChat(source) ? CHAT_SAYS : quoted(at!.words, source.name))].filter(Boolean).join(' ')
  return [`Two agents do not agree. One says: ${q.reasons.writer}`, reader && `The other one says: ${reader}`].filter(Boolean).join(' ')
}

/** The answers of a question, each with the criterion that it writes. */
function answersOf(q: AskedQuestion, p: Placing, requirement: string, language: SpecLanguage): ReviewWalkAnswer[] {
  return q.answers.flatMap((a): ReviewWalkAnswer[] => {
    const further = furtherCriteria(p.markdown, p.kind, requirement, [a.text], language)
    if (!further) return []
    return [{ title: cutChars(a.title, ANSWER_LIMITS.titleChars), pro: '', con: '', side: 'here', change: 'insert', text: `\n${further.lines.join('\n')}`, settles: [] }]
  })
}

/** The kind of flag that a finding of the check is. */
export const FINDING_FLAGS: Readonly<Record<FindingCourse['kind'], FindingKind>> = { contradicts: 'contradicts', sources_differ: 'contradicts', left_out: 'missing', open: 'missing', twice: 'twice', unclear: 'unclear', not_asked: 'unclear' }

const SOURCE = 'source:'
/** The chat is the person's own: the document does not repeat it. */
const isChat = (source: CheckedSource | undefined) => source !== undefined && source.fileId === null && source.kind === 'message'
const sourceOf = (where: string, sources: readonly CheckedSource[]) => (where.startsWith(SOURCE) ? sources.find((s) => s.name === where.slice(SOURCE.length)) : undefined)

/** What stands on the other side of a finding: the words of its source, or of the other place on this page. */
function saysOfFinding(f: FindingCourse, r: CheckedRequirementRow, sources: readonly CheckedSource[]): string {
  const said = ({ where, words }: { where: string; words: string }) => {
    const source = sourceOf(where, sources)
    return isChat(source) ? CHAT_SAYS : words && quoted(words, source ? source.name : where === r.anchor ? r.title : where)
  }
  // the words of the line itself stand above it
  return f.other ? said(f.other) : sourceOf(f.where, sources) ? said(f) : ''
}

const offerOf = (f: FindingCourse): CommentOffer | null =>
  f.offer === null ? null : f.offer.text === null ? { change: 'delete', text: '', label: 'Take it out' } : { change: 'replace', text: cutChars(f.offer.text, COMMENT_LIMITS.offerChars), label: 'Take the new words' }

/** The file that says it, so that its words can be opened. */
function placeOf(said: ReadonlyArray<{ where: string; words: string } | null | undefined>, sources: readonly CheckedSource[]): StoredPlace | null {
  for (const at of said) {
    const source = at && sourceOf(at.where, sources)
    if (source?.fileId && at?.words) return { type: 'file', fileId: source.fileId, quote: at.words }
  }
  return null
}

const FOUND = { answered: 'answered', question: 'question', not_needed: 'not_needed', gap: 'missing' } as const

/** The criterion of the page with the words that answer a case: under the number that was read, else of the requirement itself, else of another one. */
function answerIn(own: readonly CasedCriterion[], page: readonly CasedCriterion[], at: { where: string; words: string }): CasedCriterion | undefined {
  const isIt = (c: CasedCriterion) => at.words !== '' && wordsIn(c.text, at.words) !== null
  return page.find((c) => c.anchor === at.where && (at.words === '' || isIt(c))) ?? own.find(isIt) ?? page.find(isIt)
}

/** Whether an open question that stood on the page before asks this case: no question of the check. */
const isAskedOnPage = (c: RequirementCourse['cases'][string]) => c.is === 'question' && !c.question && !!c.at?.words

/** The cases of a requirement as its list keeps them. What nobody looked at is not said, and what only a waiting criterion answers is missing. `criteria`: all of the page. `asked`: its open comments. */
function foundIn(r: CheckedRequirementRow, { requirement }: Written, criteria: readonly CasedCriterion[], asked: Awaited<ReturnType<typeof askedOn>>): FoundCase[] {
  return Object.entries(r.course.cases).flatMap(([caseId, c]): FoundCase[] => {
    if (!(c.is in FOUND)) return []
    const answer = c.is === 'answered' && c.at ? answerIn(requirement.criteria, criteria, c.at) : undefined
    if (c.is === 'answered' && !answer) return [{ anchor: requirement.anchor, caseId, state: 'missing' }]
    const state = FOUND[c.is as keyof typeof FOUND]
    const threadId = c.question?.threadId ?? (isAskedOnPage(c) ? asked.find((q) => wordsIn(q.body, c.at!.words) !== null)?.threadId : undefined)
    return [{ anchor: requirement.anchor, caseId, state, ...(answer ? { criteria: [answer.anchor] } : {}), ...(state === 'answered' || state === 'missing' ? {} : { reason: c.question?.question ?? c.at?.words ?? c.why }), ...(threadId ? { threadId } : {}) }]
  })
}
