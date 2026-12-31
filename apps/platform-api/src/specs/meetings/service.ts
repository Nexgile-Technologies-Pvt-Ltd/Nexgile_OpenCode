/**
 * KNW-4: what a meeting decided, as the cards beside it show it (docs/specs/knowledge.md#what-a-meeting-decided).
 *
 * - A file has one reading in a project, which everybody shares who may open the file and has a role on the project: its points, their
 *   ticks and places, and what became of each. To everybody else the file does not exist (404).
 * - Each point says what the person may do with it: a page that they cannot open is not named, and one they may not suggest in goes as a
 *   question to somebody else (take.ts).
 * - Where the project keeps no names, nobody is named: neither who said it nor who has to do it.
 * - SOU-4, in full depth: below each decision the criteria that it needs besides, and the questions that nobody answered (needs.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, MEETING_LIMITS, type MeetingPoint, type MeetingPoints, type MeetingReading, type UpdateMeetingPointBody } from '@nexgile/platform-client'
import { MEETING_CASES } from '@nexgile/spec-model/meeting-cases'
import { isDecision, meetingParts } from '@nexgile/spec-model/meeting-points'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { priceOfQuestion } from '../agent-jobs/token-price.ts'
import { allowedSpecsActions, documentActions, findLiveProject, type SpecsAction, type SpecsProjectRef } from '../authz.ts'
import { knownPath } from '../folders/for-agent.ts'
import { readFolders } from '../folders/store.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import { keepsSpeakerNames } from '../speaker-names.ts'
import type { SpecsChangeActor } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { listPhases } from '../work-items/views.ts'
import type { MeetingsEnv } from './env.ts'
import { meetingPassages, saidNow } from './passages.ts'
import { casesOf, isDeep, problemOfCriterion, questionShown } from './needs.ts'
import { outsideHeading } from './edits.ts'
import { pagesByIds, withTexts, type Page } from './places.ts'
import { startReading } from './reading.ts'
import { casesJobsOf, criteriaOf, holdPoint, jobOf, pointsOf, questionsOf, readingOf, updatePoint, wordsHash, type FoundPlace, type PointRow, type ReadingJob, type ReadingRow } from './store.ts'

/** Who asks, about which file of which project. */
export interface Asked {
  actor: SpecsChangeActor
  orgId: string
  projectId: string
  fileId: string
}

export const about = ({ actor }: Asked, name: string) => ({ userId: actor.userId, name: `specs.meetings.${name}` })

/** After the last part ended well the next one starts within seconds; past this time it does not come any more. */
const NEXT_PART_MS = 5 * 60_000

// ── who may do what ─────────────────────────────────────────────────────────

/** What one person may do with the points of a project, asked once for each page. */
export class Rights {
  private readonly pages = new Map<string, Promise<boolean>>()
  private project: Promise<ReadonlySet<SpecsAction>> | null = null

  constructor(
    private readonly tx: OrgTx,
    readonly userId: string,
    private readonly of: SpecsProjectRef,
  ) {}

  async inProject(action: SpecsAction): Promise<boolean> {
    this.project ??= allowedSpecsActions(this.tx, { userId: this.userId }, this.of).then(({ allowed }) => new Set(allowed))
    return (await this.project).has(action)
  }

  onPage(documentId: string): Promise<boolean> {
    let may = this.pages.get(documentId)
    if (!may) this.pages.set(documentId, (may = documentActions(this.tx, { userId: this.userId }, documentId).then((actions) => actions.includes('document.suggest'))))
    return may
  }

  /** Whether a press of theirs makes something of the point. */
  async take(point: Pick<PointRow, 'kind' | 'documentId' | 'phaseId'>): Promise<boolean> {
    if (point.kind === 'discussed') return false
    if (point.kind === 'todo') return this.inProject('workItem.write')
    if (point.documentId !== null) return this.onPage(point.documentId)
    return this.inProject(point.kind === 'page' ? 'spec.create' : 'workItem.write')
  }
}

/** The project and the file of a request; 404 for a file that is not there for this person. */
export async function opened(tx: OrgTx, { actor: { userId }, projectId, fileId }: Asked): Promise<{ project: SpecsProjectRef; isPrivate: boolean }> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  if ((await readableKnowledgeFiles(tx, userId, [fileId], { inProject: projectId, whenUnchecked: 'refuse' })).has(fileId)) return { project, isPrivate: false }
  // KNW-3: only they can open it, so nothing of it belongs to the project yet
  const own = await tx.named('specs.meetings.private_file')`
    select 1 from knowledge_files f join spec_projects p on p.org_id = f.org_id and p.id = f.project_id
    where f.org_id = ${tx.orgId} and f.id = ${fileId} and f.status <> 'deleted' and p.private_of = ${projectId} and p.private_to = ${userId}`
  if (own.length === 0) throw new ApiError('not_found')
  return { project, isPrivate: true }
}

// ── what is there ───────────────────────────────────────────────────────────

const isAtWork = (job: ReadingJob | null) => job !== null && !isFinalAgentJobStatus(job.status)

function stateOf(reading: ReadingRow, job: ReadingJob | null, now: number): MeetingReading['state'] {
  if (reading.partsRead >= reading.parts) return 'done'
  if (isAtWork(job)) return 'reading'
  return job?.status === 'succeeded' && !reading.refusal && now - (job.finishedAt?.getTime() ?? 0) < NEXT_PART_MS ? 'reading' : 'stopped'
}

function problemOf(reading: ReadingRow, job: ReadingJob | null): MeetingReading['problem'] {
  if (reading.refusal) return reading.refusal
  // a job is deleted after 90 days
  return { code: job && job.status !== 'succeeded' ? (job.errorCode ?? 'turn_failed') : 'turn_failed', reason: null }
}

const askedOf = (p: PointRow): MeetingPoint['asked'] => (p.state === 'asked' ? { who: { id: p.askedUserId, name: p.askedName }, by: { id: p.askedBy, name: p.askedByName } } : null)
const person = (id: string | null, name: string | null) => (id === null && name === null ? null : { id, name })
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

type Result = NonNullable<MeetingPoint['result']>

/** What became of each point, as it is now. */
async function resultsOf(tx: OrgTx, points: readonly PointRow[]): Promise<Map<string, Result>> {
  const done = points.filter((p) => p.resultId !== null)
  if (done.length === 0) return new Map()
  const ids = uuidArray([...new Set(done.map((p) => p.resultId!))])
  const own = uuidArray(done.map((p) => p.id))
  const rows = await tx.named('specs.meetings.results')<{ type: PointRow['resultType']; id: string; status: string; key: string | null }>`
    select 'suggestion' as type, id, status, null as key from spec_suggestions where org_id = ${tx.orgId} and (id = any(${ids}::uuid[]) or id = any(${own}::uuid[]))
    union all select 'comment', id, status, null from spec_comment_threads where org_id = ${tx.orgId} and id = any(${ids}::uuid[])
    union all select 'page', d.id, 'open', null from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id where d.org_id = ${tx.orgId} and d.id = any(${ids}::uuid[]) and d.deleted_at is null and s.deleted_at is null
    union all select 'work_item', i.id, 'open', p.key || '-' || i.number from work_items i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id where i.org_id = ${tx.orgId} and i.id = any(${ids}::uuid[])
    union all select 'phase', id, 'open', null from spec_project_phases where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`
  const found = new Map(rows.map((r) => [`${r.type} ${r.id}`, r]))
  return new Map(
    done.map((p) => {
      const there = found.get(`${p.resultType} ${p.resultId}`)
      // a new page has its first statement as a suggestion with the point's id
      const status = p.resultType === 'page' && there ? (found.get(`suggestion ${p.id}`)?.status ?? 'open') : there?.status
      return [p.id, { type: p.resultType!, id: p.resultId!, key: there?.key ?? null, status: isStatus(status) ? status : 'gone' }]
    }),
  )
}
const STATUSES = ['pending', 'accepted', 'rejected', 'open', 'resolved'] as const satisfies ReadonlyArray<Result['status']>
const isStatus = (s: string | undefined): s is (typeof STATUSES)[number] => STATUSES.some((known) => known === s)

/**
 * Tokens that the agent reads and writes for one part of a meeting beside its words. Measured with a real model over half an hour of talk and a
 * project of six pages (#2223): the pages are read again in each turn, and what is written is nearly all thinking.
 */
const PAGES_TOKENS = 30_000
const FOUND_TOKENS = 14_000
const CHARS_OF_TOKEN = 4

/** SOU-4: jobs that go through the cases of what one part decided, and what each reads and writes beside the words of the meeting. */
const CASE_JOBS = 3
const CASES_TOKENS = 40_000
const NEEDS_TOKENS = 48_000

async function priceOfReading(tx: OrgTx, passages: Parameters<typeof meetingParts>[0], inDepth: boolean): Promise<MeetingPoints['price']> {
  const { parts } = meetingParts(passages)
  const chars = parts.flat().reduce((n, p) => n + p.text.length, 0)
  const jobs = inDepth ? parts.length * CASE_JOBS : 0
  return priceOfQuestion(tx, {
    read: chars / CHARS_OF_TOKEN + parts.length * PAGES_TOKENS + jobs * (Math.min(chars, MEETING_CASES.meetingChars) / CHARS_OF_TOKEN + CASES_TOKENS),
    write: parts.length * FOUND_TOKENS + jobs * NEEDS_TOKENS,
    turns: parts.length + jobs,
  })
}

/** The meeting as this person sees it. */
export async function see(tx: OrgTx, env: MeetingsEnv, asked: Asked): Promise<MeetingPoints> {
  const { actor, projectId, fileId } = asked
  const { project, isPrivate } = await opened(tx, asked)
  const none = { fileId, reading: null, points: [], mayTake: false, isRestricted: false, price: null, pages: [], mayAsk: false }
  if (isPrivate) return { ...none, notReadable: 'private' }
  const rights = new Rights(tx, actor.userId, project)
  const mayRead = await rights.inProject('document.suggest')
  const reading = await readingOf(tx, projectId, fileId)
  const text = await meetingPassages(tx, fileId)
  const base = { notReadable: !text?.passages.length ? ('no_text' as const) : mayRead ? null : ('role' as const), isRestricted: (await restrictedAmong(tx, projectId, await peopleOf(tx, projectId), [fileId])).length > 0 }
  if (!reading) return { ...none, ...base, mayTake: mayRead, price: text && base.notReadable === null ? await priceOfReading(tx, text.passages, isDeep(env, asked)) : null }

  const inDepth = isDeep(env, asked)
  const points = await pointsOf(tx, reading.id)
  const criteria = inDepth ? await criteriaOf(tx, reading.id) : []
  const questions = Map.groupBy(inDepth ? await questionsOf(tx, reading.id) : [], (q) => q.decisionId)
  const casesJobs = await casesJobsOf(tx, inDepth ? points : [])
  const job = await jobOf(tx, reading)
  const state = stateOf(reading, job, env.now())
  const isOld = text !== null && text.version !== reading.fileVersion && wordsHash(text.passages) !== reading.wordsHash
  const hasNames = await keepsSpeakerNames(tx, projectId)
  const pages = await pagesByIds(tx, projectId, [...points, ...criteria].flatMap((p) => p.documentId ?? []))
  const texts = new Map(inDepth ? (await withTexts(tx, [...pages.values()])).map((p) => [p.documentId, p]) : [])
  const isOutside = (p: PointRow) => p.kind === 'add' && p.documentId !== null && outsideHeading(texts.get(p.documentId)?.statements ?? [], p.at) !== undefined
  const folders = await readFolders(tx, projectId)
  const phases = new Map((await listPhases(tx, projectId)).map((p) => [p.id, p.name]))
  const results = await resultsOf(tx, [...points, ...criteria])
  // the names that somebody gave the voices since then
  const saidBy = (p: PointRow) => (!hasNames || p.questionId !== null ? null : ((isOld || !text || text.version === reading.fileVersion ? null : saidNow(text.passages, p))?.speaker ?? p.speaker))
  const isComing = state === 'reading' || (state === 'done' && env.now() - (job?.finishedAt?.getTime() ?? 0) < NEXT_PART_MS)

  const shown: MeetingPoint[] = []
  for (const p of points) {
    const page = p.documentId === null ? undefined : pages.get(p.documentId)
    const phase = p.phaseId === null ? undefined : phases.get(p.phaseId)
    shown.push({
      id: p.id,
      kind: p.kind,
      state: p.state,
      ticked: p.ticked,
      place: placeOf(p, page, phase),
      was: page && p.was !== null ? cut(p.was, MEETING_LIMITS.textChars) : null,
      text: p.text,
      short: p.short,
      notBefore: p.notBefore,
      phase: phase === undefined ? null : { id: p.phaseId!, name: phase },
      who: hasNames ? p.who : null,
      quote: p.quote,
      second: p.second,
      speaker: saidBy(p),
      droppedSecond: p.droppedSecond,
      maySuggest: await rights.take(p),
      result: results.get(p.id) ?? null,
      problem: p.state === 'open' && p.documentId === null && isDecision(p.kind) && p.kind !== 'page' && phase === undefined ? 'page_gone' : p.documentId !== null && !page && p.state !== 'done' ? 'page_gone' : p.problem,
      doneBy: p.state === 'done' ? person(p.doneBy, p.doneByName) : null,
      asked: askedOf(p),
      why: inDepth ? p.why : null,
      isOutside: isOutside(p),
      criteria: [],
      questions: (questions.get(p.id) ?? []).slice(0, MEETING_LIMITS.questions).map(questionShown),
      cases: inDepth ? casesOf(p, casesJobs, isComing) : null,
    })
  }
  const decisions = new Map(shown.map((p) => [p.id, p]))
  for (const c of criteria) {
    const decision = decisions.get(c.decisionId!)
    if (!decision || decision.criteria.length >= MEETING_LIMITS.criteria) continue
    const page = c.documentId === null ? undefined : pages.get(c.documentId)
    decision.criteria.push({
      id: c.id,
      kind: c.kind as 'add' | 'change' | 'remove',
      state: c.state,
      ticked: c.ticked,
      place: placeOf(c, page, undefined),
      isOutside: isOutside(c),
      was: page && c.was !== null ? cut(c.was, MEETING_LIMITS.textChars) : null,
      text: c.text,
      case: c.caseId,
      quote: c.quote,
      second: c.second,
      speaker: saidBy(c),
      questionId: c.questionId,
      maySuggest: c.documentId === null ? decision.maySuggest : await rights.take(c),
      result: results.get(c.id) ?? null,
      problem: c.documentId !== null && !page && c.state !== 'done' ? 'page_gone' : problemOfCriterion(c, decision.result),
      doneBy: c.state === 'done' ? person(c.doneBy, c.doneByName) : null,
      asked: askedOf(c),
    })
  }

  return {
    fileId,
    ...base,
    price: null,
    mayTake: mayRead || shown.some((p) => p.maySuggest),
    points: shown,
    pages: [...texts.values()].map((p) => ({ documentId: p.documentId, criteria: p.statements.filter((s) => !s.isHeading).length })),
    mayAsk: inDepth && env.questions.isOn({ orgId: asked.orgId, userId: actor.userId }) && (await rights.inProject('document.edit')),
    reading: {
      id: reading.id,
      state,
      parts: reading.parts,
      partsRead: reading.partsRead,
      untilSecond: reading.untilSecond,
      ofSecond: reading.ofSecond,
      isCut: reading.isCut,
      leftOut: reading.leftOut,
      isOld,
      jobId: reading.jobId,
      startedAt: reading.startedAt.toISOString(),
      startedBy: person(reading.startedBy, reading.startedByName),
      problem: state === 'stopped' ? problemOf(reading, job) : null,
    },
  }

  function placeOf(p: PointRow, page: Page | undefined, phase: string | undefined): MeetingPoint['place'] {
    if (!isDecision(p.kind)) return null
    if (page) return { type: 'page', documentId: page.documentId, kind: page.kind, specSlug: page.specSlug, name: page.name, title: page.title, folder: page.folder, at: p.at }
    if (p.documentId !== null) return null
    if (p.kind !== 'page') return phase === undefined ? null : { type: 'phase', phaseId: p.phaseId!, name: phase }
    const { names, there } = knownPath(folders, p.folder)
    return { type: 'new', title: p.title ?? '', folder: names, foldersThere: there }
  }
}

export const readMeeting = (env: MeetingsEnv, asked: Asked): Promise<MeetingPoints> => env.db.withOrg(asked.orgId, (tx) => see(tx, env, asked), about(asked, 'read'))

/** Has an agent read the file, or goes on where that stopped. */
export async function haveRead(env: MeetingsEnv, asked: Asked, again: boolean): Promise<MeetingPoints> {
  const { orgId, projectId, fileId, actor } = asked
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const { isPrivate } = await opened(tx, asked)
      if (isPrivate) throw new ApiError('conflict', 'Only you can open this file. Publish it to the project first.', { details: { reason: 'private' } })
      await startReading(env, tx, projectId, fileId, actor, again)
    },
    about(asked, 'start'),
  )
  return readMeeting(env, asked)
}

/** KNW-6: a meeting came by itself, and its person has the button. `later`: something that passes stands in the way. */
export async function readArrived(env: MeetingsEnv, { userId, ...at }: Omit<Asked, 'actor'> & { userId: string }): Promise<'started' | 'refused' | 'later'> {
  if (!env.flagEnabled({ orgId: at.orgId, userId })) return 'refused'
  try {
    await haveRead(env, { ...at, actor: { userId, source: 'person' } }, false)
    return 'started'
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    env.logger.info('A meeting that came by itself was not read', { event: 'specs.meetings.arrived_not_read', org_id: at.orgId, file_id: at.fileId, code: err.code })
    return PASSES.has(err.code) ? 'later' : 'refused'
  }
}
/** The day's limits, and too much at a time. */
const PASSES: ReadonlySet<string> = new Set(['rate_limited', 'limit_reached', 'quota_exceeded'])

// ── ticks and places ────────────────────────────────────────────────────────

const foundOf = ({ kind, documentId, at, title, folder, was }: PointRow): FoundPlace => ({ kind, documentId, at, title, folder, was })

/** The point at the place that a person chose; at the one the agent named, it is again what the agent found. */
function movedTo(point: PointRow, place: NonNullable<UpdateMeetingPointBody['place']>): Partial<PointRow> {
  const found = point.found ?? foundOf(point)
  const isAsFound = place.type === 'page' ? place.documentId === found.documentId : found.documentId === null && found.kind === 'page' && found.title === place.title && found.folder.join('\n') === place.folder.join('\n')
  const open = { state: 'open' as const, problem: null, askedUserId: null, askedBy: null, askedAt: null, ticked: true }
  if (isAsFound) return { ...open, ...found, found: null }
  // elsewhere there is nothing that it would change: it is something new there
  if (place.type === 'page') return { ...open, kind: 'add', documentId: place.documentId, at: null, title: null, folder: [], was: null, found }
  return { ...open, kind: 'page', documentId: null, at: null, title: place.title, folder: place.folder, was: null, found }
}

export async function changePoint(env: MeetingsEnv, asked: Asked, pointId: string, { ticked, place }: UpdateMeetingPointBody): Promise<MeetingPoints> {
  const { projectId, fileId } = asked
  return env.db.withOrg(
    asked.orgId,
    async (tx) => {
      const { mayTake, points } = await see(tx, env, asked)
      if (!points.some((p) => p.id === pointId || p.criteria.some((c) => c.id === pointId))) throw new ApiError('not_found')
      if (!mayTake) throw new ApiError('forbidden')
      const point = await holdPoint(tx, projectId, fileId, pointId)
      if (!point) throw new ApiError('not_found')
      if (point.state !== 'open' && point.state !== 'asked') throw new ApiError('conflict', 'Somebody suggested this already.', { details: { reason: 'point_taken' } })
      if (place) {
        // what is taken out of a page is taken out nowhere else, what was only said has no place, and a criterion goes with its decision
        if (!isDecision(point.kind) || point.decisionId !== null || point.kind === 'remove' || (point.kind === 'page' && point.documentId !== null)) throw new ApiError('conflict', 'This has no other place.', { details: { reason: 'no_other_place' } })
        if (place.type === 'page' && !(await pagesByIds(tx, projectId, [place.documentId])).has(place.documentId)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.place.documentId', message: 'must be a page of this project' }] })
      }
      await updatePoint(tx, point, { ...(place ? movedTo(point, place) : {}), ...(ticked === undefined ? {} : { ticked }) })
      return see(tx, env, asked)
    },
    about(asked, 'change'),
  )
}
