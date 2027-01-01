/**
 * SOU-4: the agent job `meeting_cases`: what a decision of a meeting means for the product (docs/specs/knowledge.md#what-a-decision-needs).
 * An agent goes through the project's list of cases for up to five decisions at once, and says which criteria they need besides their own
 * statement, and what nobody said.
 *
 * - It starts by itself once a meeting is read, while `specs.full_depth` is on, and by a press for one that was read before or where it
 *   failed. Several jobs of one meeting work side by side.
 * - It changes nothing: what it finds are rows below their decision, which a person ticks, answers and takes over with it (take.ts).
 * - A criterion counts only when the words it rests on are in the meeting (`parseMeetingCases`). What nobody said is a question. One that
 *   holds what looks like a credential, or personal data that the organisation does not take, is left out.
 * - An answer that names some of the decisions only is asked for the rest by itself.
 * - Gone through again, a decision gets its open criteria and questions anew. What somebody answered, or took over, stays.
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, MEETING_LIMITS } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { buildMeetingCasesPrompt, MEETING_CASES, parseMeetingCases, passagesAround, type DecisionCases, type MeetingCasesInput, type MeetingDecision } from '@nexgile/spec-model/meeting-cases'
import { isDecision, wordsKey } from '@nexgile/spec-model/meeting-points'
import { ApiError } from '../../http/errors.ts'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import type { SpecsActivityEntry, SpecsRequestMeta } from '../activity.ts'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { createAgentJobWith, invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { casesFor } from '../requirement-cases/list.ts'
import { keepsSpeakerNames } from '../speaker-names.ts'
import { projectWritingStandard } from '../templates.ts'
import { outsideHeading } from './edits.ts'
import type { MeetingsEnv } from './env.ts'
import { isClean, pagesOfPrompt, placed } from './kind.ts'
import { meetingPassages, saidAt, withName } from './passages.ts'
import { pageText, placesFor, type Page, type PageText } from './places.ts'
import { refusalOf } from './reading.ts'
import { casesJobsOf, criteriaOf, deleteOpenQuestions, deletePoints, heldPointsOf, holdPoint, insertPoint, insertQuestion, lockReading, MEETING_CASES_KIND, MEETING_POINTS_KIND, pointsOf, questionsOf, readingById, readingOf, readingOfJob, updatePoint, wordsHash, type PointRow, type ReadingJob, type ReadingRow } from './store.ts'

/** Whether a decision can need more than its own statement: not a time alone, and not what the meeting took back. */
export const needsCases = (p: Pick<PointRow, 'kind' | 'state' | 'text'>): boolean => isDecision(p.kind) && p.state !== 'dropped' && (p.text !== '' || p.kind === 'page' || p.kind === 'remove')

/** Whether an agent still has to go through the cases of a decision. */
const isToDo = (p: PointRow, jobs: ReadonlyMap<string, ReadingJob>): boolean => {
  if (!needsCases(p) || p.casesAt !== null) return false
  const job = p.casesJobId === null ? undefined : jobs.get(p.casesJobId)
  return !job || isFinalAgentJobStatus(job.status)
}

/** Groups that stay together, in jobs of at most `max`: what the same words of the meeting decided, then what is about one page. */
export function batchesOf<P extends Pick<PointRow, 'quote' | 'documentId' | 'title'>>(points: readonly P[], max: number = MEETING_CASES.decisions): P[][] {
  const pageOf = (p: P) => p.documentId ?? `new ${ruleKey(p.title ?? '')}`
  const groups: P[][] = []
  for (const p of points) {
    const same = groups.find((g) => ruleKey(g[0]!.quote) === ruleKey(p.quote))
    if (same) same.push(p)
    else groups.push([p])
  }
  const pages = [...new Set(groups.map((g) => pageOf(g[0]!)))]
  const batches: P[][] = []
  for (const group of pages.flatMap((page) => groups.filter((g) => pageOf(g[0]!) === page))) {
    for (let i = 0; i < group.length; i += max) {
      const some = group.slice(i, i + max)
      const last = batches.at(-1)
      if (last && last.length + some.length <= max) last.push(...some)
      else batches.push([...some])
    }
  }
  return batches
}

// ── starting ────────────────────────────────────────────────────────────────

interface By {
  userId: string
  meta?: SpecsRequestMeta | undefined
}

/** One job for the next few decisions; false when none is left. A refusal of the job is thrown, and nothing is changed then. */
async function startNext(env: MeetingsEnv, tx: OrgTx, reading: ReadingRow, by: By, source: 'person' | 'automation', only: ReadonlySet<string> | null): Promise<boolean> {
  const points = await heldPointsOf(tx, reading.id)
  const jobs = await casesJobsOf(tx, points)
  const isAtWork = (p: PointRow) => { const job = p.casesJobId === null || p.casesAt !== null ? undefined : jobs.get(p.casesJobId); return job !== undefined && !isFinalAgentJobStatus(job.status) }
  const wanted = points.filter((p) => (only ? only.has(p.id) && needsCases(p) && !isAtWork(p) : isToDo(p, jobs)))
  const at = new Date(env.now())
  const open: PointRow[] = []
  for (const p of wanted) {
    // what a page is not about needs no criteria
    const page = p.kind === 'add' && p.at?.startsWith('#') && p.documentId !== null ? await pageText(tx, reading.projectId, p.documentId) : null
    if (page && outsideHeading(page.statements, p.at)) await updatePoint(tx, p, { casesAt: at, casesProblem: null })
    else open.push(p)
  }
  const [batch] = batchesOf(open)
  if (!batch) return false
  const job = await createAgentJobWith(env.jobs(), tx, {
    projectId: reading.projectId,
    kind: MEETING_CASES_KIND,
    knowledgeFileId: reading.fileId,
    meetingReadingId: reading.id,
    meetingDecisionIds: batch.map((p) => p.id),
    requestedBy: by.userId,
    source,
    ...(by.meta ? { meta: by.meta } : {}),
  })
  for (const p of batch) await updatePoint(tx, p, { casesJobId: job.id, casesAt: null, casesProblem: null })
  return true
}

/**
 * Has an agent go through the cases of these decisions, or of all where that is still to do: a job for each few, each in a transaction of its own.
 * What refuses the first job of a press is its answer; what refuses a later one is kept with the decisions that wait.
 */
export async function startCases(env: MeetingsEnv, at: { orgId: string; projectId: string; fileId: string }, by: By, source: 'person' | 'automation', only: readonly string[] | null = null): Promise<void> {
  const { orgId, projectId, fileId } = at
  const about = { userId: by.userId, name: 'specs.meetings.start_cases' }
  const left = only && new Set(only)
  /** The reading as it stands, once all of it was read. */
  const held = async (tx: OrgTx) => {
    await lockReading(tx, projectId, fileId)
    const reading = await readingOf(tx, projectId, fileId)
    return reading && reading.partsRead >= reading.parts ? reading : null
  }
  // at most one job for each decision, whatever goes wrong
  for (let n = 0; n < MEETING_LIMITS.points; n++) {
    try {
      const isMore = await env.db.withOrg(
        orgId,
        async (tx) => {
          const reading = await held(tx)
          return reading !== null && (await startNext(env, tx, reading, by, n === 0 ? source : 'automation', left))
        },
        about,
      )
      if (!isMore) return
    } catch (err) {
      if (!(err instanceof ApiError) || (source === 'person' && n === 0)) throw err
      await env.db.withOrg(
        orgId,
        async (tx) => {
          const reading = await held(tx)
          if (!reading) return
          const points = await heldPointsOf(tx, reading.id)
          const jobs = await casesJobsOf(tx, points)
          for (const p of points) if (isToDo(p, jobs)) await updatePoint(tx, p, { casesJobId: null, casesProblem: refusalOf(err) })
        },
        about,
      )
      return
    }
  }
}

/** An agent ended a job: once the last part of a meeting was read it goes through the cases of what was decided, as the person who had it read. */
export async function goOnWithCases(env: MeetingsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string; status?: string }
  const { orgId, objectId: jobId } = entry
  if (data.status !== 'succeeded' || !jobId) return
  if (data.kind === MEETING_CASES_KIND) return goOnWithRest(env, orgId, jobId)
  if (data.kind !== MEETING_POINTS_KIND) return
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const reading = await readingOfJob(tx, jobId)
      const [job] = await tx.named('specs.meetings.job_person')<{ userId: string | null }>`select requested_by as "userId" from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      return reading && job?.userId ? { reading, userId: job.userId } : null
    },
    { name: 'specs.meetings.all_read' },
  )
  if (!read || read.reading.partsRead < read.reading.parts) return
  const { reading, userId } = read
  if (!env.flagEnabled({ orgId, userId }) || !env.switchOn(FULL_DEPTH_FLAG, { orgId, userId })) return
  await startCases(env, { orgId, projectId: reading.projectId, fileId: reading.fileId }, { userId }, 'automation')
}

/** An answer named some of its decisions only: the others are gone through once more. Each round answers one or more, so it ends. */
async function goOnWithRest(env: MeetingsEnv, orgId: string, jobId: string): Promise<void> {
  const rest = await env.db.withOrg(
    orgId,
    async (tx) => {
      const [job] = await tx.named('specs.meetings.cases_job')<{ userId: string | null; result: unknown }>`select requested_by as "userId", result from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      const named = job && namedIn(job as Pick<AgentJobRow, 'result'>)
      const reading = named && (await readingById(tx, named.readingId))
      if (!job?.userId || !reading) return null
      const mine = (await pointsOf(tx, reading.id)).filter((p) => p.casesJobId === jobId && needsCases(p))
      const left = mine.filter((p) => p.casesAt === null).map((p) => p.id)
      return left.length > 0 && left.length < mine.length ? { reading, userId: job.userId, left } : null
    },
    { name: 'specs.meetings.cases_left' },
  )
  if (!rest) return
  const { reading, userId, left } = rest
  if (!env.flagEnabled({ orgId, userId }) || !env.switchOn(FULL_DEPTH_FLAG, { orgId, userId })) return
  await startCases(env, { orgId, projectId: reading.projectId, fileId: reading.fileId }, { userId }, 'automation', left)
}

// ── the job ─────────────────────────────────────────────────────────────────

/** What `onResult` needs from the time the prompt was made. */
interface CasesContext {
  readingId: string
  decisions: Array<MeetingDecision & { id: string }>
  passages: MeetingCasesInput['passages']
  pages: (Page | PageText)[]
  cases: MeetingCasesInput['cases']
  others: MeetingCasesInput['others']
}

const namedIn = (job: Pick<AgentJobRow, 'result'>) => {
  const { readingId, decisions } = (job.result ?? {}) as { readingId?: unknown; decisions?: unknown }
  return typeof readingId === 'string' && Array.isArray(decisions) ? { readingId, decisions: decisions.filter((d): d is string => typeof d === 'string') } : null
}

/** What the pages of a prompt may take in characters, beside those that the decisions are on. */
const PAGES_CHARS = 40_000

export function meetingCasesKind(envOf: () => MeetingsEnv): AgentJobKind {
  return {
    kind: MEETING_CASES_KIND,
    automatable: false,
    // everybody who may open the meeting reads what it finds, so that holds nothing of another file that is not for everybody
    openFilesOnly: true,
    async aboutFile(tx, job) {
      const named = namedIn(job)
      return (named && (await readingById(tx, named.readingId)))?.fileId ?? null
    },

    async authorize(tx, actor, input, jobs) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      const reading = input.meetingReadingId ? await readingById(tx, input.meetingReadingId) : null
      const decisions = input.meetingDecisionIds ?? []
      if (!reading || reading.projectId !== input.projectId || decisions.length === 0 || decisions.length > MEETING_CASES.decisions) throw invalid('body.kind', 'is not a kind of agent job')
      await (jobs.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      if (!(await mayOnKnowledgeFile(tx, actor.userId, reading.fileId, 'knowledge.read'))) throw new ApiError('not_found')
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: MEETING_CASES_KIND, readingId: reading.id, decisions: [...decisions], counts: { decisions: decisions.length } } }
    },

    async buildRequest(tx, job, ctx) {
      const { requestedBy, projectId } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const named = namedIn(job)
      const reading = named && (await readingById(tx, named.readingId))
      if (!named || !reading) throw new AgentJobTargetGone('reading_gone')
      const [file] = await tx.named('specs.meetings.file_name')<{ name: string }>`select name from knowledge_files where org_id = ${tx.orgId} and id = ${reading.fileId} and status <> 'deleted'`
      const text = file && (await mayOnKnowledgeFile(tx, requestedBy, reading.fileId, 'knowledge.read')) ? await meetingPassages(tx, reading.fileId) : null
      if (!file || !text) throw new AgentJobTargetGone('file_gone')
      if (wordsHash(text.passages) !== reading.wordsHash) throw new AgentJobTargetGone('text_changed')
      const all = (await pointsOf(tx, reading.id)).filter((p) => isDecision(p.kind) && p.state !== 'dropped')
      // read anew, or taken back meanwhile
      const points = all.filter((p) => p.casesJobId === job.id && named.decisions.includes(p.id))
      if (points.length === 0) throw new AgentJobTargetGone('reading_gone')

      const { language, cases } = await casesFor(tx, projectId)
      const own: PageText[] = []
      for (const id of new Set(points.flatMap((p) => p.documentId ?? []))) {
        const page = await pageText(tx, projectId, id)
        if (page) own.push(page)
      }
      const places = await placesFor(tx, projectId, points.map((p) => [p.title, p.short, p.text, p.quote].join(' ')).join('\n'))
      let room = PAGES_CHARS
      const near = places.pages
        .filter((p) => !own.some((o) => o.documentId === p.documentId))
        .slice(0, MEETING_CASES.pages)
        .filter((p) => (room -= p.statements.reduce((n, s) => n + s.text.length + 12, 0)) > 0)
      const pages = [...own, ...near]
      const { passages, isWhole } = passagesAround(text.passages, points.map((p) => Math.max(0, text.passages.findIndex((x) => x.headingPath.at(-1) === (p.heading ?? undefined) && x.text.includes(p.quote.slice(0, 40))))))
      const titles = new Map([...places.pages, ...places.others, ...own].map((p) => [p.documentId, p.title]))
      const decisions = points.map((p) => {
        const page = pages.findIndex((x) => x.documentId === p.documentId)
        return { id: p.id, what: p.kind, page: page === -1 ? null : page, at: p.at, title: p.title ?? p.short, was: p.was, text: p.kind === 'remove' ? (p.was ?? '') : p.text, quote: p.quote }
      })
      const ids = new Set(points.map((p) => p.id))
      const known = await criteriaOf(tx, reading.id)
      const others = [
        ...all.filter((p) => !ids.has(p.id)).map((p) => ({ short: p.text || p.short, page: p.title ?? titles.get(p.documentId ?? '') ?? null })),
        // an answer that somebody gave, or a criterion that is on its way already
        ...known.filter((c) => c.kind !== 'remove' && (!ids.has(c.decisionId!) || c.questionId !== null || c.state !== 'open')).map((c) => ({ short: c.text, page: titles.get(c.documentId ?? '') ?? null })),
      ]
      return {
        prompt: buildMeetingCasesPrompt({
          name: file.name,
          passages,
          isWhole,
          decisions,
          others,
          pages: pagesOfPrompt(pages),
          cases,
          language: languageToWrite(pages.map((p) => p.markdown).join('\n').slice(0, 20_000), language),
          tools: ctx.specsTools ?? null,
        }),
        context: { readingId: reading.id, decisions, passages, pages, cases: cases.map(({ id, name, question, notNeeded }) => ({ id, name, question, notNeeded })), others } satisfies CasesContext,
        noFiles: true,
        // it thinks in its answer (`relies`, `looked`): the same questions in a tenth of the time (bench/meetings)
        thinking: 'off' as const,
        ...(ctx.specsTools ? { specsTools: true } : {}),
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const context = raw as CasesContext
      const { orgId, requestedBy } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      const who = { orgId, userId: requestedBy }
      if (!env.flagEnabled(who) || !env.switchOn(FULL_DEPTH_FLAG, who)) return { error: 'feature_disabled', status: 'canceled' }
      const answer = parseMeetingCases(result.reply, { ...context, pages: pagesOfPrompt(context.pages) })
      if (!answer) return { error: 'no_verdict', detail: 'no_cases_block' }
      const kept = await env.db.withOrg(orgId, (tx) => keepCases(tx, env, job, context, answer), { userId: requestedBy, name: 'specs.meetings.keep_cases' })
      if (!kept) return { error: 'target_gone', detail: 'reading_gone' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r.counts as object), ...kept } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

/** A text as the platform keeps it; null for one that it does not take. */
async function taken(tx: OrgTx, text: string, max: number): Promise<string | null> {
  if (!isClean(text)) return null
  try {
    // a statement with a mask in it is none
    return (await enforceText(tx, text, max)) === text ? text : null
  } catch (err) {
    if (err instanceof ApiError && err.code === 'personal_data_refused') return null
    throw err
  }
}

/** Writes what the agent found for each decision; null when the meeting was read anew meanwhile. */
async function keepCases(tx: OrgTx, env: MeetingsEnv, job: AgentJobRow, context: CasesContext, answer: ReadonlyArray<DecisionCases | null>): Promise<{ criteria: number; questions: number; left_out: number } | null> {
  const known = await readingById(tx, context.readingId)
  if (!known) return null
  await lockReading(tx, known.projectId, known.fileId)
  // whoever takes a decision over holds it, and its criteria after it
  for (const d of context.decisions) await holdPoint(tx, known.projectId, known.fileId, d.id)
  const points = await pointsOf(tx, known.id)
  const now = new Date(env.now())
  const isNamed = await keepsSpeakerNames(tx, known.projectId)
  const of = { projectId: known.projectId, readingId: known.id, fileId: known.fileId }
  const mine = context.decisions.flatMap((d, i) => { const point = points.find((p) => p.id === d.id && p.casesJobId === job.id && p.state !== 'dropped'); return point ? [{ point, found: answer[i] ?? null }] : [] })
  if (mine.length === 0) return null

  const looked = mine.filter((m) => m.found !== null).map((m) => m.point.id)
  const before = await criteriaOf(tx, known.id)
  const isStale = (c: PointRow) => looked.includes(c.decisionId!) && c.questionId === null && c.state === 'open'
  await deletePoints(tx, before.filter(isStale).map((c) => c.id))
  await deleteOpenQuestions(tx, looked)
  const stand = before.filter((c) => !isStale(c))
  const answered = await questionsOf(tx, known.id)
  /** What is there already, whichever decision has it. */
  const texts = new Set([...points.filter((p) => p.state !== 'dropped'), ...stand].map((p) => wordsKey(p.text)))
  const asked = new Set(answered.map((q) => wordsKey(q.text)))
  const placeKey = (p: { documentId: string | null; at: string | null }) => `${p.documentId} ${p.at}`
  const changed = new Set([...points.filter((p) => p.state !== 'dropped'), ...stand].flatMap((p) => (p.kind !== 'add' && p.at !== null ? [placeKey(p)] : [])))
  const counts = { criteria: 0, questions: 0, left_out: 0 }

  for (const { point, found } of mine) {
    if (!found) {
      await updatePoint(tx, point, { casesProblem: { code: 'no_verdict', reason: null } })
      continue
    }
    counts.left_out += found.refused
    let position = Math.max(0, ...stand.filter((c) => c.decisionId === point.id).map((c) => c.position))
    let room = MEETING_LIMITS.criteria - stand.filter((c) => c.decisionId === point.id).length
    for (const c of found.criteria) {
      const key = wordsKey(c.text)
      const text = await taken(tx, c.text, MEETING_LIMITS.textChars)
      const place = c.page === null ? { kind: 'add' as const, documentId: null, at: null, was: null } : await placed(tx, known.projectId, context.pages, c)
      if (text === null || !place || !isClean(c.quote) || room <= 0) {
        counts.left_out++
        continue
      }
      // another job of the same meeting has it, or changes the same statement
      if (place.kind === 'add' ? texts.has(key) : changed.has(placeKey(place))) continue
      if (place.kind === 'add') texts.add(key)
      else changed.add(placeKey(place))
      const said = saidAt(context.passages, c.passage, c.quote)
      const passage = context.passages[c.passage]!
      await insertPoint(tx, {
        ...of,
        id: Bun.randomUUIDv7(),
        part: point.part,
        position: ++position,
        ...place,
        title: null,
        folder: [],
        text: place.kind === 'remove' ? '' : text,
        // what a requirement is called that is made for it
        short: point.short,
        notBefore: null,
        phaseId: null,
        who: null,
        quote: said?.words ?? (isNamed ? withName(passage.text, c.quote, MEETING_LIMITS.quoteChars) : c.quote),
        heading: passage.headingPath.at(-1) ?? null,
        second: said?.second ?? null,
        speaker: said?.speaker ?? null,
        decisionId: point.id,
        caseId: c.case,
      })
      room--
      counts.criteria++
    }
    const theirs = answered.filter((q) => q.decisionId === point.id && q.state !== 'open')
    let nth = Math.max(0, ...theirs.map((q) => q.position))
    let more = MEETING_LIMITS.questions - theirs.length
    for (const q of found.questions) {
      const key = wordsKey(q.text)
      // somebody answered it already, or it is asked about another decision
      if (asked.has(key)) continue
      const words = [q.text, q.own ?? '', ...q.answers.flatMap((a) => [a.answer, a.text])]
      const place = q.page === null ? null : await placed(tx, known.projectId, context.pages, { what: 'add', page: q.page, at: q.at })
      if (more <= 0 || (await Promise.all(words.map((w) => taken(tx, w, MEETING_LIMITS.textChars)))).includes(null)) {
        counts.left_out++
        continue
      }
      asked.add(key)
      await insertQuestion(tx, { ...of, id: Bun.randomUUIDv7(), decisionId: point.id, position: ++nth, caseId: q.case, documentId: place?.documentId ?? null, at: place?.at ?? null, text: q.text, answers: q.answers, own: q.own })
      more--
      counts.questions++
    }
    await updatePoint(tx, point, { casesAt: now, casesProblem: null })
  }
  return counts
}
