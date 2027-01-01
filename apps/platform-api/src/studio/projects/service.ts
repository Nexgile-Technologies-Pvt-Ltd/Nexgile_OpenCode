/**
 * Studio's projects (STU-2, docs/agents/projects.md): what a save, a restore and a deletion do.
 *
 * A save holds the project's row, so the saves of one project come one after the other. It compares what was sent with the version it is
 * based on and with the newest one by the sums of the files, and reads the content of a file only when two people changed it. Then
 * `@nexgile/agent-spec/merge` (through `../reading`) joins the two changes, or names each place where they do not go together (409, and
 * nothing is written).
 *
 * A save into a project that is full first makes room (`sittings.ts`): what lies in the middle of old sittings is put together.
 *
 * Nothing changes what somebody locked (`../locks/check.ts`), and a protected branch is changed only by those who may release (`../branches/check.ts`).
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a text of the package.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { Conflict, TextFiles } from '@nexgile/agent-spec/merge'
import { STUDIO_PROJECT_LIMITS as L, type StudioConflict, type StudioFileInput, type StudioMadeBy, type StudioProject, type StudioProjectAccessKind, type StudioProjectUpdate, type StudioSaveConflict, type StudioSaved } from '@nexgile/platform-client'
import { STUDIO_WRITERS_MAX, type AuditAction, type AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditActorType, AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import { insertEntry, newProjectsAre } from '../access/store.ts'
import { refuseChange, refuseProtected } from '../branches/check.ts'
import { listBranches, markAllDeleted } from '../branches/store.ts'
import { holdsCopies } from '../company-map/uses.ts'
import { askGit } from '../git/links.ts'
import { refuseLocked, type LocksEnv } from '../locks/check.ts'
import { packageReading } from '../reading/index.ts'
import { stopOrdersOf } from '../runtimes/orders.ts'
import { unitForNew } from '../units/rights.ts'
import { checkPackage, packageFile, readSent, refuseLimit, type PackageFile } from './files.ts'
import { countVersions, makeRoom, putInto, SITTING_IS_OLD_AFTER_MS, WAYS_TO_MAKE_ROOM } from './sittings.ts'
import {
  advanceProject, copyFiles, countProjects, describeProject, filesOf, findProject, findVersion, goneBefore, insertProject, insertVersion, isInUse, lockProject, markDeleted, projectJson, readFiles, setSentVersion, takeAgain, versionJson, writeFiles,
  type NewVersion, type ProjectRow,
} from './store.ts'

/** Who changes something. `userId` is null for the customer's Git, which has no person. */
export interface StudioActor {
  userId: string | null
  audit: { type: AuditActorType; id: string | null }
  meta: { requestId: string | null; ip: string | null; userAgent: string | null }
  /** Who let a change of somebody else in (`ChangedBy` in ../branches/check.ts). */
  decidedBy?: string | null
}

/** The API token through which they do it (OPN-1), or null: a person in Studio, or the customer's Git. */
export const tokenIdOf = ({ audit }: Pick<StudioActor, 'audit'>): string | null => (audit.type === 'api_token' ? audit.id : null)

export interface StudioEnv {
  audit: AuditSink
  now: () => number
  /** A new version of a project that is connected to a repository is written there by a job (`../git`). */
  queue: JobQueue
  /** Whether what somebody locked is refused in this organisation, and what is not allowed in a unit (`../locks`, `../units`). */
  orgRulesHold: LocksEnv['orgRulesHold']
}

export interface Change {
  base: number
  message: string
  /** A person wrote `message`. */
  named?: boolean
  files: readonly StudioFileInput[]
  deleted: readonly string[]
  /** Somebody read all these files already, and nothing is wrong with them (OPN-1): 20 MB are not read twice in one request. */
  areRead?: boolean
  /** What the changed files said before the change, when that is no version: Git's folder at an earlier commit (STU-11). */
  before?: TextFiles
  /** Whose text a whole file has when both changes cannot be joined, where a person decided by file. */
  decided?: (path: string) => 'theirs' | 'mine' | null
  /** Whose words stand in each place that both changed, where a person decided that for all of them. All other changes of both sides stay. */
  prefer?: 'theirs' | 'mine'
}

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, actor: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details }, tx)
}

/** 404, which says so when the project is there but deleted: a page that still shows it can offer to bring it back. */
function missing(project: ProjectRow | null): ApiError {
  const deleted = project && projectJson(project).deleted
  if (!deleted) return new ApiError('not_found', 'This project does not exist.')
  // the rest of the project may still be there
  if (project.branchOf !== null) return new ApiError('not_found', 'This branch was deleted.', { details: { reason: 'project_deleted', deleted, branch: { name: project.branchName, main: project.branchOf } } })
  return new ApiError('not_found', 'This project was deleted.', { details: { reason: 'project_deleted', deleted } })
}

/** The project, unless it is deleted. */
export async function openProject(tx: OrgTx, projectId: string): Promise<ProjectRow> {
  const project = await findProject(tx, projectId)
  if (!project || project.deletedAt) throw missing(project)
  return project
}

/** The project, held until the end of the transaction: every save of it comes after this one. */
export async function holdProject(tx: OrgTx, projectId: string): Promise<ProjectRow> {
  const project = await lockProject(tx, projectId)
  if (!project || project.deletedAt) throw missing(project)
  return project
}

/** A number of a version as a request names it: 404 for one that the project does not have, with the version that it was put into. */
export async function knownVersion(tx: OrgTx, projectId: string, version: number) {
  const row = await findVersion(tx, projectId, version)
  if (row) return row
  const into = await putInto(tx, projectId, version)
  if (into === null) throw new ApiError('not_found', 'This project has no such version.')
  throw new ApiError('not_found', `Version ${version} was put together with others. Version ${into} has its changes.`, { details: { reason: 'put_together', into } })
}

// ── projects ─────────────────────────────────────────────────────────────────

export async function createProject(
  env: StudioEnv, tx: OrgTx, actor: StudioActor, input: { title: string; description: string; files: readonly StudioFileInput[]; message: string },
  { writtenBy = [], copiedFrom, access, unitId, unitOf }: {
    /** Everybody beside `actor` whose words these files bring in, as in `saveVersion`. */
    writtenBy?: ReadonlyArray<string | null>
    copiedFrom?: { projectId: string; version: number }
    /** Who sees it (ORG-1). Left out: what the organisation says about new projects. Whoever makes it manages it. */
    access?: StudioProjectAccessKind | undefined
    /** The unit that it belongs to (ORG-3), or null for the whole organisation. Left out: where the person works (`unitForNew`). */
    unitId?: string | null | undefined
    /** The unit of that from which it is made. */
    unitOf?: string | null
  } = {},
): Promise<StudioProject> {
  const { files } = await readSent(input.files, [])
  const size = checkPackage(new Map(files.map((file) => [file.path, file])))
  const unit = await unitForNew(tx, actor, unitId, 'studio.project.create', unitOf)
  if ((await countProjects(tx)) >= L.projects) refuseLimit('projects', `An organisation can have at most ${L.projects} projects. Delete one that nobody needs.`)
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  const seenBy = access ?? (await newProjectsAre(tx))
  await insertProject(tx, { id, title: input.title, description: input.description, userId: actor.userId, at, access: seenBy, unitId: unit }, size)
  // before anything else: a project of some people is there only for the people it names
  if (actor.userId) await insertEntry(tx, { projectId: id, who: { kind: 'person', id: actor.userId }, may: 'manage', how: 'made', by: actor.userId, at })
  await insertVersion(tx, id, {
    version: 1, madeBy: 'person', writtenBy, createdBy: actor.userId, tokenId: tokenIdOf(actor), createdAt: at, message: input.message, basedOn: null, joined: false, restoredFrom: null, fileCount: size.count, sizeBytes: size.sizeBytes, changedCount: size.count,
  })
  await writeFiles(tx, id, 1, [], files)
  await holdsCopies(tx, { id, branchOf: null }, files.map((file) => file.path), at)
  // what a program began, it may go on with: nobody else has done anything here
  if (tokenIdOf(actor)) await setSentVersion(tx, id, 1)
  await record(env, tx, actor, 'studio.project.created', id, { files: size.count, sizeBytes: size.sizeBytes, ...(copiedFrom && { copiedFrom }), ...(seenBy === 'people' && { access: seenBy }), ...(unit && { unitId: unit }) })
  return projectJson((await findProject(tx, id))!)
}

export async function updateProject(env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string, to: StudioProjectUpdate): Promise<StudioProject> {
  const { branchOf } = await openProject(tx, projectId)
  // all branches have the title of their project
  if (branchOf) {
    await updateProject(env, tx, actor, branchOf, to)
    return projectJson(await openProject(tx, projectId))
  }
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, actor, projectId, 'project')
  refuseOverwriting({ title: project.title, description: project.description }, to, to.was)
  const next = { title: to.title ?? project.title, description: to.description ?? project.description }
  const changed = (['title', 'description'] as const).filter((field) => next[field] !== project[field])
  if (changed.length > 0) {
    await describeProject(tx, projectId, next)
    await record(env, tx, actor, 'studio.project.described', projectId, { changed })
  }
  return projectJson((await findProject(tx, projectId))!)
}

/** Refuses to delete a project or a branch while something in it is locked, a release of it is published, or it is protected. */
export async function refuseGone(env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string): Promise<void> {
  await refuseChange(env, tx, actor, projectId, 'anything')
  if (!(await isInUse(tx, projectId))) return
  throw new ApiError('conflict', 'A release of this project is published, and Runtimes may work with it. Take back its releases first.', { details: { reason: 'has_releases' } })
}

export async function deleteProject(env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string): Promise<void> {
  const project = await holdProject(tx, projectId)
  if (project.branchOf) throw new ApiError('conflict', 'This is a branch of a project. Delete it in the list of the branches, or delete the project with all of them.', { details: { reason: 'is_branch', main: project.branchOf } })
  await refuseGone(env, tx, actor, projectId)
  // the project goes with all its branches
  const branches = (await listBranches(tx, projectId)).filter(({ isMain }) => !isMain)
  for (const { id } of branches) {
    await holdProject(tx, id)
    await refuseGone(env, tx, actor, id)
  }
  const by = { userId: actor.userId, at: new Date(env.now()) }
  await markDeleted(tx, projectId, by)
  await markAllDeleted(tx, projectId, by)
  for (const id of [projectId, ...branches.map((branch) => branch.id)]) await stopOrdersOf(env, tx, actor, id)
  await record(env, tx, actor, 'studio.project.deleted', projectId, { version: project.version })
}

export async function bringBackProject(env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string): Promise<StudioProject> {
  const project = await lockProject(tx, projectId)
  // a second click finds it open already
  if (project && !project.deletedAt) return projectJson(project)
  if (project?.branchOf) throw new ApiError('conflict', 'This is a branch of a project. Bring it back in the list of the branches.', { details: { reason: 'is_branch', main: project.branchOf } })
  // the daily job may have begun with it
  if (!project?.deletedAt || project.deletedAt < goneBefore(env.now())) throw missing(null)
  if ((await countProjects(tx)) >= L.projects) refuseLimit('projects', `An organisation can have at most ${L.projects} projects. Delete one that nobody needs.`)
  await markDeleted(tx, projectId, null)
  // those that went with it. One that somebody had deleted before that stays deleted
  await markAllDeleted(tx, projectId, { back: project.deletedAt })
  for (const { id } of await listBranches(tx, projectId)) await askGit(env.queue, tx, id)
  await record(env, tx, actor, 'studio.project.brought_back', projectId, { version: project.version })
  return projectJson((await findProject(tx, projectId))!)
}

/**
 * The first version of a new branch: the files of a version of another one (BLD-8). `writtenBy`: everybody whose words these are and that no
 * second person has released yet. Neither they nor whoever makes the branch approve its first release alone.
 */
export async function beginBranch(env: StudioEnv, tx: OrgTx, actor: StudioActor, to: string, from: { id: string; version: number }, writtenBy: ReadonlyArray<string | null>): Promise<void> {
  const { fileCount, sizeBytes } = (await findVersion(tx, from.id, from.version))!
  await insertVersion(tx, to, {
    version: 1, madeBy: 'person', writtenBy, createdBy: actor.userId, tokenId: tokenIdOf(actor), createdAt: new Date(env.now()), message: '', basedOn: null, joined: false, restoredFrom: null, fileCount, sizeBytes, changedCount: 0,
  })
  await copyFiles(tx, from.id, from.version, to)
}

// ── versions ─────────────────────────────────────────────────────────────────

/** Files of the newest version by path: only what decides whether something changed. */
type Sums = Map<string, { sha256: string; sizeBytes: number }>

const sumsOf = async (tx: OrgTx, projectId: string, version: number): Promise<Sums> => new Map((await filesOf(tx, projectId, version, { notes: true })).map((file) => [file.path, file]))

/** `writtenBy`: everybody beside `actor` whose words these files bring in. None of them approves the release (STU-8). Null: somebody nobody knows any more. */
export async function saveVersion(env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string, change: Change, madeBy: StudioMadeBy = 'person', writtenBy: ReadonlyArray<string | null> = []): Promise<StudioSaved> {
  const sent = await readSent(change.files, change.deleted, change.areRead)
  const project = await holdProject(tx, projectId)
  if (change.base > project.version) throw new ApiError('not_found', 'This project has no such version.')
  const newest = await sumsOf(tx, projectId, project.version)
  if (!change.before && change.base < project.version && !(await findVersion(tx, projectId, change.base))) return refuseUnknownBase(tx, project, change.base, sent, newest)
  const base: Sums = change.before ? new Map([...change.before].map(([path, content]) => [path, packageFile(path, content)])) : change.base === project.version ? newest : await sumsOf(tx, projectId, change.base)

  const write: PackageFile[] = []
  const gone: string[] = []
  const bothChanged: Array<{ path: string; file: PackageFile | null }> = []
  for (const { path, file } of [...sent.files.map((file) => ({ path: file.path, file })), ...sent.deleted.map((path) => ({ path, file: null }))]) {
    const [was, now, mine] = [base.get(path)?.sha256, newest.get(path)?.sha256, file?.sha256]
    if (mine === was || mine === now) continue
    if (was !== now) bothChanged.push({ path, file })
    else if (file) write.push(file)
    else gone.push(path)
  }
  // `nextVersion` asks for every change. Here nobody has to sort out two changes first, only to hear then that neither can be saved
  if (bothChanged.length > 0) {
    const paths = [...bothChanged, ...write].map(({ path }) => path).concat(gone)
    await refuseLocked(env, tx, projectId, paths)
    await refuseProtected(tx, projectId, actor, paths)
  }
  const joinedFiles = bothChanged.length > 0 ? await joinBoth(tx, project, change, bothChanged) : { files: [], deleted: [] }
  for (const file of joinedFiles.files) if (file.sha256 !== newest.get(file.path)?.sha256) write.push(file)
  gone.push(...joinedFiles.deleted.filter((path) => newest.has(path)))

  const older = change.base < project.version
  if (write.length === 0 && gone.length === 0) return { saved: false, version: versionJson(await knownVersion(tx, projectId, project.version)), joined: null }

  const after: Sums = new Map(newest)
  for (const path of gone) after.delete(path)
  for (const file of write) after.set(file.path, file)
  const version = await nextVersion(env, tx, actor, project, after, { madeBy, writtenBy, createdAt: new Date(env.now()), message: change.message, named: change.named && change.message !== '', basedOn: change.base, joined: older, restoredFrom: null }, [...write.map(({ path }) => path), ...gone], sizeOf(write))
  await writeFiles(tx, projectId, version.version, [...gone, ...write.filter((file) => newest.has(file.path)).map((file) => file.path)], write)
  await holdsCopies(tx, project, [...gone, ...write.map((file) => file.path)], version.createdAt)
  // what came from Git is written back by the job that read it
  if (madeBy !== 'git') await askGit(env.queue, tx, projectId)
  const known = writtenBy.filter((id) => id !== null)
  await record(env, tx, actor, 'studio.version.saved', projectId, {
    version: version.version, basedOn: change.base, joined: older, madeBy, changedFiles: version.changedCount,
    ...(known.length > 0 && { writtenBy: known.slice(0, STUDIO_WRITERS_MAX) }),
    ...(known.length > STUDIO_WRITERS_MAX && { moreWriters: known.length - STUDIO_WRITERS_MAX }),
  })
  return {
    saved: true,
    version: versionJson(await knownVersion(tx, projectId, version.version)),
    joined: older ? { from: change.base + 1, to: project.version, files: joinedFiles.files.map((file) => file.path) } : null,
  }
}

/**
 * The version that a change was made on was put together with others, so nobody here can tell what is new in it. The page still knows what
 * stood there, and joins its change with the newest version: the same answer as for a place that two people changed, for each whole file.
 */
async function refuseUnknownBase(tx: OrgTx, project: ProjectRow, base: number, sent: Awaited<ReturnType<typeof readSent>>, newest: Sums): Promise<StudioSaved> {
  const different = [...sent.files.filter((file) => newest.get(file.path)?.sha256 !== file.sha256).map(({ path }) => path), ...sent.deleted.filter((path) => newest.has(path))]
  if (different.length === 0) return { saved: false, version: versionJson(await knownVersion(tx, project.id, project.version)), joined: null }
  refuseConflict({ reason: 'same_place_changed', base, currentVersion: project.version, conflicts: different.slice(0, L.conflicts).map((file) => ({ file, path: [], what: 'file' })), total: different.length })
}

const sizeOf = (files: ReadonlyArray<{ sizeBytes: number }>): number => files.reduce((sum, file) => sum + file.sizeBytes, 0)

/** What is too much for a project: one version more, or its files. */
async function isFull(tx: OrgTx, project: ProjectRow, storedBytes: number): Promise<'versions' | 'storedBytes' | null> {
  // it has at most as many versions as the number of the newest one says
  if (project.version >= L.versions && (await countVersions(tx, project.id)) >= L.versions) return 'versions'
  return project.storedBytes + storedBytes > L.storedBytes ? 'storedBytes' : null
}

/**
 * Counts and writes the next version of a project that the caller holds, and makes room for it. The files are the caller's to write. Every
 * version but the first one is made here, so nothing changes a file that somebody locked, or a protected branch.
 */
async function nextVersion(
  env: StudioEnv, tx: OrgTx, actor: StudioActor, project: ProjectRow, after: Sums, about: Pick<NewVersion, 'madeBy' | 'writtenBy' | 'createdAt' | 'message' | 'named' | 'basedOn' | 'joined' | 'restoredFrom'>, changed: readonly string[], storedBytes: number,
): Promise<NewVersion> {
  await refuseLocked(env, tx, project.id, changed)
  await refuseProtected(tx, project.id, actor, changed)
  const size = checkPackage(after)
  const room = { versions: 0, bytes: 0 }
  const ways = [...WAYS_TO_MAKE_ROOM]
  for (let full; (full = await isFull(tx, { ...project, storedBytes: project.storedBytes - room.bytes }, storedBytes)) !== null; ) {
    const way = ways[0]
    if (way === undefined && full === 'versions') refuseLimit('versions', `A project can have at most ${L.versions} versions, and none of these can be put together with others now. Those of the last 24 hours, releases and restored versions always stay.`)
    if (way === undefined) refuseLimit('storedBytes', `All versions of a project can take at most ${L.storedBytes / 1024 / 1024} MB, and none of these can be put together with others now. Those of the last 24 hours, releases and restored versions always stay.`)
    const { versions, bytes } = await makeRoom(tx, project.id, new Date(env.now() - SITTING_IS_OLD_AFTER_MS), [about.basedOn, about.restoredFrom].filter((version) => version !== null), way)
    if (versions === 0) ways.shift()
    room.versions += versions
    room.bytes += bytes
  }
  if (project.version >= L.versionNumber) refuseLimit('versions', `A project can have at most ${L.versions} versions. Make a new project from this one.`)
  if (room.versions > 0) {
    await record(env, tx, { ...actor, audit: { type: 'system', id: null } }, 'studio.versions.put_together', project.id, { versions: room.versions, left: await countVersions(tx, project.id), freedBytes: room.bytes })
  }
  const version: NewVersion = { ...about, createdBy: actor.userId, tokenId: tokenIdOf(actor), version: project.version + 1, fileCount: size.count, sizeBytes: size.sizeBytes, changedCount: changed.length }
  await insertVersion(tx, project.id, version)
  await advanceProject(tx, project.id, version, storedBytes)
  return version
}

/** The files that this save and a save after `base` changed both, with both changes in them. 409 if one of them cannot be joined. */
async function joinBoth(
  tx: OrgTx, project: ProjectRow, { base, before, decided, prefer }: Pick<Change, 'base' | 'before' | 'decided' | 'prefer'>, changed: ReadonlyArray<{ path: string; file: PackageFile | null }>,
): Promise<{ files: PackageFile[]; deleted: string[] }> {
  const paths = changed.map(({ path }) => path)
  const texts = async (version: number): Promise<TextFiles> => new Map((await readFiles(tx, project.id, version, paths, { notes: true })).map((file) => [file.path, file.content]))
  const mine: TextFiles = new Map(changed.flatMap(({ path, file }) => (file ? [[path, file.content] as const] : [])))
  const old: TextFiles = before ? new Map(paths.flatMap((path) => (before.has(path) ? [[path, before.get(path)!] as const] : []))) : await texts(base)
  const theirs = await texts(project.version)
  let joined = await packageReading().join(old, theirs, mine, prefer)
  const chosen = new Map<string, string>()
  const open = new Set(paths)
  if (joined.kind === 'conflict' && decided) {
    for (const file of new Set(joined.conflicts.map((conflict) => conflict.file))) {
      const side = decided(file)
      if (side === null) continue
      const text = (side === 'theirs' ? theirs : mine).get(file)
      if (text !== undefined) chosen.set(file, text)
      open.delete(file)
    }
    const undecided = (files: TextFiles): TextFiles => new Map([...files].filter(([path]) => open.has(path)))
    joined = await packageReading().join(undecided(old), undecided(theirs), undecided(mine))
  }
  if (joined.kind === 'conflict') {
    refuseConflict({ reason: 'same_place_changed', base, currentVersion: project.version, conflicts: joined.conflicts.slice(0, L.conflicts).map(conflictJson), total: joined.conflicts.length })
  }
  const files = [...joined.files, ...chosen].map(([path, content]) => packageFile(path, content))
  const stay = new Set(files.map((file) => file.path))
  return { files, deleted: paths.filter((path) => !stay.has(path)) }
}

function refuseConflict(details: StudioSaveConflict): never {
  throw new ApiError('conflict', details.reason === 'newer_version' ? 'Somebody saved a newer version.' : 'Somebody else changed the same place.', { details })
}

export function conflictJson(conflict: Conflict): StudioConflict {
  const { file, path, what } = conflict
  const values = { ...('base' in conflict && { base: conflict.base }), ...('theirs' in conflict && { theirs: conflict.theirs }), ...('mine' in conflict && { mine: conflict.mine }) }
  const long = Object.values(values).some((value) => (typeof value === 'string' ? value : JSON.stringify(value) ?? '').length > L.conflictValueChars)
  return { file, path, what, ...(long ? { long: true } : values) }
}

/** A new version with the files of an old one. `base` is the newest version that the person saw: a newer one is never taken back unseen. */
export async function restoreVersion(env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string, from: number, input: { base: number; message: string }): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await knownVersion(tx, projectId, from)
  if (input.base !== project.version) refuseConflict({ reason: 'newer_version', base: input.base, currentVersion: project.version, conflicts: [], total: 0 })
  const newest = await sumsOf(tx, projectId, project.version)
  const old = await sumsOf(tx, projectId, from)
  const again = [...old].filter(([path, file]) => newest.get(path)?.sha256 !== file.sha256)
  const ended = [...newest].filter(([path, file]) => old.get(path)?.sha256 !== file.sha256).map(([path]) => path)
  if (again.length === 0 && ended.length === 0) return { saved: false, version: versionJson(await knownVersion(tx, projectId, project.version)), joined: null }

  const about = { madeBy: 'person' as const, createdAt: new Date(env.now()), message: input.message, basedOn: project.version, joined: false, restoredFrom: from }
  const changed = [...new Set([...ended, ...again.map(([path]) => path)])]
  const version = await nextVersion(env, tx, actor, project, old, about, changed, sizeOf(again.map(([, file]) => file)))
  await writeFiles(tx, projectId, version.version, ended, [])
  await takeAgain(tx, projectId, version.version, from, again.map(([path]) => path))
  await holdsCopies(tx, project, changed, version.createdAt)
  await askGit(env.queue, tx, projectId)
  await record(env, tx, actor, 'studio.version.restored', projectId, { version: version.version, restoredFrom: from, changedFiles: changed.length })
  return { saved: true, version: versionJson(await knownVersion(tx, projectId, version.version)), joined: null }
}
