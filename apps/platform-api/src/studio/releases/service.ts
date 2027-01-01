/**
 * Releases of Studio's projects (STU-8, docs/agents/studio-releases.md): asked for, approved by a second person, signed, taken back.
 *
 * - **Every step looks again.** What a release needs is worked out when somebody asks for it, when the second person approves it, and when
 *   it is signed: a change of the project, an approval in the map that somebody took back or a report that became too old stops it.
 * - **What is approved is what is signed.** The approval makes the statement with the digest of the files and of the report, and stores
 *   it. The signature is only put into it. A request whose project was changed after it is outdated, and stays so.
 * - **The second person** has the right to release and changed nothing since the last release (`editors.ts`). The role comes from the route,
 *   this rule from here. A release for tests has no second person and no report, and every real area of a Runtime refuses it for that.
 * - **The same files are signed again** (`signAgain`) when their tests have run again since the release. It is a request like every other one, about
 *   the version that is published and not about the newest one, and those who changed that version cannot approve it either. Once it is signed,
 *   it takes the place of the release before (`replaced`), under the same number.
 * - Steps of one project come one after the other (`holdProject`), and signatures of one organisation (`lockNumbers`).
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a sentence of a person, a file or a key.
 */
import type { OrgTx } from '@nexgile/db'
import { bytesToSign, withSignature } from '@nexgile/agent-spec/release'
import {
  STUDIO_RELEASE_LIMITS as L, type OrgRole, type StudioRelease, type StudioReleaseApprover, type StudioReleaseBefore, type StudioReleaseDetails, type StudioReleaseEditors, type StudioReleaseList, type StudioReleaseNeed, type StudioReleasePage, type StudioReleaseStatement,
  type StudioReportSource, type StudioReviewRefusal, type StudioTestReport, type StudioTestRule,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { allowsInProject, type ProjectStanding } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { approvedHere, knownAnswersHere } from '../ontology/catch-up.ts'
import { callerOf, nameInPackage } from '../ontology/view.ts'
import { ownBranch } from '../branches/store.ts'
import type { Viewer } from '../../company-map/access.ts'
import { madeWith, mapOfRelease } from '../company-map/releases.ts'
import { refuseLocked } from '../locks/check.ts'
import { holdProject, openProject, tokenIdOf, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { judgeFiles, releaseSeverities } from '../judges/severity.ts'
import { findProject, person, readAgentFiles, readFiles, type ProjectRow } from '../projects/store.ts'
import { noProjectRight, releaseApprovalOf, requireSecondPerson } from '../rights.ts'
import { releasesChanged } from '../runtimes/releases.ts'
import { casesOfRelease, noRoomIn } from '../tests/service.ts'
import { keepLastTests } from '../tests/store.ts'
import { changesSinceRelease, type Change } from './editors.ts'
import { idOf } from '../agents/service.ts'
import { agentsWithOwner, ownersNeeded } from '../registry/store.ts'
import { refuseStep, type ReleaseEnv } from './env.ts'
import { signWith } from './keys.ts'
import { missingFor, needsFor, type ReleaseFacts } from './needs.ts'
import { tellDecided, tellOthers } from './notices.ts'
import {
  activeKey, approversByName, cameBack, changedBy, digestOf, findPublished, findRelease, findReport, insertRelease, insertReport, isOpen, listReleases, lockNumbers, namesOf, newestReport, nextReportId, numbersOf, openReleases, othersOf, publishedBefore, publishedOf, readArchive, releaseJson, reportDays, setPublished,
  setReplaced, setReviewed, setTakenBack, setWithdrawn, statementOf, type NewReport, type Published, type ReleaseRow, type ReportRow,
} from './store.ts'
import { insertNumbers } from '../trend/store.ts'
import type { Looked, ShownReport, Texts } from './tasks.ts'
import { lastRun, placesOf, reportIdOf, workPlacesOf } from './test-runs-view.ts'
import { runRelease } from './run.ts'
import { connectionsIn, isOfUnit, requireOfUnit, saysOf, type UnitSays } from './unit-says.ts'

/** Somebody who is signed in, with their role in the organisation and their right on the project. */
export type ReleaseActor = StudioActor & ProjectStanding & { userId: string }

const DAY_MS = 86_400_000
/** The clocks of two machines differ. */
const CLOCK_MS = 10 * 60_000

/** The number of a draft can have 275 characters, and a detail of the audit log 200. */
const short = <T extends object>(details: T): T => ('version' in details && typeof details.version === 'string' ? { ...details, version: details.version.slice(0, 200) } : details)

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, actor: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details: short(details) }, tx)
}

// ── what is known about the newest version ───────────────────────────────────

const textsOf = async (tx: OrgTx, project: Pick<ProjectRow, 'id' | 'version'>): Promise<Texts> => (await readFiles(tx, project.id, project.version)).map(({ path, content }) => [path, content])

interface Editors {
  json: StudioReleaseEditors
  ids: string[]
  before: Published | null
}

/** What nobody has released yet up to this version, with who wrote it. Null: somebody nobody knows any more. */
const changesOf = async (tx: OrgTx, projectId: string, upTo: number, published: readonly Published[]): Promise<Change[]> =>
  changesSinceRelease(await changedBy(tx, projectId, upTo), published.map(({ projectVersion }) => projectVersion), upTo, await cameBack(tx, projectId, upTo))

const publishedUpTo = async (tx: OrgTx, projectId: string, upTo: number, without: string | null = null): Promise<Published[]> => (await publishedOf(tx, projectId)).filter(({ id, projectVersion }) => projectVersion <= upTo && id !== without)

/** Whose words this version holds that no second person has released yet: they go with a copy of it (`projects/copy.ts`). */
export const writersSinceRelease = async (tx: OrgTx, projectId: string, version: number): Promise<Array<string | null>> =>
  [...new Set((await changesOf(tx, projectId, version, await publishedUpTo(tx, projectId, version))).map(({ userId }) => userId))]

/**
 * Whose words the versions of a branch after `after`, up to `upTo`, brought in (BLD-9). `joint`: those that only brought other branches in, each with the
 * people who decided something there. The words of others that came in with one are counted where they were written.
 */
export async function writersIn(tx: OrgTx, projectId: string, { after, upTo }: { after: number; upTo: number }, joint: ReadonlyMap<number, ReadonlyArray<string | null>>): Promise<Array<string | null>> {
  const versions = (await changedBy(tx, projectId, upTo)).map((one) => (joint.has(one.version) ? { ...one, madeBy: 'review' as const, writtenBy: joint.get(one.version)! } : one))
  return [...new Set(changesSinceRelease(versions, [after], upTo, await cameBack(tx, projectId, upTo)).map(({ userId }) => userId))]
}

/** Who changed something up to this version since the last release that is still published. `again`: this one is signed once more, so it is since the one before it. */
async function editorsOf(tx: OrgTx, projectId: string, upTo: number, again: string | null = null): Promise<Editors> {
  const published = await publishedUpTo(tx, projectId, upTo, again)
  const changes = await changesOf(tx, projectId, upTo, published)
  const by = Map.groupBy(changes, ({ userId }) => userId)
  const unknown = (by.get(null) ?? []).map(({ version }) => version)
  by.delete(null)
  const ids = [...by.keys()] as string[]
  const names = await namesOf(tx, ids)
  const people = ids.map((id) => ({ person: person(id, names.get(id) ?? null)!, versions: by.get(id)!.length })).sort((a, b) => b.versions - a.versions)
  return { json: { people: people.slice(0, L.editors), unknown: unknown.slice(-L.editors) }, ids, before: published.at(-1) ?? (await publishedBefore(tx, projectId)) }
}

/** Whether this person may approve the release of this version, as `approve` decides it, apart from what is missing for it. For their list of what waits. */
export async function mayApproveVersion(env: Pick<ReleaseEnv, 'orgRulesHold'>, tx: OrgTx, actor: ProjectStanding & { userId: string }, projectId: string, release: Pick<ReleaseRow, 'projectVersion' | 'askedBy' | 'againOf'>): Promise<boolean> {
  if (!mayApprove(actor) || !(await isOfUnit(tx, actor.userId, (await saysOf(env, tx, await openProject(tx, projectId))).approverOf))) return false
  const editors = await editorsOf(tx, projectId, release.projectVersion, release.againOf)
  return !editors.ids.includes(actor.userId) && (editors.json.unknown.length === 0 || release.askedBy !== actor.userId)
}

interface Situation {
  project: ProjectRow
  digest: string
  files: Texts
  looked: Looked
  /** The newest report about these files, with what it proves. */
  report: { row: ReportRow; shown: StudioTestReport | null; reasons: Looked['reasons'] } | null
  editors: Editors
  /** Who may approve it: they have the right, and changed nothing in it. Nobody in a personal space. */
  others: string[]
  unit: UnitSays
  /** Open cases of test sets for which one run of the tests has no room. Null: nobody has counted them, because there is no report. */
  noRoom: number | null
  facts: ReleaseFacts
}

const reportJson = (row: ReportRow, shown: ShownReport, reasons: Looked['reasons'], days: number | null): StudioTestReport => ({
  ...shown, id: row.id, source: row.source, addedBy: person(row.addedBy, row.addedByName, row.addedToken), addedAt: row.addedAt.toISOString(), reasons: reasons.slice(0, 20), countsDays: { ...shown.countsDays, organization: days },
})

/** What a report proves about these files, with the organisation's own limit for its age. */
function reasonsWith(looked: Looked, days: number | null): Looked['reasons'] {
  const { report, reasons } = looked
  if (!report || days === null || report.ageDays < days) return reasons
  return [...reasons, { code: 'too_old_here', message: `The tests ran on ${report.testedAt.slice(0, 10)}, and in this organisation they count for ${days} days. A vendor can change a model behind the same name, so run them again.` }]
}

const ASK_AGAIN = 'This release was approved with exactly these tests. When the new report is there, withdraw the request and ask again, so that somebody approves the release with it.'

/** Who answers for the agents of these files, where the organisation wants somebody for each one. */
async function ownersIn(env: ReleaseEnv, tx: OrgTx, projectId: string, files: Texts): Promise<ReleaseFacts['owners']> {
  if (!env.namesOwners(tx.orgId) || !(await ownersNeeded(tx))) return null
  const agents = files.flatMap(([path]) => (AGENT_FILE.test(path) ? [idOf(path)] : [])).toSorted()
  const named = await agentsWithOwner(tx, projectId)
  return { nobody: agents.filter((id) => !named.has(id)), total: agents.length }
}
const AGENT_FILE = /^agents\/[^/]+\.yaml$/

/** How bad the judges of these files say that a finding is, beside the organisation and beside the last release (EVA-2). */
async function severityIn(tx: OrgTx, files: Texts, before: Published | null, seesPeople: boolean): Promise<ReleaseFacts['severity']> {
  const judges = judgeFiles(files.filter(([path]) => path.startsWith('judges/')))
  if (judges.size === 0) return null
  const last = before && judgeFiles((await readAgentFiles(tx, before.projectId, before.projectVersion)).map(({ path, content }) => [path, content] as const))
  return releaseSeverities(tx, judges, last, seesPeople)
}

/** The project as a release is about it: one that signs something again is about the version that is published. */
const versionOf = (project: ProjectRow, { againOf, projectVersion }: Pick<ReleaseRow, 'againOf' | 'projectVersion'>): ProjectRow => (againOf === null ? project : { ...project, version: projectVersion })

/** A report about the same files that is newer than the one of the release. Its own one can be gone from Studio. */
const isNewer = ({ id, addedAt }: Pick<ReportRow, 'id' | 'addedAt'>, release: { reportId: string | null; publishedAt: Date | null }): boolean =>
  release.reportId === null ? release.publishedAt !== null && addedAt > release.publishedAt : id !== release.reportId

/**
 * Everything that decides about a release of this version of the project: the newest, or with `again` the version of a published release that is signed
 * once more. `approvedReport`: this report has to prove it too, the one that somebody approved.
 */
async function lookAt(env: ReleaseEnv, tx: OrgTx, project: ProjectRow, { approvedReport = null, again = null }: { approvedReport?: string | null; again?: string | null } = {}): Promise<Situation> {
  const [digest, files] = [await digestOf(tx, project), await textsOf(tx, project)]
  const newest = await newestReport(tx, project.id, digest)
  const rows = newest ? [newest] : []
  if (approvedReport !== null && approvedReport !== newest?.id) {
    const approved = await findReport(tx, project.id, approvedReport)
    if (approved) rows.unshift(approved)
  }
  const outside = newest ? await casesOfRelease(tx, project) : { locked: [], rows: [], noRoom: null }
  const days = await reportDays(tx)
  const look = (report: Uint8Array | null) => runRelease({ task: 'look', files, digest, report, ...outside, now: env.now() })
  const looks = rows.length === 0 ? [await look(null)] : await Promise.all(rows.map(({ report }) => look(report)))
  const looked = looks.at(-1)!
  // the first report is the one that somebody approved: new tests alone change nothing about it
  const reasons = looks.flatMap((one, index) => reasonsWith(one, days).map((reason, nth) => (approvedReport !== null && index + nth === 0 ? { ...reason, message: `${reason.message} ${ASK_AGAIN}` } : reason)))
  const editors = await editorsOf(tx, project.id, project.version, again)
  const { personal } = await releaseApprovalOf(tx)
  const unit = await saysOf(env, tx, project)
  const severity = env.saysHowBad(tx.orgId) ? await severityIn(tx, files, editors.before, looked.seesPeople !== null) : null
  const others = personal ? [] : await othersOf(tx, project.id, editors.ids, unit.approverOf?.id ?? null, (severity?.lowered.length ?? 0) > 0)
  const named = looked.package
  // the map is that of the newest version. What it said about a version before was approved with its release
  const isNewest = again === null || digest === (await digestOf(tx, await openProject(tx, project.id)))
  const map = isNewest ? await approvedHere(tx, project) : { approved: [], notApproved: [] }
  const numbers = named ? await numbersOf(tx, named.name, project.id) : []
  const same = again === null && newest && env.signsAgain(tx.orgId) ? numbers.find((one) => one.isHere && !one.forTests && !one.isTakenBack && one.version === named!.version && one.digest === digest) : undefined
  const branch = await ownBranch(tx, project.id)
  return {
    project, digest, files, looked, editors, others, unit, noRoom: outside.noRoom,
    report: newest && { row: newest, shown: looked.report && reportJson(newest, looked.report, reasonsWith(looked, days), days), reasons },
    facts: {
      digest, package: named, errors: looked.errors, findings: looked.findings, warnings: looked.warnings, warned: looked.warned, notApproved: looked.notApproved,
      map, known: isNewest && env.asksKnownAnswers(tx.orgId) ? await knownAnswersHere(tx, project.id) : null, reasons: newest ? reasons : null, numbers, again, canSignAgain: same && newest && isNewer(newest, same) ? same.id : null,
      owners: await ownersIn(env, tx, project.id, files), isPersonal: personal, others: others.length, connections: connectionsIn(unit, looked.apps), approverOf: unit.approverOf, severity, isOfSome: project.access === 'people', isApproved: approvedReport !== null, hasKey: (await activeKey(tx)) !== null,
      branch: branch && { name: branch.name, mayRelease: branch.mayRelease },
    },
  }
}

// ── the page ─────────────────────────────────────────────────────────────────

const mayEdit = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.package.edit')
const mayApprove = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.release.approve')
const mayManage = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.runtime.manage')
/** The release before one of this branch, with its own branch when that is another one. */
async function beforeJson(tx: OrgTx, projectId: string, before: Published | null): Promise<StudioReleaseBefore | null> {
  if (!before) return null
  const branch = before.projectId === projectId ? null : await ownBranch(tx, before.projectId)
  return { id: before.id, version: before.version, digest: before.digest, projectVersion: before.projectVersion, ...(branch && { branch: { id: before.projectId, name: branch.name } }) }
}

/** Everybody with the right to release the project, and whose own versions are in the way of some. */
async function approversOf(tx: OrgTx, projectId: string, { ids, json: { people } }: Editors, { approverOf }: UnitSays, writesRules: boolean): Promise<StudioReleaseApprover[]> {
  const versions = new Map(people.map((one) => [one.person.id, one.versions]))
  return (await approversByName(tx, projectId, ids, approverOf?.id ?? null, writesRules, L.approvers)).map(({ id, name, role }) => ({ person: person(id, name)!, role, versions: versions.get(id) ?? (ids.includes(id) ? 1 : 0) }))
}

/** The published release of these files, whose tests can run again. Who wrote its version gives no exception for them, although nothing changed since it. */
const releasedAs = async (env: ReleaseEnv, tx: OrgTx, projectId: string, digest: string): Promise<Published | null> =>
  env.signsAgain(tx.orgId) ? ((await publishedOf(tx, projectId)).findLast((one) => one.digest === digest) ?? null) : null

export async function pageOf(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string): Promise<StudioReleasePage> {
  const project = await openProject(tx, projectId)
  const { digest, looked, report, editors, unit, ...at } = await lookAt(env, tx, project)
  const open = await openReleases(tx, projectId)
  const again = await releasedAs(env, tx, projectId, digest)
  const wrote = again ? await editorsOf(tx, projectId, again.projectVersion, again.id) : editors
  const noRoom = at.noRoom ?? (await noRoomIn(tx, project))
  const facts = { ...at.facts, isApproved: open.some((row) => row.state === 'approved' && !row.forTests && row.againOf === null && row.digest === digest) }
  return {
    version: project.version,
    package: looked.package,
    digest,
    needs: needsFor(facts, false),
    needsForTests: needsFor(facts, true),
    before: await beforeJson(tx, projectId, editors.before),
    editors: editors.json,
    approvers: facts.isPersonal ? [] : await approversOf(tx, projectId, editors, unit, (facts.severity?.lowered.length ?? 0) > 0),
    places: await workPlacesOf(env, tx, projectId),
    report: report?.shown ?? null,
    tests: { places: await placesOf(env, tx), last: await lastRun(env, tx, projectId), ...(noRoom > 0 && { noRoom }) },
    open: open.toSorted((a, b) => Number(a.forTests) - Number(b.forTests)).map((row) => releaseJson(row, digest)),
    may: {
      ask: mayEdit(actor), askForTests: mayManage(actor), addReport: mayEdit(actor),
      allow: mayApprove(actor) && !facts.isPersonal && !wrote.ids.includes(actor.userId) && (await isOfUnit(tx, actor.userId, unit.approverOf)),
    },
  }
}

export async function releasesOf(tx: OrgTx, projectId: string, before: string | null, limit: number): Promise<StudioReleaseList> {
  const project = await openProject(tx, projectId)
  const digests = new Map([[projectId, await digestOf(tx, project)]])
  const rows = await listReleases(tx, projectId, before, limit + 1)
  // one that waits in another branch is about the newest version of that one, or it is outdated
  for (const row of rows) if (isOpen(row) && !digests.has(row.projectId)) digests.set(row.projectId, await digestOf(tx, (await findProject(tx, row.projectId))!))
  return { releases: rows.slice(0, limit).map((row) => releaseJson(row, digests.get(row.projectId) ?? row.digest)), next: rows.length > limit ? rows[limit - 1]!.id : null }
}

async function knownRelease(tx: OrgTx, projectId: string, id: string): Promise<ReleaseRow> {
  const row = await findRelease(tx, projectId, id)
  if (!row) throw new ApiError('not_found', 'This project has no such release.')
  return row
}

/** What the newest tests of the files of this version say, and why they prove nothing now (BLD-9). Null: nobody has run them. */
export async function testsOfVersion(env: Pick<ReleaseEnv, 'now'>, tx: OrgTx, projectId: string, version: number): Promise<StudioTestReport | null> {
  const project = { ...(await openProject(tx, projectId)), version }
  const digest = await digestOf(tx, project)
  const row = await newestReport(tx, projectId, digest)
  if (!row) return null
  const looked = await runRelease({ task: 'look', files: await textsOf(tx, project), digest, report: row.report, ...(await casesOfRelease(tx, project)), now: env.now() })
  const days = await reportDays(tx)
  return looked.report && reportJson(row, looked.report, reasonsWith(looked, days), days)
}

/** One release as the list shows it, for whoever only wants to know how far it is (OPN-1). */
export async function releaseOf(tx: OrgTx, projectId: string, id: string): Promise<StudioRelease> {
  const project = await openProject(tx, projectId)
  return releaseJson(await knownRelease(tx, projectId, id), await digestOf(tx, project))
}

/**
 * The report that a run of the tests brought (OPN-1), with what it proves about the version that ran, by the limits and the locked cases of
 * now. Null: it brought none, or the project keeps newer ones now.
 */
export async function reportOfRun(env: ReleaseEnv, tx: OrgTx, projectId: string, runId: string): Promise<StudioTestReport | null> {
  const project = await openProject(tx, projectId)
  const id = await reportIdOf(env, tx, projectId, runId)
  const row = id === null ? null : await findReport(tx, projectId, id)
  if (!row) return null
  const tested = { id: projectId, version: row.projectVersion ?? project.version }
  const looked = await runRelease({
    task: 'look', files: await textsOf(tx, tested), digest: await digestOf(tx, tested), report: row.report, ...(await casesOfRelease(tx, project)), now: env.now(),
  })
  const days = await reportDays(tx)
  return looked.report && reportJson(row, looked.report, reasonsWith(looked, days), days)
}

export async function detailsOf(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, viewer: Viewer, projectId: string, id: string): Promise<StudioReleaseDetails> {
  const project = await openProject(tx, projectId)
  const row = await knownRelease(tx, projectId, id)
  const digest = await digestOf(tx, project)
  const isLive = isOpen(row) && (row.againOf !== null || row.digest === digest)
  const at = isLive ? await lookAt(env, tx, versionOf(project, row), { approvedReport: row.reportId, again: row.againOf }) : null
  const editors = at?.editors ?? (await editorsOf(tx, projectId, row.projectVersion, row.againOf))
  return {
    release: releaseJson(row, digest),
    companyMap: await madeWith(tx, viewer, row),
    needs: at ? needsFor(at.facts, row.forTests) : [],
    before: await beforeJson(tx, projectId, await comparedWith(tx, row, editors)),
    editors: isLive ? editors.json : { people: [], unknown: [] },
    report: row.forTests ? null : row.reportId === null || row.reportId === at?.report?.row.id ? (at?.report?.shown ?? null) : await shownReport(env, tx, projectId, row.reportId),
    mayNotReview: reviewRefusal(actor, row, { isLive, editors, isPersonal: at?.facts.isPersonal ?? false, isOfUnit: at === null || (await isOfUnit(tx, actor.userId, at.unit.approverOf)) }),
    may: { sign: isLive && row.state === 'approved' && mayManage(actor), takeBack: row.state === 'published' && mayManage(actor), withdraw: isOpen(row) && mayEdit(actor) },
    ...(await againOf(env, tx, actor, projectId, row)),
  }
}

/** For a published release: the newer tests about its files, with which it can be signed again. Nothing when there are none. */
async function againOf(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, row: ReleaseRow): Promise<Pick<StudioReleaseDetails, 'again'>> {
  if (row.state !== 'published' || row.forTests || !env.signsAgain(tx.orgId)) return {}
  const newest = await newestReport(tx, projectId, row.digest)
  if (!newest || !isNewer(newest, row)) return {}
  const shown = await runRelease({ task: 'show', report: newest.report, now: env.now() })
  if (!shown) return {}
  const open = (await openReleases(tx, projectId)).find((one) => one.againOf === row.id)
  const { result, testedAt, models } = shown
  return { again: { report: { id: newest.id, result, testedAt, models }, open: open?.id ?? null, mayAsk: mayEdit(actor) && open === undefined && result !== 'failed' } }
}

/** The release that this one was, or is, compared with: the one before it at that time, also when it was taken back since then. */
async function comparedWith(tx: OrgTx, row: ReleaseRow, editors: Editors): Promise<Published | null> {
  if (isOpen(row)) return editors.before
  return row.beforeId === null ? null : findPublished(tx, row.beforeId)
}

/** A report as it stands, without what it proves now. Null: Studio does not keep it any more, or cannot read it. */
export async function shownReport(env: Pick<ReleaseEnv, 'now'>, tx: OrgTx, projectId: string, id: string): Promise<StudioTestReport | null> {
  const row = await findReport(tx, projectId, id)
  const shown = row && (await runRelease({ task: 'show', report: row.report, now: env.now() }))
  return row && shown && reportJson(row, shown, [], null)
}

function reviewRefusal(actor: ReleaseActor, row: ReleaseRow, { isLive, editors, isPersonal, isOfUnit }: { isLive: boolean; editors: Editors; isPersonal: boolean; isOfUnit: boolean }): StudioReviewRefusal | null {
  if (!isLive || row.state !== 'asked') return 'not_open'
  if (isPersonal) return 'personal_space'
  if (!mayApprove(actor)) return 'role'
  if (!isOfUnit) return 'other_unit'
  if (editors.ids.includes(actor.userId)) return 'edited_by_you'
  return editors.json.unknown.length > 0 && row.askedBy === actor.userId ? 'asked_by_you' : null
}

// ── steps ────────────────────────────────────────────────────────────────────

const sayMissing = (missing: readonly StudioReleaseNeed[]): string => missing.map(({ message }) => message).join(' ')
const notReady = (missing: StudioReleaseNeed[]): ApiError => refuseStep('not_ready', sayMissing(missing), { needs: missing })

const json = async (tx: OrgTx, projectId: string, id: string, digest: string): Promise<StudioRelease> => releaseJson(await knownRelease(tx, projectId, id), digest)

/** What becomes of the package's own words when it cannot be made into a release although nothing was missing. */
const cannot = (message: string): ApiError => new ApiError('validation_failed', message, { details: { reason: 'cannot_release' } })

const NOT_THEM = 'This person cannot approve this release: they have no right to, or changed something in it. Ask somebody else.'
const cannotApprove = (message: string): ApiError => new ApiError('validation_failed', message, { details: { field: 'to', reason: 'cannot_approve' } })

export async function askFor(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, body: { version: number; words: string; forTests: boolean; to?: string | undefined }): Promise<StudioRelease> {
  if (body.forTests && !mayManage(actor)) {
    if (memberAllows(actor, 'studio.runtime.manage')) throw noProjectRight('studio.runtime.manage', projectId)
    throw new AuthzRefusal('studio.runtime.manage', 'role', 'forbidden', { message: 'Only Owners and Admins release for tests: no second person looks at such a release.' })
  }
  const project = await holdProject(tx, projectId)
  await refuseLocked(env, tx, projectId, 'project')
  if (body.version !== project.version) throw refuseStep('newer_version', 'Somebody changed the project meanwhile. Look at what is new, then ask again.', { version: project.version })
  const at = await lookAt(env, tx, project)
  const open = (await openReleases(tx, projectId)).find(({ forTests, againOf: again }) => forTests === body.forTests && again === null)
  if (open?.digest === at.digest) throw refuseStep('already_asked', 'Somebody asked for this release already.', { release: releaseJson(open, at.digest) })
  const missing = missingFor(needsFor(at.facts, body.forTests), 'ask')
  if (missing.length > 0) throw notReady(missing)
  // whoever is asked by name has to be able to say yes
  if (body.to !== undefined && (body.forTests || !at.others.includes(body.to))) {
    throw cannotApprove(body.forTests ? 'Nobody approves a release that is only for tests, so nobody can be asked.' : NOT_THEM)
  }
  if (open) {
    await setWithdrawn(tx, open.id)
    await record(env, tx, actor, 'studio.release.withdrawn', projectId, { releaseId: open.id, version: open.version, because: 'newer_request' })
  }
  const { name, version } = at.looked.package!
  const [id, now] = [Bun.randomUUIDv7(), env.now()]
  let statement: Uint8Array | null = null
  if (body.forTests) {
    const made = await runRelease({ task: 'prepare', files: at.files, report: null, releasedBy: nameInPackage(await callerOf(tx, actor.userId, actor)), now })
    if (!made.ok) throw cannot(made.message)
    statement = made.envelope
  }
  await insertRelease(tx, projectId, {
    id, projectVersion: project.version, package: name, version, digest: at.digest, forTests: body.forTests, statement, beforeId: at.editors.before?.id ?? null, userId: actor.userId, tokenId: tokenIdOf(actor), at: new Date(now), words: body.words,
  })
  await record(env, tx, actor, 'studio.release.asked', projectId, { releaseId: id, version, projectVersion: project.version, digest: at.digest, forTests: body.forTests })
  if (!body.forTests) await tellOthers(env, tx, actor, project, { id, version }, body.to === undefined ? at.others : [body.to])
  return json(tx, projectId, id, at.digest)
}

/**
 * Asks for one more signature of a published release, with the report of tests that ran since then: another model plays a role, or a report became too
 * old. The number, the files and the place of the version stay. Everything else is asked again, and somebody who did not write it approves it.
 */
export async function signAgain(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, id: string, body: { words: string; report: string; to?: string | undefined }): Promise<StudioRelease> {
  const { project: held, row, digest } = await holdOpen(tx, projectId, id, ['published'])
  await refuseLocked(env, tx, projectId, 'project')
  if (row.forTests) throw refuseStep('not_open', 'This release is only for tests, and none of its areas asks for a test report.')
  const waits = (await openReleases(tx, projectId)).find(({ againOf: again }) => again !== null)
  if (waits?.againOf === id) throw refuseStep('already_asked', 'Somebody asked for this already.', { release: releaseJson(waits, digest) })
  const project = { ...held, version: row.projectVersion }
  const at = await lookAt(env, tx, project, { again: id })
  if (!at.report || !isNewer(at.report.row, row)) throw refuseStep('no_newer_tests', 'No tests ran with these files since this release was signed. Run them first, and sign it again with their report.')
  if (at.report.row.id !== body.report) throw refuseStep('report_changed', 'There is a newer test report than the one that you saw. Look at it first.')
  const missing = missingFor(needsFor(at.facts, false), 'ask')
  if (missing.length > 0) throw notReady(missing)
  if (body.to !== undefined && !at.others.includes(body.to)) throw cannotApprove(NOT_THEM)
  // of another version that was active before, perhaps: one of them waits at a time
  if (waits) {
    await setWithdrawn(tx, waits.id)
    await record(env, tx, actor, 'studio.release.withdrawn', projectId, { releaseId: waits.id, version: waits.version, because: 'newer_request' })
  }
  const next = Bun.randomUUIDv7()
  await insertRelease(tx, projectId, {
    id: next, projectVersion: row.projectVersion, package: row.package, version: row.version, digest: row.digest, forTests: false, statement: null, beforeId: row.beforeId, userId: actor.userId, tokenId: tokenIdOf(actor), at: new Date(env.now()), words: body.words, againOf: id,
  })
  await record(env, tx, actor, 'studio.release.asked', projectId, { releaseId: next, version: row.version, projectVersion: row.projectVersion, digest: row.digest, forTests: false, againOf: id })
  await tellOthers(env, tx, actor, project, { id: next, version: row.version }, body.to === undefined ? at.others : [body.to])
  return json(tx, projectId, next, digest)
}

/** The release with this id, in one of these states, and the project as this release is about it: the newest version, or the one that is signed again. */
async function holdOpen(tx: OrgTx, projectId: string, id: string, states: ReadonlyArray<ReleaseRow['state']>): Promise<{ project: ProjectRow; row: ReleaseRow; digest: string }> {
  const held = await holdProject(tx, projectId)
  const row = await knownRelease(tx, projectId, id)
  const project = versionOf(held, row)
  const digest = await digestOf(tx, project)
  if (!states.includes(row.state)) throw refuseStep('not_open', sayState(row), { release: releaseJson(row, digest) })
  return { project, row, digest }
}

function sayState(row: ReleaseRow): string {
  const who = (name: string | null): string => name ?? 'Somebody'
  if (row.state === 'asked') return 'Nobody has approved this release yet.'
  if (row.state === 'approved') return row.reviewedAt ? `${who(row.reviewedByName)} has approved this release already.` : 'This release waits for its signature.'
  if (row.state === 'refused') return `${who(row.reviewedByName)} has refused this release already.`
  if (row.state === 'published') return `${who(row.publishedByName)} has signed this release already.`
  if (row.state === 'taken_back') return `${who(row.takenBackByName)} has taken this release back already.`
  if (row.state === 'replaced') return 'The same files were signed again since then. That later release counts.'
  return 'This request was withdrawn.'
}

const outdated = (row: ReleaseRow, project: ProjectRow, digest: string): ApiError =>
  refuseStep('outdated', `The project was changed after version ${row.projectVersion}, so this release is about files that are not the newest ones. Ask for a new release.`, { release: releaseJson(row, digest), version: project.version })

export async function approve(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, id: string, body: { words: string; report: string; wroteNone: boolean }): Promise<StudioRelease> {
  const { project, row, digest } = await holdOpen(tx, projectId, id, ['asked'])
  await refuseLocked(env, tx, projectId, 'project')
  if (row.digest !== digest) throw outdated(row, project, digest)
  const at = await lookAt(env, tx, project, { again: row.againOf })
  const target = { project_id: projectId, release_id: id }
  await requireOfUnit(tx, actor.userId, at.unit.approverOf, target)
  requireSecondPerson(at.editors.ids, actor.userId, target)
  const lowered = at.facts.severity?.lowered ?? []
  if (lowered.length > 0 && !mayManage(actor)) {
    throw new AuthzRefusal('studio.runtime.manage', 'needs_rules_role', 'forbidden', {
      message: `A finding of ${lowered.slice(0, 5).join(', ')} is less bad than in the last release, and the agents of this project see people. An Owner or Admin has to approve that.`, details: { reason: 'needs_rules_role', judges: lowered.slice(0, 20) }, target,
    })
  }
  if (at.editors.json.unknown.length > 0) {
    if (row.askedBy === actor.userId) {
      throw new AuthzRefusal('studio.release.approve', 'asked_by_you', 'forbidden', {
        message: 'Nobody knows who wrote some versions of this, and you asked for the release yourself. So somebody else has to approve it.', details: { reason: 'asked_by_you' }, target,
      })
    }
    if (!body.wroteNone) throw refuseStep('someone_has_to_say', `Nobody knows who wrote version ${at.editors.json.unknown.join(', ')}. Say that you did not write them, or let somebody else approve this.`)
  }
  const missing = missingFor(needsFor(at.facts, false), 'ask')
  if (missing.length > 0) throw notReady(missing)
  const report = at.report!.row
  if (report.id !== body.report) throw refuseStep('report_changed', 'There is a newer test report than the one that you saw. Look at it first.')
  const now = env.now()
  const made = await runRelease({ task: 'prepare', files: at.files, report: report.report, releasedBy: nameInPackage(await callerOf(tx, actor.userId, actor)), now })
  if (!made.ok) throw cannot(made.message)
  await setReviewed(tx, id, { state: 'approved', userId: actor.userId, at: new Date(now), words: body.words, reportId: report.id, statement: made.envelope })
  await record(env, tx, actor, 'studio.release.approved', projectId, { releaseId: id, version: row.version, digest, reportId: report.id, unknownWriters: at.editors.json.unknown.length })
  await tellDecided(env, tx, actor, project, row, 'approved')
  return json(tx, projectId, id, digest)
}

/** Somebody with the right to release says no, also to one that was approved and is not signed yet. */
export async function refuse(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, id: string, words: string): Promise<StudioRelease> {
  const { project, row, digest } = await holdOpen(tx, projectId, id, ['asked', 'approved'])
  await setReviewed(tx, id, { state: 'refused', userId: actor.userId, at: new Date(env.now()), words, reportId: row.reportId ?? (await newestReport(tx, projectId, row.digest))?.id ?? null, statement: null })
  await record(env, tx, actor, 'studio.release.refused', projectId, { releaseId: id, version: row.version, digest: row.digest, wasApproved: row.state === 'approved' })
  await tellDecided(env, tx, actor, project, row, 'refused')
  return json(tx, projectId, id, digest)
}

export async function withdraw(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, id: string): Promise<StudioRelease> {
  const { row, digest } = await holdOpen(tx, projectId, id, ['asked', 'approved', 'withdrawn'])
  // a second click
  if (row.state !== 'withdrawn') {
    await setWithdrawn(tx, id)
    await record(env, tx, actor, 'studio.release.withdrawn', projectId, { releaseId: id, version: row.version, because: 'person' })
  }
  return json(tx, projectId, id, digest)
}

/** What the customer signs with a key of their own. */
export async function statementToSign(tx: OrgTx, projectId: string, id: string): Promise<StudioReleaseStatement> {
  const row = await knownRelease(tx, projectId, id)
  const project = versionOf(await openProject(tx, projectId), row)
  const digest = await digestOf(tx, project)
  if (row.state !== 'approved') throw refuseStep('not_open', sayState(row), { release: releaseJson(row, digest) })
  if (row.digest !== digest) throw outdated(row, project, digest)
  const key = await activeKey(tx)
  if (!key || key.isHere) throw refuseStep('no_key', key ? 'Studio keeps the key of this organisation, and signs with it.' : 'The organisation has no key to sign with yet.')
  const envelope = (await statementOf(tx, id))!
  const { payload } = JSON.parse(new TextDecoder().decode(envelope)) as { payload: string }
  return { keyId: key.id, key: key.name, toSign: Buffer.from(bytesToSign(envelope)!).toString('base64'), statement: JSON.stringify(JSON.parse(Buffer.from(payload, 'base64').toString('utf8')), null, 2) }
}

export async function sign(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, id: string, body: { keyId: string; signature?: string }): Promise<StudioRelease> {
  const { project, row, digest } = await holdOpen(tx, projectId, id, ['approved'])
  await refuseLocked(env, tx, projectId, 'project')
  if (row.digest !== digest) throw outdated(row, project, digest)
  await lockNumbers(tx)
  const at = await lookAt(env, tx, project, { approvedReport: row.reportId, again: row.againOf })
  const missing = missingFor(needsFor(at.facts, row.forTests), 'sign')
  if (missing.length > 0) throw notReady(missing)
  const key = (await activeKey(tx))!
  if (key.id !== body.keyId) throw refuseStep('key_changed', `The key was changed meanwhile. This release would be signed with "${key.name}" now.`)

  const envelope = (await statementOf(tx, id))!
  if (!key.isHere && body.signature === undefined) throw refuseStep('signature', `The key "${key.name}" is not in Studio. Sign the statement with it, and give the signature.`)
  const signature = key.isHere ? await signWith(env, tx, key, bytesToSign(envelope)!) : new Uint8Array(Buffer.from(body.signature!, 'base64'))
  const signed = await withSignature(envelope, { public_key: key.publicKey, signature })
  if (!signed.ok) throw refuseStep('signature', signed.message)
  const report = row.forTests ? null : (await findReport(tx, projectId, row.reportId!))!.report
  const packed = await runRelease({ task: 'pack', files: at.files, report, envelope: signed.envelope, key: { name: key.name, publicKey: key.publicKey } })
  if (!packed.ok) throw cannot(packed.message)
  if (row.againOf !== null && !(await setReplaced(tx, row.againOf))) throw refuseStep('not_open', sayState(await knownRelease(tx, projectId, row.againOf)))
  await setPublished(tx, id, { userId: actor.userId, at: new Date(env.now()), keyId: key.id, statement: signed.envelope, archive: packed.archive, digest: packed.digest, offers: packed.offers })
  const map = await mapOfRelease(tx, row)
  await record(env, tx, actor, 'studio.release.published', projectId, { releaseId: id, version: row.version, digest, fileDigest: packed.digest, fingerprint: key.keyId, forTests: row.forTests, ...(row.againOf !== null && { againOf: row.againOf }), ...(map && { companyMap: map.at }) })
  await tellDecided(env, tx, actor, project, row, 'signed')
  await releasesChanged(tx)
  return json(tx, projectId, id, digest)
}

export async function takeBack(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, id: string, words: string): Promise<StudioRelease> {
  const { project, row, digest } = await holdOpen(tx, projectId, id, ['published'])
  await setTakenBack(tx, id, { userId: actor.userId, at: new Date(env.now()), words })
  // nobody signs again what nobody shall use any more
  for (const open of (await openReleases(tx, projectId)).filter(({ againOf: again }) => again === id)) {
    await setWithdrawn(tx, open.id)
    await record(env, tx, actor, 'studio.release.withdrawn', projectId, { releaseId: open.id, version: open.version, because: 'taken_back' })
  }
  await record(env, tx, actor, 'studio.release.taken_back', projectId, { releaseId: id, version: row.version, digest: row.digest })
  await tellDecided(env, tx, actor, project, row, 'taken_back')
  await releasesChanged(tx)
  return json(tx, projectId, id, digest)
}

/** The signed file, also of a release that was taken back: whoever looks into what went wrong needs it. */
export async function fileOfRelease(tx: OrgTx, projectId: string, id: string): Promise<{ name: string; archive: Uint8Array }> {
  await openProject(tx, projectId)
  const row = await knownRelease(tx, projectId, id)
  const archive = await readArchive(tx, id)
  if (!archive) throw new ApiError('not_found', 'Nobody has signed this release, so it has no file.')
  return { name: `${row.package}-${row.version}.release.tar.gz`, archive }
}

// ── reports ──────────────────────────────────────────────────────────────────

const refuseReport = (reason: string, message: string): ApiError => new ApiError('validation_failed', message, { details: { field: 'content', reason } })
/** What only time or a rule says against a report. It is kept and shown: what failed is worth a look. */
const KEPT: ReadonlySet<string> = new Set(['failed', 'too_old', 'too_old_here'])

const minute = (time: number): string => `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** When the tests of the report that counts now ran. One from a machine whose clock is ahead is not newer than the moment at which it was added. */
async function countsSince(env: StudioEnv, tx: OrgTx, projectId: string, digest: string): Promise<number> {
  const counts = await newestReport(tx, projectId, digest)
  const shown = counts && (await runRelease({ task: 'show', report: counts.report, now: env.now() }))
  return shown ? Math.min(Date.parse(shown.testedAt), counts.addedAt.getTime()) : Number.NEGATIVE_INFINITY
}

/**
 * Keeps a report about the newest version. `order`: a connected Runtime ran the tests, of the version of that time. The tests that ran last
 * count: an older report is refused, or one that passed yesterday would hide what failed an hour ago.
 */
export async function keepReport(
  env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string, { bytes, source, order }: { bytes: Uint8Array; source: StudioReportSource; order?: { id: string; version: number; tokenId: string | null } },
): Promise<StudioTestReport> {
  const newest = await holdProject(tx, projectId)
  const project = order ? { ...newest, version: order.version } : newest
  if (bytes.length > L.reportBytes) throw refuseReport('too_large', `A test report has at most ${L.reportBytes / 1024 / 1024} MB.`)
  const digest = await digestOf(tx, project)
  const looked = await runRelease({ task: 'look', files: await textsOf(tx, project), digest, report: bytes, ...(await casesOfRelease(tx, project)), now: env.now() })
  const against = looked.reasons.find(({ code }) => !KEPT.has(code))
  if (against) throw refuseReport(against.code, against.message)
  const shown = looked.report!
  if (shown.exceptions.length > 0) throw refuseReport('has_exceptions', 'This report has an exception in it already. Add the report as the tests gave it: a person with the right to release gives the exception here.')
  const testedAt = Date.parse(shown.testedAt)
  if (testedAt > env.now() + CLOCK_MS) throw refuseReport('from_the_future', `The tests ran on ${minute(testedAt)}, which is in the future. Look at the clock of the machine that ran them.`)
  const since = await countsSince(env, tx, projectId, digest)
  if (testedAt < since) throw refuseReport('older_tests', `These tests ran on ${minute(testedAt)}, before those of the report that counts now (${minute(since)}). The newest tests count. Run them again, and add the new report.`)
  const row: NewReport = { id: await nextReportId(tx, projectId), projectVersion: project.version, digest, source, orderId: order?.id ?? null, addedBy: actor.userId, tokenId: order ? order.tokenId : tokenIdOf(actor), addedAt: new Date(env.now()), report: bytes }
  await insertReport(tx, projectId, row)
  await insertNumbers(tx, projectId, { ...row, projectVersion: project.version }, looked.kept)
  await keepLastTests(tx, projectId, { report: row.id, at: new Date(testedAt).toISOString(), version: project.version }, looked.came)
  await record(env, tx, actor, 'studio.test_report.added', projectId, { reportId: row.id, projectVersion: project.version, digest, source, result: shown.result })
  const days = await reportDays(tx)
  return reportJson((await findReport(tx, projectId, row.id))!, shown, reasonsWith(looked, days), days)
}

/** An exception from a rule that the tests broke. It is part of the report, and so of the release: everybody who gets the release reads it. */
export async function allow(env: ReleaseEnv, tx: OrgTx, actor: ReleaseActor, projectId: string, reportId: string, body: { rule: StudioTestRule; words: string; until: string }): Promise<StudioTestReport> {
  const held = await holdProject(tx, projectId)
  await refuseLocked(env, tx, projectId, 'project')
  const found = await findReport(tx, projectId, reportId)
  if (!found) throw new ApiError('not_found', 'This project has no such test report.')
  const again = await releasedAs(env, tx, projectId, found.digest)
  const project = again ? { ...held, version: again.projectVersion } : held
  const newest = await newestReport(tx, projectId, await digestOf(tx, project))
  if (newest?.id !== reportId) throw refuseStep('report_changed', 'This is not the newest test report about the newest version. Look at that one first.')
  await requireOfUnit(tx, actor.userId, (await saysOf(env, tx, project)).approverOf, { project_id: projectId, report_id: reportId })
  requireSecondPerson((await editorsOf(tx, projectId, project.version, again?.id)).ids, actor.userId, { project_id: projectId, report_id: reportId })
  const today = new Date(env.now()).toISOString().slice(0, 10)
  const last = new Date(env.now() + L.exceptionDays * DAY_MS).toISOString().slice(0, 10)
  if (body.until < today || body.until > last) throw new ApiError('validation_failed', `An exception ends on a day from ${today} to ${last}.`, { details: { field: 'until' } })
  const made = await runRelease({ task: 'allow', report: found.report, rule: body.rule, person: nameInPackage(await callerOf(tx, actor.userId, actor)), reason: body.words, until: body.until })
  if (!made.ok) throw new ApiError('validation_failed', made.message, { details: { field: 'rule' } })
  const id = await nextReportId(tx, projectId)
  await insertReport(tx, projectId, { ...found, id, report: made.report })
  await insertNumbers(tx, projectId, { ...found, id, projectVersion: found.projectVersion ?? project.version }, await runRelease({ task: 'numbers', report: made.report }))
  await record(env, tx, actor, 'studio.test_report.exception_given', projectId, { reportId: id, insteadOf: reportId, rule: body.rule, until: body.until })
  const at = await lookAt(env, tx, project, { again: again?.id ?? null })
  return at.report!.shown!
}
