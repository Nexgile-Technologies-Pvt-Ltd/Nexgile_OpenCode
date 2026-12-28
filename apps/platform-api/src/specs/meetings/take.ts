/**
 * KNW-4: a press takes what a meeting decided into the project (docs/specs/knowledge.md#what-a-meeting-decided).
 *
 * - **Nothing changes by itself.** A decision becomes a suggestion in the name of who pressed, with the words of the meeting as its source;
 *   one that says the opposite of the page becomes a comment with both places (RVW-1); a new page is a draft with its title, and what it
 *   says is a suggestion in it. A time goes into the note of the phase, and never into a statement.
 * - **One point, one result.** A point is held while something is made of it, and a suggestion has the id of its point: of two presses at
 *   once the second finds what the first made, and one that broke off is gone on with.
 * - **Only as the page stands.** The change is made in the live document, where its statement still has the words the meeting was read
 *   against (`edits.ts`). A point that cannot be written says why, and the others go in.
 * - Where the person may not suggest, somebody who may is asked: who had the meeting read, who looks after the page, else who manages the
 *   project. They must be able to open the file, and find the point there.
 */
import type { OrgTx } from '@nexgile/db'
import { VIEW_LIMITS, WORK_ITEM_LIMITS, type CommentAnchor, type MeetingPointProblem, type MeetingPoints } from '@nexgile/platform-client'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { isStableRequirementId } from '@nexgile/spec-model/requirement-ids'
import { starterTitleOnly } from '@nexgile/spec-model/starter-documents'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { nearlySame, namedSpecs } from '../agent-chat/new-change.ts'
import { projectPeople } from '../approvals.ts'
import type { SpecsProjectRef } from '../authz.ts'
import { createThread, type CommentActor } from '../comments.ts'
import { placeAtPath } from '../folders/for-agent.ts'
import { FOLDERS_FLAG } from '../folders/service.ts'
import { checkSourceTarget, SourceRefused, type SuggestedSources } from '../requirement-sources.ts'
import { allocateRuleIds } from '../rule-ids.ts'
import { languageOfDocument } from '../shared-requirements/suggest.ts'
import { ownerOf } from '../source-changes/rows.ts'
import { createSpec } from '../store.ts'
import { createWrittenSuggestion, type SuggestionActor } from '../suggestions.ts'
import { projectWritingStandard } from '../templates.ts'
import { createWorkItem } from '../work-items/service.ts'
import { listPhases, updatePhase } from '../work-items/views.ts'
import { pageEdit, rangeOfStatement, type PageStyle } from './edits.ts'
import type { MeetingsEnv } from './env.ts'
import { pageNamed, pageText, type PageText } from './places.ts'
import { about, opened, readMeeting, Rights, see, type Asked } from './service.ts'
import { holdPoint, readingOf, updatePoint, type PointRow } from './store.ts'

/** What was made of a point; or why nothing was. */
type Made = Pick<PointRow, 'resultType' | 'resultId'>
class NotTaken extends Error {
  constructor(readonly problem: MeetingPointProblem) {
    super(problem)
  }
}

/** What a refusal of the document or the project says of the point. */
const PROBLEMS: Readonly<Record<string, MeetingPointProblem>> = { limit_reached: 'full', personal_data_refused: 'personal_data', not_found: 'page_gone', forbidden: 'not_allowed', source_refused: 'words_gone' }
const problemIn = (err: unknown): MeetingPointProblem | null => (err instanceof NotTaken ? err.problem : err instanceof ApiError && err.code !== 'unavailable' ? (PROBLEMS[err.code] ?? 'failed') : null)

/** `page_made`: the new page is there, and what it says comes next. `asks`: the person may not, so somebody else is asked. */
type Step = 'taken' | 'page_made' | 'asks' | 'gone'

/** One press for one project: what it needs to know besides the point. */
interface Press {
  env: MeetingsEnv
  asked: Asked
  jobId: string | null
}

const byAgent = ({ asked: { actor }, jobId }: Press): SuggestionActor & CommentActor => ({
  ...actor,
  source: 'agent',
  ...(jobId ? { sourceRef: `agent-job:${jobId}` } : {}),
  sourceDetails: { ...(jobId ? { agentRunId: jobId } : {}), meeting: true },
})

/** The points become suggestions, comments, new pages and work items; what the person may not do goes to somebody who may. */
export async function takePoints(env: MeetingsEnv, asked: Asked, ids: readonly string[]): Promise<MeetingPoints> {
  const { orgId } = asked
  const { inOrder, jobId } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const { mayTake, points, reading } = await see(tx, env, asked)
      const wanted = points.filter((p) => ids.includes(p.id))
      if (!reading || wanted.length === 0) throw new ApiError('not_found')
      if (!mayTake) throw new ApiError('forbidden')
      return { inOrder: wanted.map((p) => p.id), jobId: reading.jobId }
    },
    about(asked, 'take'),
  )
  const press = { env, asked, jobId }
  const toAsk: string[] = []
  for (const id of inOrder) if ((await takePoint(press, id)) === 'asks') toAsk.push(id)
  if (toAsk.length > 0) await askAbout(press, toAsk)
  return readMeeting(env, asked)
}

async function takePoint(press: Press, id: string): Promise<Step> {
  const { env, asked } = press
  // a new page: once for the page, once for what it says; one that another press made meanwhile is found the next time
  for (let turn = 0; ; turn++) {
    try {
      const step = await env.db.withOrg(asked.orgId, (tx) => takeHeld(press, tx, id), about(asked, 'point'))
      if (step !== 'page_made') return step
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict' && turn < 2) continue
      const problem = problemIn(err)
      if (problem === null) throw err
      if (problem === 'failed') env.logger.warn('What a meeting decided could not be written', { event: 'specs.meetings.not_written', org_id: asked.orgId, point_id: id, code: err instanceof ApiError ? err.code : 'unknown' })
      await env.db.withOrg(
        asked.orgId,
        async (tx) => {
          const point = await holdPoint(tx, asked.projectId, asked.fileId, id)
          if (point && point.state !== 'done') await updatePoint(tx, point, { problem })
        },
        about(asked, 'problem'),
      )
      return 'gone'
    }
  }
}

/** What becomes of a point, while its row is held. What is written in the live document is written in transactions of its own. */
async function takeHeld(press: Press, tx: OrgTx, id: string): Promise<Step> {
  const { env, asked } = press
  const { actor, projectId, fileId } = asked
  const { project } = await opened(tx, asked)
  const point = await holdPoint(tx, projectId, fileId, id)
  if (!point || (point.state !== 'open' && point.state !== 'asked') || point.kind === 'discussed') return 'gone'
  const rights = new Rights(tx, actor.userId, project)
  if (!(await rights.take(point))) return 'asks'

  if (point.kind === 'page' && point.documentId === null) {
    await updatePoint(tx, point, await pageFor(press, tx, point))
    return 'page_made'
  }
  const made = point.kind === 'todo' ? await itemFor(press, tx, point) : await decisionFor(press, tx, rights, point)
  await updatePoint(tx, point, { ...made, state: 'done', problem: null, doneBy: actor.userId, doneAt: new Date(env.now()) })
  return 'taken'
}

const saidAt = (point: PointRow) => (point.second === null ? '' : ` (at ${clockOf(point.second)})`)

/** Something to do, as an item of the project's plan. */
async function itemFor({ env, asked: { actor, projectId }, jobId }: Press, tx: OrgTx, point: PointRow): Promise<Made> {
  const title = Array.from(point.text || point.short).slice(0, WORK_ITEM_LIMITS.titleChars).join('')
  const item = await createWorkItem(tx, env.work, actor, projectId, { title }, jobId ? { sourceRef: `agent-job:${jobId}` } : {})
  return { resultType: 'work_item', resultId: item.id }
}

/** The place of a point that needs a new page: the page, just made with nothing but its title, or the one that has this name by now. */
async function pageFor({ env, asked: { actor, orgId, projectId } }: Press, tx: OrgTx, point: PointRow): Promise<Partial<PointRow>> {
  const title = point.title!
  const there = (await pageNamed(tx, projectId, title)) ?? (await pageNamed(tx, projectId, nearlySame(await namedSpecs(tx, projectId), title)?.title ?? title))
  if (there) return { kind: 'add', documentId: there.documentId, title: null, folder: [] }
  const { language } = await projectWritingStandard(tx, projectId)
  // as in the dialog of a new spec: the project's one repository is the one that it is for
  const code = await tx.named('specs.meetings.repository')<{ id: string }>`
    select c.id from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and r.provider <> 'import' limit 2`
  const { spec, documents } = await createSpec(tx, env.specs, actor, projectId, {
    name: title,
    type: 'feature',
    ...(code.length === 1 ? { repositoryId: code[0]!.id } : {}),
    markdown: { requirements: starterTitleOnly('requirements', title, 'feature', language) },
  })
  if (point.folder.length > 0 && env.switchOn(FOLDERS_FLAG, { orgId, userId: actor.userId })) await placeAtPath(tx, env.specs, actor, projectId, point.folder, { kind: 'spec', id: spec.id })
  return { documentId: (documents.find((d) => d.kind === 'requirements') ?? documents[0]!).id }
}

/** A decision: what a page says about it, and when it counts. */
async function decisionFor(press: Press, tx: OrgTx, rights: Rights, point: PointRow): Promise<Made> {
  const { projectId } = press.asked
  const page = point.documentId === null ? null : await pageText(tx, projectId, point.documentId)
  if (point.documentId !== null && !page) throw new NotTaken('page_gone')
  // a change takes a statement out with an empty text
  const says = point.text !== '' || point.kind === 'remove'
  const made = page && says ? (point.kind === 'against' ? await contradictionOn(press, page, point) : await suggestionIn(press, tx, page, point)) : null
  const time = point.notBefore === null ? null : await noteTime(press, tx, rights, page, point)
  if (point.kind === 'page') return { resultType: 'page', resultId: page!.documentId }
  const result = made ?? time
  if (!result) throw new NotTaken('page_gone')
  return result
}

/** The words of the meeting as the source of what is suggested; without the switch for sources there is none. */
async function sourceFor({ env, asked }: Press, tx: OrgTx, point: PointRow) {
  const { orgId, projectId, fileId, actor } = asked
  if (!env.switchOn('specs.requirement_sources', { orgId, userId: actor.userId })) return null
  const target = { kind: 'knowledge' as const, fileId, quote: point.quote }
  const reader = { userId: actor.userId }
  if (point.heading === null) return checkSourceTarget(tx, reader, projectId, target)
  // the same words may be said twice: those under the heading are meant, which has another name in it once a voice was named
  return checkSourceTarget(tx, reader, projectId, { ...target, section: point.heading }).catch((err: unknown) => {
    if (!(err instanceof SourceRefused)) throw err
    return checkSourceTarget(tx, reader, projectId, target)
  })
}

async function suggestionIn(press: Press, tx: OrgTx, page: PageText, point: PointRow): Promise<Made> {
  const { env, asked } = press
  const { orgId, projectId, actor } = asked
  const result = { resultType: 'suggestion' as const, resultId: point.id }
  // a press that broke off after the suggestion was made
  const before = await tx.named('specs.meetings.made_before')`select 1 from spec_suggestions where org_id = ${tx.orgId} and id = ${point.id}`
  if (before.length > 0) return result
  const checked = await sourceFor(press, tx, point)
  const standard = await projectWritingStandard(tx, projectId)
  const isNew = point.kind === 'add' || point.kind === 'page'
  const ruleId = isNew && page.kind === 'feature' ? await newRuleId(press, page) : null

  let why: MeetingPointProblem | null = null
  const sources: { items: Array<SuggestedSources['items'][number]>; strict: boolean } = { items: [], strict: false }
  const change = { kind: isNew ? ('add' as const) : (point.kind as 'change' | 'remove'), at: point.at, was: point.was, text: point.text, title: point.short }
  const made = await createWrittenSuggestion(env.suggestions, byAgent(press), orgId, page.documentId, {
    id: point.id,
    write: (live, adapter, kind) => {
      const style: PageStyle = { requirementIds: standard.requirementIds, language: languageOfDocument(adapter.toMarkdown(live, kind), standard.language), ruleId }
      const edit = pageEdit(live, adapter, kind, change, style)
      if (typeof edit === 'string') {
        why = edit
        return () => false
      }
      // a rule without an id of its own is no place that a source can name
      if (checked && edit.source && !edit.source.anchor.startsWith('#')) sources.items = [{ anchor: edit.source.anchor, anchorText: edit.source.text, checked }]
      return edit.write
    },
    // what is taken out keeps no source: the note says where it was decided, without the name of the file, which not everybody may open
    ...(point.kind === 'remove' || (page.kind === 'feature' && ruleId === null && (isNew || point.at?.startsWith('#'))) ? { note: `Decided in a meeting${saidAt(point)}.` } : {}),
    sources,
  })
  if ('skipped' in made) throw new NotTaken(why ?? 'changed')
  return result

  async function newRuleId(p: Press, doc: PageText): Promise<string | null> {
    if (!env.switchOn('specs.rule_evidence', { orgId, userId: actor.userId })) return null
    const ids = ruleIdsOf(doc.markdown)
    // a page that numbers its rules gets a number here too
    if (!ids.some(isStableRequirementId)) return null
    const [id] = await p.env.db.withOrg(orgId, (own) => allocateRuleIds(own, { projectId, title: doc.title, documentId: doc.documentId }, ids, 1), about(p.asked, 'rule_id'))
    return id ?? null
  }
}

/** Both cannot hold: a comment on the statement with the words of the meeting beside it, and the change as an offer that a person takes or not. */
async function contradictionOn(press: Press, page: PageText, point: PointRow): Promise<Made> {
  const { env, asked } = press
  const anchor = await env.readLive(asked.orgId, page.documentId, ({ doc, adapter, kind }) => {
    const at = rangeOfStatement(doc, adapter, kind, point.at, point.was)
    return at && adapter.anchorAt(doc, kind, at.from, at.to)
  })
  if (!anchor) throw new NotTaken('changed')
  const thread = await createThread(env.comments, byAgent(press), asked.orgId, page.documentId, {
    anchor: { type: 'range', start: anchor.start, end: anchor.end, quote: anchor.quote } as CommentAnchor,
    body: `A meeting decided something else${saidAt(point)}: ${point.text}`,
    kind: 'contradicts',
    offer: { change: 'replace', text: point.text, label: 'Take what was decided' },
    other: { type: 'file', fileId: asked.fileId, quote: point.quote },
    unlessSame: true,
  })
  return { resultType: 'comment', resultId: thread.id }
}

/** "Not before February": a line in the note of its phase; without a phase, or a right to it, a comment on the page. */
async function noteTime(press: Press, tx: OrgTx, rights: Rights, page: PageText | null, point: PointRow): Promise<Made | null> {
  const { env, asked } = press
  const line = `${page ? `${page.title}: ` : ''}${point.notBefore} (${point.second === null ? 'from a meeting' : `from a meeting, at ${clockOf(point.second)}`})`
  const phase = point.phaseId !== null && (await rights.inProject('workItem.write')) ? (await listPhases(tx, asked.projectId)).find((p) => p.id === point.phaseId) : undefined
  if (phase) {
    const lines = phase.note ? phase.note.split('\n') : []
    const note = [...lines, ...(lines.includes(line) ? [] : [line])].join('\n')
    if (note.length <= VIEW_LIMITS.phaseNoteChars) {
      await updatePhase(tx, env.work, asked.actor, phase.id, { note })
      return { resultType: 'phase', resultId: phase.id }
    }
    if (!page) throw new NotTaken('full')
  }
  if (!page) return null
  const thread = await createThread(env.comments, byAgent(press), asked.orgId, page.documentId, { anchor: { type: 'document' }, body: `Decided in a meeting${saidAt(point)}: ${point.notBefore}` })
  return { resultType: 'comment', resultId: thread.id }
}

// ── who may not, asks ───────────────────────────────────────────────────────

/** Somebody who may do it and can open the file: whoever was asked already, who had the meeting read, who looks after the page, who made the project, who manages it. */
async function whoMay(tx: OrgTx, project: SpecsProjectRef, asked: Asked, reader: string | null, point: PointRow, known: Map<string, Rights>): Promise<string | null> {
  const [who] = point.documentId === null ? [] : await tx.named('specs.meetings.owner')<{ owner: string | null }>`
    select ${ownerOf(tx)} as owner from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id where d.org_id = ${tx.orgId} and d.id = ${point.documentId}`
  const [made] = await tx.named('specs.meetings.creator')<{ by: string | null }>`select created_by as by from spec_projects where org_id = ${tx.orgId} and id = ${asked.projectId}`
  const people = await projectPeople(tx, asked.projectId)
  const inProject = new Set(people.map((p) => p.userId))
  const having = (...roles: string[]) => people.filter((p) => roles.includes(p.role)).map((p) => p.userId)
  for (const userId of new Set([point.askedUserId, reader, who?.owner, made?.by, ...having('owner', 'admin'), ...having('editor', 'commenter')])) {
    if (!userId || userId === asked.actor.userId || !inProject.has(userId)) continue
    const rights = known.get(userId) ?? new Rights(tx, userId, project)
    known.set(userId, rights)
    if ((await rights.take(point)) && (await readableKnowledgeFiles(tx, userId, [asked.fileId], { inProject: asked.projectId })).has(asked.fileId)) return userId
  }
  return null
}

async function askAbout({ env, asked }: Press, ids: readonly string[]): Promise<void> {
  const { orgId, projectId, fileId, actor } = asked
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const { project } = await opened(tx, asked)
      const reading = await readingOf(tx, projectId, fileId)
      const rights = new Map<string, Rights>()
      const news = new Map<string, string[]>()
      for (const id of ids) {
        const point = await holdPoint(tx, projectId, fileId, id)
        if (!point || (point.state !== 'open' && point.state !== 'asked')) continue
        const who = await whoMay(tx, project, asked, reading?.startedBy ?? null, point, rights)
        // whoever was asked and still may hears of it once
        if (who !== null && who === point.askedUserId) continue
        await updatePoint(tx, point, who ? { state: 'asked', problem: null, askedUserId: who, askedBy: actor.userId, askedAt: new Date(env.now()) } : { state: 'open', problem: 'not_allowed', askedUserId: null, askedBy: null, askedAt: null })
        if (who) news.set(who, [...(news.get(who) ?? []), id])
      }
      if (news.size === 0) return
      const [names] = await tx.named('specs.meetings.asking')<{ key: string; name: string | null }>`
        select p.key, (select left(display_name, 200) from users where id = ${actor.userId}) as name from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
      for (const [userId, points] of news) {
        await env.notifier.notify(tx, {
          type: 'specs.meeting.asked',
          orgId,
          recipients: [userId],
          actorId: actor.userId,
          dedupeKey: `meeting-asked:${points[0]}:${userId}`,
          payload: { projectId, projectKey: names!.key, fileId, count: points.length, actorName: names!.name },
        })
      }
    },
    about(asked, 'ask'),
  )
}
