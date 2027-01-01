/**
 * KNW-4: the agent job `meeting_points`: an agent reads one part of a meeting and says what was decided there, and where in the project it
 * belongs (docs/specs/knowledge.md#what-a-meeting-decided).
 *
 * - Only a reading (reading.ts) creates it; SAG-01's create route does not list the kind. The agent reads the part of the text,
 *   the pages that share its words and, with the Specs tools, others of the project, as the person who started the reading.
 * - It changes nothing: what it finds are rows of `spec_meeting_points`, which a person reads beside the words of the meeting.
 * - A point counts only when the words it rests on are in the text and it has no number that nobody said (`parseMeetingPoints`). One that
 *   holds what looks like a credential, or personal data that the organisation does not take, is left out; the others stay.
 * - A later part can take back what an earlier one found, or decide it differently: only the last word stays open.
 */
import type { OrgTx } from '@nexgile/db'
import { MEETING_LIMITS, type MeetingPointKind } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { buildMeetingPointsPrompt, isDecision, meetingParts, parseMeetingPoints, type MeetingPassage, type MeetingPoint, type MeetingPointsInput } from '@nexgile/spec-model/meeting-points'
import { ApiError } from '../../http/errors.ts'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { languageToWrite } from '../agent-language.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { keepsSpeakerNames } from '../speaker-names.ts'
import { projectWritingStandard } from '../templates.ts'
import { listPhases } from '../work-items/views.ts'
import { standing } from './edits.ts'
import type { MeetingsEnv } from './env.ts'
import { meetingPassages, saidAt, secondOf, withName } from './passages.ts'
import { pageText, placesFor, type Page, type PageText } from './places.ts'
import { deletePoints, heldPointsOf, insertPoint, lockReading, MEETING_POINTS_KIND, moveAnswers, pointsOf, readingById, updatePoint, updateReading, wordsHash, type NewPoint, type PointRow, type ReadingRow } from './store.ts'

/** What `onResult` needs from the time the prompt was made. */
interface PartContext {
  readingId: string
  /** Which part it is, from 0. */
  part: number
  passages: MeetingPassage[]
  /** The time at which the next part begins; null for the last one, and for a text without times. */
  next: number | null
  pages: (Page | PageText)[]
  phases: { id: string; name: string }[]
  before: string[]
}

export const isClean = (text: string) => redactSecretsInText(text) === text

const readingIdOf = (job: Pick<AgentJobRow, 'result'>) => (typeof job.result?.readingId === 'string' ? job.result.readingId : null)

export function meetingPointsKind(envOf: () => MeetingsEnv): AgentJobKind {
  return {
    kind: MEETING_POINTS_KIND,
    automatable: false,
    // everybody who may open the meeting reads the cards, so they hold nothing of another file that is not for everybody
    openFilesOnly: true,
    async aboutFile(tx, job) {
      const id = readingIdOf(job)
      return (id === null ? null : await readingById(tx, id))?.fileId ?? null
    },

    async authorize(tx, actor, input, jobs) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      const reading = input.meetingReadingId ? await readingById(tx, input.meetingReadingId) : null
      if (!reading || reading.projectId !== input.projectId) throw invalid('body.kind', 'is not a kind of agent job')
      await (jobs.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      if (!(await mayOnKnowledgeFile(tx, actor.userId, reading.fileId, 'knowledge.read'))) throw new ApiError('not_found')
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: MEETING_POINTS_KIND, readingId: reading.id, counts: { part: reading.partsRead + 1, parts: reading.parts } } }
    },

    async buildRequest(tx, job, ctx) {
      const { requestedBy, projectId } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const id = readingIdOf(job)
      const reading = id ? await readingById(tx, id) : null
      // it was started anew meanwhile
      if (!reading || reading.jobId !== job.id || reading.partsRead >= reading.parts) throw new AgentJobTargetGone('reading_gone')
      const [file] = await tx.named('specs.meetings.file_name')<{ name: string }>`select name from knowledge_files where org_id = ${tx.orgId} and id = ${reading.fileId} and status <> 'deleted'`
      const text = file && (await mayOnKnowledgeFile(tx, requestedBy, reading.fileId, 'knowledge.read')) ? await meetingPassages(tx, reading.fileId) : null
      if (!file || !text) throw new AgentJobTargetGone('file_gone')
      if (wordsHash(text.passages) !== reading.wordsHash) throw new AgentJobTargetGone('text_changed')
      const { parts } = meetingParts(text.passages)
      const passages = parts[reading.partsRead]
      if (!passages) throw new AgentJobTargetGone('text_changed')
      const places = await placesFor(tx, projectId, passages.map((p) => p.text).join('\n'))
      const phases = await listPhases(tx, projectId)
      const before = (await pointsOf(tx, reading.id)).filter((p) => p.state !== 'dropped')
      const titles = new Map([...places.pages, ...places.others].map((p) => [p.documentId, p.title]))
      const { language } = await projectWritingStandard(tx, projectId)
      const pages = [...places.pages, ...places.others]
      const inDepth = envOf().switchOn(FULL_DEPTH_FLAG, { orgId: tx.orgId, userId: requestedBy })
      return {
        prompt: buildMeetingPointsPrompt({
          name: file.name,
          part: reading.partsRead + 1,
          parts: reading.parts,
          passages,
          pages: pagesOfPrompt(pages),
          folders: places.folders,
          phases: phases.map((p) => ({ name: p.name, from: p.startDate, to: p.targetDate })),
          before: before.map((p) => ({ what: p.kind, short: p.short, page: p.title ?? (p.documentId === null ? null : (titles.get(p.documentId) ?? null)) })),
          // the pages' own language, whatever was spoken
          language: languageToWrite(places.pages.map((p) => p.markdown).join('\n').slice(0, 20_000), language),
          tools: ctx.specsTools ?? null,
          inDepth,
        }),
        context: { readingId: reading.id, part: reading.partsRead, passages, next: secondOf(parts[reading.partsRead + 1]?.[0]), pages, phases: phases.map(({ id, name }) => ({ id, name })), before: before.map((p) => p.id) } satisfies PartContext,
        noFiles: true,
        // in full depth it thinks in its answer (`talked`): a tenth of the time (bench/meetings)
        ...(inDepth ? { thinking: 'off' as const } : {}),
        ...(ctx.specsTools ? { specsTools: true } : {}),
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const context = raw as PartContext
      const { orgId, requestedBy } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      if (!env.flagEnabled({ orgId, userId: requestedBy })) return { error: 'feature_disabled', status: 'canceled' }
      const answer = parseMeetingPoints(result.reply, {
        passages: context.passages,
        pages: pagesOfPrompt(context.pages),
        phases: context.phases.map((p) => ({ ...p, from: null, to: null })),
        before: context.before.map(() => ({ what: 'discussed' as const, short: '', page: null })),
      })
      if (!answer) return { error: 'no_verdict', detail: 'no_points_block' }
      // it noted the decisions and stopped: the part stays unread, so it is asked for once more (`goOnReading`). A second time it is no answer
      if (answer.isUnfinished) {
        if (await env.db.withOrg(orgId, (tx) => wasUnfinished(tx, job, context), { userId: requestedBy, name: 'specs.meetings.was_unfinished' })) return { error: 'no_verdict', detail: 'unfinished' }
        await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r.counts as object), unfinished: 1 } }))
        return { suggestionCount: 0, skippedCount: 0 }
      }
      const kept = await env.db.withOrg(orgId, (tx) => keepPart(tx, env, job, context, answer.points, answer.back, answer.refused), { userId: requestedBy, name: 'specs.meetings.keep' })
      if (!kept) return { error: 'target_gone', detail: 'reading_gone' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r.counts as object), points: kept.points, left_out: kept.leftOut } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

/** Whether the answer before this one, about the same part of the same reading, stopped after its notes too. */
async function wasUnfinished(tx: OrgTx, job: Pick<AgentJobRow, 'id' | 'projectId'>, { readingId, part }: Pick<PartContext, 'readingId' | 'part'>): Promise<boolean> {
  const [last] = await tx.named('specs.meetings.unfinished')<{ part: number; unfinished: boolean }>`
    select (result->'counts'->>'part')::int as part, result->'counts' ? 'unfinished' as unfinished from agent_jobs
    where org_id = ${tx.orgId} and project_id = ${job.projectId} and kind = ${MEETING_POINTS_KIND} and id <> ${job.id} and result->>'readingId' = ${readingId} order by created_at desc, id desc limit 1`
  return last !== undefined && last.unfinished && last.part === part + 1
}

export const pagesOfPrompt = (pages: readonly (Page | PageText)[]): MeetingPointsInput['pages'] => pages.map((p) => ({ title: p.title, folder: p.folder, statements: 'statements' in p ? p.statements : null }))

/** The words of a point as the platform keeps them; null for one that it does not take. */
async function keptWords(tx: OrgTx, p: MeetingPoint): Promise<Pick<MeetingPoint, 'text' | 'short' | 'title' | 'when' | 'who' | 'why' | 'quote' | 'folder'> | null> {
  if (![p.text, p.short, p.title ?? '', p.when ?? '', p.who ?? '', p.why ?? '', p.quote, ...p.folder].every(isClean)) return null
  try {
    const take = (text: string, max: number) => enforceText(tx, text, max)
    const words = {
      text: await take(p.text, MEETING_LIMITS.textChars),
      short: await take(p.short, MEETING_LIMITS.shortChars),
      title: p.title === null ? null : await take(p.title, MEETING_LIMITS.titleChars),
      when: p.when === null ? null : await take(p.when, MEETING_LIMITS.nameChars),
      who: p.who === null ? null : await take(p.who, MEETING_LIMITS.nameChars),
      why: p.why === null ? null : await take(p.why, MEETING_LIMITS.whyChars),
      // the words of the file stand as they are: its own readers read them there too
      quote: p.quote,
      folder: p.folder,
    }
    // a statement with a mask in it is none
    return words.text === p.text && words.title === p.title ? words : null
  } catch (err) {
    if (err instanceof ApiError && err.code === 'personal_data_refused') return null
    throw err
  }
}

const samePlace = (a: Pick<PointRow, 'documentId' | 'at' | 'title' | 'kind'>, b: Pick<PointRow, 'documentId' | 'at' | 'title' | 'kind'>) =>
  a.documentId === b.documentId && (a.documentId !== null || ruleKey(a.title ?? '') === ruleKey(b.title ?? ''))
const NAMES_ONE: ReadonlySet<MeetingPointKind> = new Set(['change', 'against', 'remove'])
/** The same decision once more: about the same statement of a page, or in the same words at the same place. */
const isSame = (a: PointRow, b: NewPoint) =>
  isDecision(a.kind) === isDecision(b.kind) && samePlace(a, b) && ((NAMES_ONE.has(a.kind) && NAMES_ONE.has(b.kind) && a.at !== null && a.at === b.at) || ruleKey(a.text) === ruleKey(b.text))

/** Writes what a part gave; null when the reading was started anew meanwhile. */
async function keepPart(tx: OrgTx, env: MeetingsEnv, job: AgentJobRow, context: PartContext, points: readonly MeetingPoint[], back: readonly number[], refused: number): Promise<{ points: number; leftOut: number } | null> {
  const known = await readingById(tx, context.readingId)
  if (!known) return null
  await lockReading(tx, known.projectId, known.fileId)
  const reading = (await readingById(tx, context.readingId)) as ReadingRow
  if (reading.jobId !== job.id || reading.partsRead !== context.part) return null
  const at = new Date(env.now())
  const there = await heldPointsOf(tx, reading.id)
  let leftOut = refused
  let made = 0
  let position = Math.max(0, ...there.map((p) => p.position))
  const fresh: NewPoint[] = []
  const isNamed = await keepsSpeakerNames(tx, reading.projectId)
  for (const p of points) {
    const words = await keptWords(tx, p)
    if (!words) {
      leftOut++
      continue
    }
    const heading = context.passages[p.passage]!.headingPath.at(-1) ?? null
    const said = saidAt(context.passages, p.passage, p.quote)
    const place = await placed(tx, reading.projectId, context.pages, p)
    if (!place) {
      leftOut++
      continue
    }
    fresh.push({
      id: Bun.randomUUIDv7(),
      projectId: reading.projectId,
      readingId: reading.id,
      fileId: reading.fileId,
      part: context.part,
      position: 0,
      ...place,
      title: place.kind === 'page' ? words.title : null,
      folder: words.folder,
      text: place.kind === 'remove' ? '' : words.text,
      short: words.short,
      notBefore: words.when,
      phaseId: p.phase === null ? null : (context.phases[p.phase]?.id ?? null),
      who: words.who,
      quote: said?.words ?? (isNamed ? withName(context.passages[p.passage]!.text, words.quote, MEETING_LIMITS.quoteChars) : words.quote),
      heading,
      second: said?.second ?? null,
      speaker: said?.speaker ?? null,
      why: words.why,
    })
  }
  for (const n of back) {
    const old = there.find((p) => p.id === context.before[n])
    // what became something stands, and says that the meeting went on
    if (old && old.state !== 'dropped') await updatePoint(tx, old, { ...(old.state === 'done' ? {} : { state: 'dropped' as const, ticked: false }), droppedSecond: fresh.find((p) => samePlace(p, old))?.second ?? secondOf(context.passages[0]) })
  }
  const stands = there.filter((p) => !back.some((n) => context.before[n] === p.id))
  for (const point of fresh) {
    const old = stands.find((p) => isSame(p, point))
    // it became something in these words, or somebody was asked about it
    if (old && old.state !== 'open' && ruleKey(old.text) === ruleKey(point.text)) continue
    // SOU-4: one whose cases were gone through already, and that somebody answered a question of
    if (old?.state === 'open' && old.casesAt !== null && ruleKey(old.text) === ruleKey(point.text)) continue
    if (old?.state !== 'open' && there.length + made >= MEETING_LIMITS.points) {
      leftOut++
      continue
    }
    await insertPoint(tx, { ...point, position: ++position })
    if (old?.state === 'open') {
      await moveAnswers(tx, old.id, point.id)
      await deletePoints(tx, [old.id])
    } else made++
  }
  const partsRead = reading.partsRead + 1
  await updateReading(tx, { ...reading, partsRead, untilSecond: partsRead >= reading.parts ? reading.ofSecond : context.next, leftOut: reading.leftOut + leftOut, refusal: null }, at)
  return { points: made, leftOut }
}

/** The place of a point as the page stands now: the agent may have named a statement of a page that it read with its tools, or one that is gone. */
export async function placed(tx: OrgTx, projectId: string, pages: readonly (Page | PageText)[], p: Pick<MeetingPoint, 'what' | 'page' | 'at'>): Promise<Pick<NewPoint, 'kind' | 'documentId' | 'at' | 'was'> | null> {
  const none = { kind: p.what, documentId: null, at: null, was: null }
  if (p.page === null) return none
  const listed = pages[p.page]!
  const now = await pageText(tx, projectId, listed.documentId)
  if (!now) return null
  const named = p.at === null ? undefined : now.statements.find((s) => s.id.toLowerCase() === p.at!.toLowerCase())
  if (!NAMES_ONE.has(p.what)) return { kind: p.what, documentId: now.documentId, at: named?.id ?? null, was: null }
  // the words that the agent saw, wherever they are by now
  const seen = 'statements' in listed ? listed.statements.find((s) => s.id === p.at)?.text : named?.text
  const statement = seen === undefined || named?.isHeading ? null : standing(now.statements, p.at, seen)
  if (statement) return { kind: p.what, documentId: now.documentId, at: statement.id, was: statement.text }
  return p.what === 'remove' ? null : { kind: 'add', documentId: now.documentId, at: null, was: null }
}
