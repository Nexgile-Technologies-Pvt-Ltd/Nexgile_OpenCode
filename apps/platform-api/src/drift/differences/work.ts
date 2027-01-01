/**
 * DFT-4: what follows from an answer (docs/specs/drift-checks.md, "What follows from an answer"), in the transaction of the answer:
 *
 * - **The code is wrong**: a bug with everything in it (bug.ts), for the author of the pull request when they are of the project, and
 *   the draft of a test for the criterion that is right. The bug of an earlier answer is taken up again as long as nobody finished it;
 *   and one mistake of the code has one bug: what another answer or a decision made for these lines is joined (same-lines.ts).
 *   A bug changes no document: where another text of the difference says the old thing too, the agent suggests its change as below.
 * - **A text is wrong**: an agent job that suggests what the documents have to say (changes.ts). Where none can be started, the
 *   answer stays, the difference says why, and its page lists the documents for a person.
 *
 * Neither changes a document or the code. Nothing starts before the pull request is merged; then it does, for whoever answered
 * (settle.ts). An answer that is taken back takes its work back as far as nobody started on it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { DIFFERENCE_LIMITS, WORK_ITEM_LIMITS, type DifferencePlan } from '@nexgile/platform-client'
import { documentLanguage } from '@nexgile/spec-model/ears-languages'
import { sourceAnchorsOf, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { AppDeps } from '../../http/deps.ts'
import { isReadByPerson } from '../../modules/git/git-settings.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import { lockOrgAgentJobs } from '../../specs/agent-jobs/limits.ts'
import { approvalsEnv, type ApprovalsEnv } from '../../specs/approvals.ts'
import { configuredAgentJobsEnv, createAgentJobWith, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import { effectiveAccess, findLiveProject, projectPeople, type ProjectPerson } from '../../specs/authz.ts'
import { byAccount } from '../../specs/code-owners/service.ts'
import { pointDocuments } from '../../specs/open-points/store.ts'
import { filePage, pullRequestPage } from '../../specs/repo-sync/host-pages.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { suggestionsEnv, type SuggestionsEnv } from '../../specs/suggestions.ts'
import { readItem, keyOf, type WorkItemRow } from '../../specs/work-items/records.ts'
import { addComment, cancelWorkItem, createWorkItem, restoreWorkItem, updateWorkItem, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { whoMayStart } from '../../feedback/answers.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { testsJobEnv } from '../../testing/routes.ts'
import { linkBugWorkItem, lockBugs, unlinkBugWorkItem } from '../../testing/bugs.ts'
import { createTestCase, deleteTestCase, lockNewCases, type TestsEnv } from '../../testing/service.ts'
import { differenceUrl } from './address.ts'
import { bugAcceptance, bugAgain, bugAlso, bugPurpose, bugTitle, draftTest, type BugInput, type BugText } from './bug.ts'
import { differencesEnv, type DifferencesEnv } from './env.ts'
import { askToWithdraw } from './queue.ts'
import { readersOfLess, repositoriesOf } from './repositories.ts'
import { itemsForBug, mistakeOf, onSameLines } from './same-lines.ts'
import { otherPlacesOf, rightPlaceOf } from './sides.ts'
import { problemCode } from './states.ts'
import { asksOf, placesOf, readDifference, type DifferenceRow, type PlaceRow } from './store.ts'
import { whoFits } from './who.ts'

export const DIFFERENCE_CHANGES_KIND = 'difference_changes'

/** Whom a request to start the coding agent goes to at once. */
const ASKED_AT_MOST = 5

export interface DifferenceWorkEnv extends DifferencesEnv {
  workItems: WorkItemsContext
  tests: TestsEnv
  testsOn: (orgId: string, userId: string) => boolean
  /** Null where no agent job can be made (no agent is set up in this process). */
  agentJobs: () => AgentJobsEnv | null
  suggestions: SuggestionsEnv
  approvals: ApprovalsEnv
  notifier: SpecsNotifier
  /** For whom the coding agent runs in the cloud. */
  runsOn: (orgId: string) => (userId: string) => boolean
  publicUrl: string
}

export function differenceWorkEnv(deps: AppDeps): DifferenceWorkEnv {
  const tests = testsJobEnv(deps)
  return {
    ...differencesEnv(deps),
    workItems: {
      audit: deps.auditSink,
      now: deps.now,
      onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }),
      onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
      logger: deps.logger,
      notifier: createSpecsNotifier(deps.notifier),
    },
    tests,
    testsOn: (orgId, userId) => deps.flags.isEnabled('specs.tests', { orgId, userId }),
    agentJobs: configuredAgentJobsEnv,
    suggestions: suggestionsEnv(deps),
    approvals: approvalsEnv(deps),
    runsOn: (orgId) => (userId) => deps.flags.isEnabled('specs.run_in_cloud', { orgId, userId }),
    publicUrl: deps.config.publicUrl,
  }
}

// ---- what is known of a difference ----

interface Known {
  row: DifferenceRow
  places: PlaceRow[]
  right: PlaceRow | null
  documents: Awaited<ReturnType<typeof pointDocuments>>
}

export async function knownOf(tx: OrgTx, row: DifferenceRow, as: { state: 'code_wrong' | 'text_wrong'; rightPosition: number | null } = { state: row.state as 'code_wrong', rightPosition: row.rightPosition }): Promise<Known> {
  const places = (await placesOf(tx, [row.id])).get(row.id) ?? []
  return { row, places, right: rightPlaceOf(as, places), documents: await pointDocuments(tx, places.flatMap((p) => p.documentId ?? [])) }
}

const DOCUMENT_WORDS: Readonly<Record<string, string>> = { requirements: 'the requirements', bugfix: 'the bug report', design: 'the design', tasks: 'the tasks' }

/** `AC-014.1 in the requirements of Saved basket`, `the part “Cleaning up” in the design of Saved basket`. */
export function placeInWords(place: Pick<PlaceRow, 'documentId' | 'anchor' | 'anchorText'>, documents: Known['documents']): string {
  const document = place.documentId ? documents.get(place.documentId) : undefined
  const at = !place.anchor ? null : place.anchor.startsWith('#') ? `the part “${(place.anchorText ?? place.anchor.slice(1)).trim()}”` : writtenAnchorId(place.anchor).id
  const words = !document ? 'a document' : document.specTitle ? `${DOCUMENT_WORDS[document.kind] ?? document.title} of ${document.specTitle}` : document.title
  return (at ? `${at} in ${words}` : words).replace(/\s+/g, ' ')
}

interface Criterion {
  specId: string
  specSlug: string
  id: string
  text: string
  language: ReturnType<typeof documentLanguage>['language']
}

/** The criterion that is right, when it is one that work items and tests can name. */
async function criterionOf(tx: OrgTx, k: Known): Promise<Criterion | null> {
  const { right } = k
  const document = right?.documentId ? k.documents.get(right.documentId) : undefined
  if (!right?.anchor || !document?.specId || !document.specSlug || (document.kind !== 'requirements' && document.kind !== 'bugfix')) return null
  const { id, nth } = writtenAnchorId(right.anchor)
  if (nth > 1 || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/.test(id)) return null
  const [text] = await tx.named('drift.differences.criterion_text')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${document.id} and deleted_at is null`
  const anchors = text ? sourceAnchorsOf(text.markdown, document.kind) : []
  const anchor = anchors.find((a) => a.id === right.anchor)
  if (!text || anchor?.kind !== 'criterion') return null
  return { specId: document.specId, specSlug: document.specSlug, id, text: right.says ?? anchor.text, language: documentLanguage(text.markdown, anchors.filter((a) => a.kind === 'criterion').map((a) => a.text)).language }
}

// ---- who gets it ----

/** The author of the pull request, when they linked their account and may have work items of the project. */
async function authorOf(tx: OrgTx, db: Db, row: Pick<DifferenceRow, 'prAuthor' | 'prRepositoryId'>, people: ReadonlyMap<string, ProjectPerson>): Promise<ProjectPerson | null> {
  if (!row.prAuthor || !row.prRepositoryId) return null
  const [repo] = await tx.named('drift.differences.author_host')<{ provider: string | null }>`select provider from repositories where org_id = ${tx.orgId} and id = ${row.prRepositoryId}`
  // an account of another host with the same name is somebody else
  if (repo?.provider !== 'github') return null
  const login = row.prAuthor.toLowerCase()
  const person = people.get((await byAccount(db, [login], new Map(people))).get(login) ?? '')
  return person?.actions.has('workItem.write') ? person : null
}

/** An Active test of the criterion: then nothing has to be drafted. */
async function hasActiveTest(tx: OrgTx, projectId: string, criterion: Pick<Criterion, 'specId' | 'id'>): Promise<boolean> {
  const [row] = await tx.named('drift.differences.active_test')<{ id: string }>`
    select c.id from test_case_criteria x join test_cases c on c.org_id = x.org_id and c.id = x.case_id
    where x.org_id = ${tx.orgId} and x.spec_id = ${criterion.specId} and x.criterion_id = ${criterion.id} and c.project_id = ${projectId} and c.status = 'active' and c.deleted_at is null limit 1`
  return row !== undefined
}

const isOpen = (item: WorkItemRow): boolean => item.status !== 'done' && item.status !== 'canceled'

/** The work item of an earlier answer, unless it is done. */
async function earlierItem(tx: OrgTx, row: Pick<DifferenceRow, 'madeItemId' | 'projectId'>): Promise<WorkItemRow | null> {
  const item = row.madeItemId ? await readItem(tx, row.madeItemId) : null
  return item && item.projectId === row.projectId && item.status !== 'done' ? item : null
}

/** One that was canceled is taken up again only when there is no other for these lines. */
const isWorkedOn = (earlier: WorkItemRow | null): earlier is WorkItemRow => earlier !== null && earlier.status !== 'canceled'

const byName = (a: ProjectPerson, b: ProjectPerson) => (a.name ?? '').localeCompare(b.name ?? '') || a.id.localeCompare(b.id)

/** Neither a guest nor somebody with a role on a part of the project: the agent works on the whole of it, on the organisation's account. */
async function isOfWholeProject(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return false
  const { areas, guest } = await effectiveAccess(tx, { userId }, project)
  return !areas && !guest
}

/** What the answers would do for this reader, for the page of one difference (`Difference.plan`). */
export async function planFor(tx: OrgTx, env: DifferenceWorkEnv, row: DifferenceRow, reader: { userId: string; mayStart: boolean }): Promise<z.input<typeof DifferencePlan>> {
  const project = await findLiveProject(tx, row.projectId)
  const people = project ? await projectPeople(tx, project) : new Map<string, ProjectPerson>()
  const known = await knownOf(tx, row, { state: 'code_wrong', rightPosition: null })
  const criterion = await criterionOf(tx, known)
  const earlier = await ownItem(tx, row)
  const author = await authorOf(tx, env.db, row, people)
  const writesTests = env.testsOn(tx.orgId, reader.userId) && (await mayOnTests(tx, reader.userId, row.projectId, 'tests.write'))
  const canDraft = criterion !== null && writesTests
  const there = await onSameLines(tx, row, mistakeOf(row, known.places, known.right))
  // as `makeBug` does it, for the answer that the first side is right
  const again = earlier && known.right && (isWorkedOn(earlier) || !there.item) ? await wordsAgain(tx, row, earlier, wordsOf(await bugOf(tx, env, { ...known, row }, known.right, criterion))) : null
  const joins = again ? null : there.item
  const hasTest = criterion !== null && (await hasActiveTest(tx, row.projectId, criterion))
  const runsOn = env.runsOn(tx.orgId)
  const start = reader.mayStart && runsOn(reader.userId) ? 'may' : (await whoMayStart(tx, { projectId: row.projectId, not: reader.userId, themeAssigneeId: null, itemId: null }, runsOn)).length > 0 ? 'ask' : 'off'
  const fits = await whoFits(tx, row.projectId, [row.id])
  // nobody who has it already, nor whoever gave it to somebody else
  const had = new Set([reader.userId, row.askedId, row.responsibleBy, ...((await asksOf(tx, [row.id])).get(row.id) ?? []).map((a) => a.userId)])
  const ask = [...fits.of.get(row.id)!.map((f) => f.userId), row.responsibleId, ...fits.admins].map((id) => (id && !had.has(id) ? fits.deciders.get(id) : undefined)).find((p) => p !== undefined)
  return {
    assignee: author ? { userId: author.id, name: author.name } : null,
    test: hasTest ? 'exists' : canDraft ? 'draft' : null,
    item: earlier && again ? { id: earlier.id, key: keyOf(earlier), title: earlier.title, status: earlier.status } : null,
    ...(joins ? { joins: { id: joins.id, key: keyOf(joins), title: joins.title, status: joins.status, difference: there.difference } } : {}),
    ...(there.bugs.length > 0 ? { bugs: there.bugs.slice(0, DIFFERENCE_LIMITS.places), plansBugs: writesTests } : {}),
    start,
    suggests: await isOfWholeProject(tx, reader.userId, row.projectId),
    ask: ask ? { userId: ask.id, name: ask.name } : null,
  }
}

// ---- the code is wrong ----

async function bugOf(tx: OrgTx, env: DifferenceWorkEnv, k: Known, right: PlaceRow, criterion: Criterion | null): Promise<BugInput> {
  const { row, places, documents } = k
  // a bug is read by everybody who sees its spec: also by those of a part and by guests, who see no code
  const less = await readersOfLess(tx, row.projectId)
  const isHidden = (await isReadByPerson(tx)) || less.parts || less.guests
  const code = otherPlacesOf(right, places, 'code')
  const repositories = await repositoriesOf(tx, row.projectId, [...code.flatMap((p) => p.repositoryId ?? []), ...(row.prRepositoryId ? [row.prRepositoryId] : [])])
  const [about] = await tx.named('drift.differences.bug_about')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${row.projectId}`
  const others = otherPlacesOf(right, places, 'text')
  const specOf = (p: PlaceRow) => documents.get(p.documentId ?? '')?.specId ?? null
  const shown = less.parts ? others.filter((p) => specOf(p) !== null && specOf(p) === specOf(right)) : others
  const text = (p: PlaceRow): BugText => ({ what: placeInWords(p, documents), says: p.says, value: p.value })
  const pr = row.prRepositoryId ? repositories.get(row.prRepositoryId) : undefined
  return {
    number: row.number,
    url: differenceUrl(env.publicUrl, about!.slug, about!.key, row.number),
    question: row.question,
    right: text(right),
    code: isHidden || code.length === 0
      ? null
      : code.map((p) => {
          const repo = p.repositoryId ? repositories.get(p.repositoryId) : undefined
          const at = { path: p.path!, commit: p.commit!, from: p.lineFrom!, to: p.lineTo! }
          return { repository: repo?.fullName ?? null, ...at, url: repo ? filePage(repo, at) : null, says: p.says, value: p.value }
        }),
    others: shown.map(text),
    hasMore: shown.length < others.length,
    pullRequest: row.prNumber === null ? null : { number: row.prNumber, url: pr ? pullRequestPage(pr, row.prNumber) : null, author: row.prAuthor, mergedAt: row.prMergedAt },
    reason: row.decideReason,
    criterion: criterion?.id ?? null,
  }
}

/** Whether somebody wrote something else into the item since it was made. What a new answer wrote into it is nobody's own. */
async function hasOwnWords(tx: OrgTx, itemId: string): Promise<boolean> {
  const [row] = await tx.named('drift.differences.item_words')<{ id: string }>`
    select id from work_item_events where org_id = ${tx.orgId} and item_id = ${itemId} and field in ('title', 'purpose', 'acceptance', 'outOfScope') and coalesce(source_ref, '') not like ${`${REF}%`} limit 1`
  return row !== undefined
}

/** What an item keeps of the difference: in its history, of the one it was made for; with a comment, of the one that wrote it. */
const REF = 'difference:'
const refOf = (differenceId: string): string => `${REF}${differenceId}`

/** Whether the item was made for this difference (`any`: or for another one). One that it only joined is somebody else's. */
async function isMadeFor(tx: OrgTx, item: Pick<WorkItemRow, 'id' | 'purpose'>, difference: Pick<DifferenceRow, 'id' | 'number'> | 'any'): Promise<boolean> {
  const [made] = await tx.named('drift.differences.item_made_for')<{ ref: string | null }>`
    select source_ref as ref from work_item_events where org_id = ${tx.orgId} and item_id = ${item.id} and field = 'created' order by at, id limit 1`
  // one from before this was kept: what it says ends with the way to its difference (`bugPurpose`)
  if (difference === 'any') return made?.ref ? made.ref.startsWith(REF) : /\/differences\/\d+\)/.test(item.purpose)
  return made?.ref ? made.ref === refOf(difference.id) : item.purpose.includes(`/differences/${difference.number})`)
}

/** The bug of an earlier answer that nobody finished, when it was made for this difference: one that it only joined is found again as long as it is about the same mistake. */
async function ownItem(tx: OrgTx, row: Pick<DifferenceRow, 'id' | 'number' | 'madeItemId' | 'projectId'>): Promise<WorkItemRow | null> {
  const item = await earlierItem(tx, row)
  return item && (await isMadeFor(tx, item, row)) ? item : null
}

/** The other differences whose answer waits for this item, by their numbers. */
async function othersOn(tx: OrgTx, itemId: string, differenceId: string): Promise<number[]> {
  const rows = await tx.named('drift.differences.others_on_item')<{ number: number }>`
    select number from drift_differences where org_id = ${tx.orgId} and work_item_id = ${itemId} and id <> ${differenceId} and state = 'code_wrong' order by number limit 20`
  return rows.map((r) => r.number)
}

/** Two people who answer two differences about one mistake at one moment make one bug: the second one sees what the first one made. */
const oneAtATime = (tx: OrgTx, projectId: string) => tx.named('drift.differences.bugs_lock')`select pg_advisory_xact_lock(hashtextextended(${`difference-bugs:${projectId}`}, 0))`

interface BugWords {
  title: string
  description: { purpose: string; acceptance: string[] }
}
const wordsOf = (bug: BugInput): BugWords => ({ title: bugTitle(bug), description: { purpose: bugPurpose(bug), acceptance: bugAcceptance(bug) } })
const saysTheSame = (item: Pick<WorkItemRow, 'title' | 'purpose' | 'acceptance'>, words: BugWords): boolean =>
  item.title === words.title && item.purpose === words.description.purpose && JSON.stringify(item.acceptance) === JSON.stringify(words.description.acceptance)

/**
 * What becomes of the words of an earlier answer's bug when it is taken up again: they are right already (`same`; since a push the code may
 * stand at another commit, and then they are not), they are brought up to date (`new`), or they are somebody's by now and stay (`own`). Null: it
 * says what another answer waits for, so this one needs a bug of its own.
 */
async function wordsAgain(tx: OrgTx, row: Pick<DifferenceRow, 'id'>, earlier: WorkItemRow, words: BugWords): Promise<'same' | 'new' | 'own' | null> {
  if (saysTheSame(earlier, words)) return 'same'
  if (await hasOwnWords(tx, earlier.id)) return 'own'
  return (await othersOn(tx, earlier.id, row.id)).length === 0 ? 'new' : null
}

/** A person said that the code is wrong today: of what is to be built it comes before what nobody waits for. Who has the bug may change it. */
const BUG_PRIORITY = 'high'

async function makeBug(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, row: DifferenceRow): Promise<void> {
  const known = await knownOf(tx, row)
  const { right } = known
  if (!right) return noWork(tx, row, NO_BUG.side)
  const criterion = await criterionOf(tx, known)
  const bug = await bugOf(tx, env, known, right, criterion)
  const words = wordsOf(bug)
  const project = await findLiveProject(tx, row.projectId)
  if (!project) throw new ApiError('not_found')
  const author = await authorOf(tx, env.db, row, await projectPeople(tx, project))
  const by = { ...actor, source: 'person' as const }

  await oneAtATime(tx, row.projectId)
  const there = await onSameLines(tx, row, mistakeOf(row, known.places, right))
  const hasTests = env.testsOn(tx.orgId, actor.userId) && (await mayOnTests(tx, actor.userId, row.projectId, 'tests.write'))
  if (hasTests) {
    // before the item's number, as by somebody who makes a work item of one of these bugs, and by whoever makes tests and then their items
    await lockBugs(tx, there.bugs.map((b) => b.id))
    if (criterion) await lockNewCases(tx, row.projectId)
  }
  const earlier = await ownItem(tx, row)
  const again = earlier && (isWorkedOn(earlier) || !there.item) ? await wordsAgain(tx, row, earlier, words) : null
  let item: WorkItemRow | null = null
  if (earlier && again) {
    const isBegun = earlier.status !== 'canceled'
    item = isBegun ? earlier : await restoreWorkItem(tx, env.workItems, by, earlier.id)
    if (again === 'new') item = await updateWorkItem(tx, env.workItems, by, earlier.id, words, { sourceRef: refOf(row.id) })
    if (isBegun || again === 'own') await say(tx, env, by, item, known, (isShort) => bugAgain(bug, again, isShort))
  } else if (there.item) item = await join(tx, env, by, there.item, known, bug, criterion)
  if (!item) {
    const specId = known.documents.get(right.documentId ?? '')?.specId ?? null
    item = await createWorkItem(tx, env.workItems, by, row.projectId, { ...words, type: 'bug', priority: BUG_PRIORITY, ...(specId ? { specId } : {}), ...(criterion ? { requirementIds: [criterion.id] } : {}), ...(author ? { assigneeId: author.id } : {}) } as never, { sourceRef: refOf(row.id) })
  }
  await tx.named('drift.differences.bug_made')`
    update drift_differences set work_item_id = ${item.id}, made_item_id = ${item.id}, changes_problem = null where org_id = ${tx.orgId} and id = ${row.id}`

  if (!hasTests) return
  for (const { id } of there.bugs) await planIn(tx, env, by, id, item)
  if (!criterion) return
  if ((await hasActiveTest(tx, row.projectId, criterion)) || (await draftedTests(tx, item.id, criterion)).length > 0) return
  const draft = draftTest({ number: bug.number, url: bug.url, question: bug.question, criterion, language: criterion.language })
  try {
    await createTestCase(tx, env.tests, by, row.projectId, { ...draft, status: 'draft', workItems: [keyOf(item)], criteria: [`${criterion.specSlug}:${criterion.id}`] })
  } catch (err) {
    // the project is full of tests: the bug is what was asked for (nothing was written yet when this is refused)
    if (!(err instanceof ApiError && err.code === 'limit_reached')) throw err
    env.logger.info('No test was drafted for a difference', { event: 'drift.differences.no_draft', org_id: tx.orgId, difference_id: row.id, error_code: err.code })
  }
}

/** Says in a comment what is right by this difference: in a few words where not everybody who reads the item may, or where a rule refuses the whole ones. */
async function say(tx: OrgTx, env: DifferenceWorkEnv, by: SpecsChangeActor, item: WorkItemRow, { row, right, documents }: Known, words: (isShort: boolean) => string): Promise<void> {
  // the item of another spec is read by people of parts and by guests who may not open this one's document
  const less = await readersOfLess(tx, item.projectId)
  const isElsewhere = item.specId === null || item.specId !== documents.get(right?.documentId ?? '')?.specId
  const isShort = isElsewhere && (less.parts || less.guests)
  if (!(await comment(tx, env, by, item.id, row.id, words(isShort))) && !isShort) await comment(tx, env, by, item.id, row.id, words(true))
}

/** Adds what this difference says to a work item that is there for the same lines: its words are somebody else's and stay. */
async function join(tx: OrgTx, env: DifferenceWorkEnv, by: SpecsChangeActor, item: WorkItemRow, known: Known, bug: BugInput, criterion: Criterion | null): Promise<WorkItemRow> {
  await say(tx, env, by, item, known, (isShort) => bugAlso(bug, isShort))
  const isNamed = !criterion || item.specId !== criterion.specId || item.requirementIds.includes(criterion.id) || item.requirementIds.length >= WORK_ITEM_LIMITS.requirementIds
  return isNamed ? item : updateWorkItem(tx, env.workItems, by, item.id, { requirementIds: [...item.requirementIds, criterion.id] })
}

/** Plans a bug in a work item, so that it is resolved with it. One that is planned in as many as it may be stays as it is. */
async function planIn(tx: OrgTx, env: DifferenceWorkEnv, by: SpecsChangeActor, bugId: string, item: WorkItemRow): Promise<void> {
  try {
    await linkBugWorkItem(tx, env.tests, by, bugId, { workItem: keyOf(item) }, false)
  } catch (err) {
    // refused before anything was written
    if (!(err instanceof ApiError && err.code === 'limit_reached')) throw err
  }
}

/** The other way round: a decision filed a bug for lines of which an answer said already that the code is wrong. */
export async function planBugOfDecision(tx: OrgTx, env: DifferenceWorkEnv, bug: { projectId: string; id: string; by: string | null }): Promise<number> {
  if (!bug.by || !env.testsOn(tx.orgId, bug.by) || !(await mayOnTests(tx, bug.by, bug.projectId, 'tests.write'))) return 0
  const items = await itemsForBug(tx, bug.projectId, bug.id)
  for (const item of items) await planIn(tx, env, { userId: bug.by, source: 'automation' }, bug.id, item)
  return items.length
}

/** A comment that nobody waits for: where it is refused (an item takes only so many), what it goes with is done all the same. Whether it is there. */
async function comment(tx: OrgTx, env: DifferenceWorkEnv, by: SpecsChangeActor, itemId: string, differenceId: string, body: string): Promise<boolean> {
  try {
    await addComment(tx, env.workItems, by, itemId, { body }, { sourceRef: refOf(differenceId) })
    return true
  } catch (err) {
    // refused before anything was written
    if (!(err instanceof ApiError) || err.status >= 500) throw err
    return false
  }
}

/** The drafts that belong to a bug, of one criterion or of all. `untouched`: only as they were made. */
async function draftedTests(tx: OrgTx, itemId: string, criterion: Pick<Criterion, 'id'> | null, untouched = false): Promise<string[]> {
  const rows = await tx.named('drift.differences.drafted_tests')<{ id: string }>`
    select c.id from test_case_work_items x join test_cases c on c.org_id = x.org_id and c.id = x.case_id
    where x.org_id = ${tx.orgId} and x.work_item_id = ${itemId} and c.status = 'draft' and c.deleted_at is null
      and (${criterion?.id ?? null}::text is null or exists (select 1 from test_case_criteria k where k.org_id = c.org_id and k.case_id = c.id and k.criterion_id = ${criterion?.id ?? null}))
      and (not ${untouched}::boolean or (c.version = 1 and not exists (select 1 from test_case_events e where e.org_id = c.org_id and e.case_id = c.id and e.field <> 'created')))
    order by c.number limit 20`
  return rows.map((r) => r.id)
}

/** Asks those who may start the coding agent on the bug, when the person who answered may not. */
export async function askSomebodyToStart(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, row: Pick<DifferenceRow, 'id' | 'projectId' | 'workItemId' | 'version'>): Promise<void> {
  const item = row.workItemId ? await readItem(tx, row.workItemId) : null
  if (!item || !isOpen(item)) return
  const may = await whoMayStart(tx, { projectId: row.projectId, not: actor.userId, themeAssigneeId: null, itemId: item.id }, env.runsOn(tx.orgId))
  const recipients = may.filter((r) => r.rank === may[0]!.rank).slice(0, ASKED_AT_MOST).map((r) => r.userId)
  if (recipients.length === 0) return
  const [person] = await tx.named('drift.differences.asker')<{ name: string | null }>`select left(display_name, 200) as name from users where id = ${actor.userId}`
  await env.notifier.notify(tx, {
    type: 'specs.work_item.start_asked',
    orgId: tx.orgId,
    recipients,
    actorId: actor.userId,
    payload: { projectId: row.projectId, projectKey: item.projectKey, itemKey: keyOf(item), actorName: person?.name ?? null },
    dedupeKey: `difference-start:${row.id}:${row.version}`,
  })
}

// ---- a text is wrong ----

/** Why an answer that the code is wrong led to no bug. Any other code of such an answer is about the documents beside it. */
export const NO_BUG = { side: 'no_right_side', left: 'decider_left' } as const
export const hasNoBug = (row: Pick<DifferenceRow, 'workItemId' | 'changesProblem'>): boolean => row.workItemId === null && (Object.values(NO_BUG) as string[]).includes(row.changesProblem ?? '')

/** The answer stays, and its page says why nothing follows by itself. */
export async function noWork(tx: OrgTx, row: Pick<DifferenceRow, 'id'>, problem: string): Promise<void> {
  await tx.named('drift.differences.no_work')`
    update drift_differences set changes_job_id = null, changes_problem = ${problemCode(problem)} where org_id = ${tx.orgId} and id = ${row.id}`
}

/**
 * One agent job for one or several differences of a project: a document that says two old things is changed once. Throws the refusals of an
 * agent job. `together`: a person answered them as a group, so those for which it suggests nothing are open again (changes.ts).
 */
export async function startChanges(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, rows: ReadonlyArray<Pick<DifferenceRow, 'id' | 'projectId'>>, opts: { together: boolean }): Promise<string> {
  const jobs = env.agentJobs()
  if (!jobs) throw new ApiError('feature_disabled')
  const job = await createAgentJobWith(jobs, tx, { projectId: rows[0]!.projectId, kind: DIFFERENCE_CHANGES_KIND, differences: rows.map((r) => r.id), ...(opts.together ? { together: true } : {}), requestedBy: actor.userId, source: 'person', ...(actor.meta ? { meta: actor.meta } : {}) })
  for (const row of rows) {
    await tx.named('drift.differences.changes_started')`
      update drift_differences set changes_job_id = ${job.id}, changes_problem = null, suggestion_ids = '{}' where org_id = ${tx.orgId} and id = ${row.id}`
  }
  return job.id
}

/** The same where the answer is kept when the agent cannot be asked: a person changes the documents, or tries again. The job's id. */
export async function suggestChanges(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, rows: ReadonlyArray<Pick<DifferenceRow, 'id' | 'projectId'>>, opts: { together: boolean }): Promise<string | null> {
  const without = async (problem: string) => {
    for (const row of rows) await noWork(tx, row, problem)
    return null
  }
  if (!(await isOfWholeProject(tx, actor.userId, rows[0]!.projectId))) return without('not_for_part')
  try {
    return await startChanges(tx, env, actor, rows, opts)
  } catch (err) {
    // refused before anything was written
    if (!(err instanceof ApiError) || err.status >= 500) throw err
    const reason = (err.details as { reason?: unknown } | undefined)?.reason
    return without(typeof reason === 'string' ? reason : err.code)
  }
}

// ---- both ----

/** Starts what follows from the answer that `row` has. The caller holds the row's lock, and counts its version up (`changed`). */
export async function startWork(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, differenceNumber: { projectId: string; number: number }): Promise<void> {
  const row = await readDifference(tx, differenceNumber.projectId, differenceNumber.number)
  if (!row || row.beforeMerge) return
  if (row.state === 'code_wrong') {
    const others = await hasOtherTexts(tx, row)
    // before the number of the bug's item, as by everybody who asks an agent for something in a project
    if (others) await lockOrgAgentJobs(tx)
    if (!row.workItemId) await makeBug(tx, env, actor, row)
    await askToWithdraw(tx, { differenceId: row.id })
    if (others) await suggestChanges(tx, env, actor, [row], { together: false })
    else if (row.workItemId && row.changesProblem) await tx.named('drift.differences.no_problem')`update drift_differences set changes_problem = null where org_id = ${tx.orgId} and id = ${row.id}`
  } else if (row.state === 'text_wrong') await suggestChanges(tx, env, actor, [row], { together: false })
}

/** The same for several that the code is wrong about: a bug for each, and one agent job for the documents that say the old thing too. */
export async function startBugs(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, rows: readonly DifferenceRow[]): Promise<string | null> {
  const [wrong, others]: [DifferenceRow[], DifferenceRow[]] = [[], []]
  for (const { projectId, number } of rows) {
    const row = await readDifference(tx, projectId, number)
    if (!row || row.beforeMerge || row.state !== 'code_wrong') continue
    wrong.push(row)
    if (await hasOtherTexts(tx, row)) others.push(row)
  }
  if (others.length > 0) await lockOrgAgentJobs(tx)
  for (const row of wrong) {
    if (!row.workItemId) await makeBug(tx, env, actor, row)
    await askToWithdraw(tx, { differenceId: row.id })
  }
  return others.length === 0 ? null : suggestChanges(tx, env, actor, others, { together: true })
}

/** Whether a text besides the right one says the old thing: a bug for the code changes no document. */
async function hasOtherTexts(tx: OrgTx, row: DifferenceRow): Promise<boolean> {
  const { right, places, documents } = await knownOf(tx, row)
  return right !== null && otherPlacesOf(right, places, 'text').some((p) => p.documentId !== null && documents.has(p.documentId))
}

/** The bugs of decisions (same-lines.ts) that are planned in an item, and whether a person planned another one there. */
async function bugsIn(tx: OrgTx, itemId: string): Promise<{ ofDecisions: string[]; hasOthers: boolean }> {
  const rows = await tx.named('drift.differences.bugs_in_item')<{ id: string; isOfDecision: boolean }>`
    select b.id, exists (select 1 from open_points p where p.org_id = b.org_id and p.bug_id = b.id) or exists (select 1 from old_spec_decisions s where s.org_id = b.org_id and s.bug_id = b.id) as "isOfDecision"
    from test_bug_work_items l join test_bugs b on b.org_id = l.org_id and b.id = l.bug_id where l.org_id = ${tx.orgId} and l.work_item_id = ${itemId} and b.deleted_at is null order by b.number`
  return { ofDecisions: rows.flatMap((r) => (r.isOfDecision ? [r.id] : [])), hasOthers: rows.some((r) => !r.isOfDecision) }
}

/** Nobody started on the item: no work in it, no words of somebody else (what an answer wrote there itself is none), nothing linked to it but its own test. */
async function isUntouched(tx: OrgTx, item: WorkItemRow): Promise<boolean> {
  if (item.status !== 'backlog' && item.status !== 'ready') return false
  const [row] = await tx.named('drift.differences.item_touched')<{ touched: boolean }>`
    select exists (select 1 from work_item_comments c where c.org_id = ${tx.orgId} and c.item_id = ${item.id} and coalesce(c.source_ref, '') not like ${`${REF}%`}) or exists (select 1 from work_item_links l where l.org_id = ${tx.orgId} and l.item_id = ${item.id})
      or exists (select 1 from work_item_runs r where r.org_id = ${tx.orgId} and r.work_item_id = ${item.id}) as touched`
  return row?.touched !== true && !(await hasOwnWords(tx, item.id))
}

/**
 * Takes back what followed from an answer: a bug that nobody touched is canceled and its untouched draft of a test goes; one that somebody
 * works on stays, with a comment that says so. What the agent suggested is withdrawn after this commits (`askToWithdraw`, settle.ts).
 * The caller holds the item's lock, if there is one, before the difference's.
 */
export async function takeWorkBack(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, row: DifferenceRow): Promise<void> {
  const item = row.workItemId ? await readItem(tx, row.workItemId, { forUpdate: true }) : null
  if (!item || !isOpen(item)) return
  const by = { ...actor, source: 'person' as const }
  const [about] = await tx.named('drift.differences.take_back_about')<{ slug: string; key: string }>`select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${row.projectId}`
  const urlOf = (number: number) => differenceUrl(env.publicUrl, about!.slug, about!.key, number)
  const others = await othersOn(tx, item.id, row.id)
  // the last answer that waits for it takes it along, also when it was made for one that was taken back before
  const isOwn = await isMadeFor(tx, item, others.length === 0 ? 'any' : row)
  const bugs = await bugsIn(tx, item.id)
  if (isOwn && others.length === 0 && !bugs.hasOthers && (await isUntouched(tx, item))) {
    // the decision that filed a bug still counts: nobody plans it any more. The bugs before the tests, as everybody takes them
    for (const id of bugs.ofDecisions) await unlinkBugWorkItem(tx, env.tests, by, id, item.id)
    const drafts = await draftedTests(tx, item.id, null, true)
    if (drafts.length > 0 && (await mayOnTests(tx, actor.userId, row.projectId, 'tests.write'))) for (const id of drafts) await deleteTestCase(tx, env.tests, by, id)
    await cancelWorkItem(tx, env.workItems, by, item.id)
    return
  }
  const left =
    others.length > 0
      ? `${others.map((n) => `[Difference ${n}](${urlOf(n)})`).join(', ')} ${others.length === 1 ? 'is' : 'are'} about the same mistake and still ${others.length === 1 ? 'waits' : 'wait'} for this item.`
      : isOwn
        ? 'Wait for the new answer before you go on.'
        : 'What else this item is for is still to be done.'
  await comment(tx, env, by, item.id, row.id, `The decision that the code is wrong was taken back: [difference ${row.number}](${urlOf(row.number)}) is open again. ${left}`)
}
