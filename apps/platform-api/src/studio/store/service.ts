/**
 * The app store of Studio (#1775, docs/agents/app-store.md): what somebody puts in for the whole organisation, who sees it when, and what a
 * project that was made from it has to do with it afterwards.
 *
 * - **A version is a copy.** What happens to the project that it comes from, or to the entry, changes no project that was made from it.
 * - **Nobody but its author and the approvers knows of what is not approved.** For everybody else it is 404.
 * - **A project of some people** (ORG-1) is put in by whoever manages it, who says that everybody may see it. The entry never names it to the others.
 * - **A unit has entries of its own** (ORG-3): a project of a unit becomes one of these, for the people of the unit. An approver needs the right
 *   to release there. What brings it to more people is for whoever manages the project, who says so.
 * - **The words keep their authors.** Whoever wrote something in a version cannot approve the release of a project that begins with it, or
 *   that took a newer version of it (STU-8).
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a text of the package.
 */
import { bytesOfWords, wordsOf } from '@nexgile/agent-spec/files'
import type { ReadyId } from '@nexgile/agent-spec/app-store'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_PROJECT_RIGHTS, STUDIO_STORE_LIMITS as L, type StudioComparison, type StudioFileInput, type StudioProject, type StudioProjectOrigin, type StudioSaved, type StudioStoreEntry, type StudioStoreList,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { withoutClosedQuotes } from '../comparison/service.ts'
import { originOfGiven, record as recordOfGiven, toUse } from '../given/service.ts'
import { filesShown } from '../given/store.ts'
import { refuseChange } from '../branches/check.ts'
import { packageFile } from '../projects/files.ts'
import { createProject, knownVersion, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { readFiles as readProject } from '../projects/store.ts'
import { type TellEnv, tellAppDecided, tellAppWaits } from '../second-person.ts'
import { packageReading } from '../reading/index.ts'
import { writersSinceRelease } from '../releases/service.ts'
import { noProjectRight } from '../rights.ts'
import { noUnitRight, requireIn } from '../units/rights.ts'
import { holdTree, isUnder, mayInUnit } from '../units/store.ts'
import * as db from './store.ts'

/** Who asks. `approves`: has the right `studio.store.approve`. */
export interface Caller extends StudioActor {
  userId: string
  approves: boolean
}

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, by: StudioActor, action: A, entryId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_store_entry', id: entryId }, outcome: 'success', ...by.meta, details }, tx)
}

/** What of the store is there beside the organisation's own: the ready projects for one industry (`studio.gaps.lib`), and what other organisations gave (`givenIsOn`). */
export interface Beside {
  industries: boolean
  given: boolean
}

const noEntry = () => new ApiError('not_found', 'This is not in the store.')
const noVersion = () => new ApiError('not_found', 'The store has no such version of it.')
const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
function refuseLimit(limit: string, max: number, message: string): never {
  throw new ApiError('limit_reached', message, { details: { limit, max } })
}

// ── who sees what ────────────────────────────────────────────────────────────

/** Whether the person decides about this entry: a unit lets those who may release in it. */
const approvesIt = (by: Caller, row: db.EntryRow): boolean => by.approves && mayInUnit(row, 'release')
const seesOpen = (by: Caller, row: db.EntryRow, version: db.VersionRow): boolean => approvesIt(by, row) || version.putInBy === by.userId

/** What the caller sees of these entries: nothing of one that is withdrawn, or of which nothing is approved, unless it is theirs to know. */
async function shown(tx: OrgTx, by: Caller, rows: readonly db.EntryRow[]): Promise<StudioStoreEntry[]> {
  const versions = Map.groupBy(await db.newestOf(tx, rows.map(({ id }) => id)), ({ entryId }) => entryId)
  return rows.flatMap((row) => {
    if (row.withdrawnAt && !approvesIt(by, row)) return []
    const of = versions.get(row.id) ?? []
    const newest = of.find(({ state }) => state === 'approved') ?? null
    const open = of.find((version) => version.state !== 'approved' && seesOpen(by, row, version)) ?? null
    return newest || open ? [db.entryJson(row, newest, open)] : []
  })
}

async function oneShown(tx: OrgTx, by: Caller, row: db.EntryRow | null): Promise<StudioStoreEntry> {
  const [entry] = row ? await shown(tx, by, [row]) : []
  if (!entry) throw noEntry()
  return entry
}

/** The entry, held until the end of the transaction, when the caller sees it. */
async function hold(tx: OrgTx, by: Caller, entryId: string): Promise<{ row: db.EntryRow; entry: StudioStoreEntry }> {
  const row = await db.lockEntry(tx, entryId)
  return { entry: await oneShown(tx, by, row), row: row! }
}

/** The same for whoever decides about it. The route has asked for the role. */
async function holdToDecide(tx: OrgTx, by: Caller, entryId: string): Promise<{ row: db.EntryRow; entry: StudioStoreEntry }> {
  const held = await hold(tx, by, entryId)
  if (!approvesIt(by, held.row)) throw noUnitRight('studio.store.approve', held.row.unitId)
  return held
}

/** A version that the caller sees. An approved one stays there for whoever has a project with it, also when the entry is withdrawn. */
async function visible(tx: OrgTx, by: Caller, entryId: string, number: number): Promise<db.VersionRow> {
  const [row, version] = [await db.findEntry(tx, entryId), await db.findVersion(tx, entryId, number)]
  if (!row || (row.withdrawnAt && !approvesIt(by, row))) throw noEntry()
  if (!version || (version.state !== 'approved' && !seesOpen(by, row, version))) {
    // one of which the caller sees nothing at all is not there, whatever number they ask for
    await oneShown(tx, by, row)
    throw noVersion()
  }
  return version
}

export async function listStore(tx: OrgTx, by: Caller): Promise<StudioStoreList> {
  return { entries: await shown(tx, by, await db.listEntries(tx)), limit: L.entries }
}

export async function packageOf(tx: OrgTx, by: Caller, entryId: string, number: number) {
  await visible(tx, by, entryId, number)
  return { number, files: (await db.readFiles(tx, entryId, number)).map(({ path, content }) => packageFile(path, content)) }
}

const textsOf = (files: ReadonlyArray<{ path: string; content: string }>) => files.map(({ path, content }): [string, string] => [path, content])

/** What is different between two versions of an entry. */
export async function compareStore(tx: OrgTx, by: Caller, entryId: string, { from, to }: { from: number; to: number }): Promise<StudioComparison> {
  await visible(tx, by, entryId, from)
  await visible(tx, by, entryId, to)
  const [before, after] = [textsOf(await db.readFiles(tx, entryId, from)), textsOf(await db.readFiles(tx, entryId, to))]
  const compared = await packageReading().compare({ before, after, histories: [], backwards: from > to })
  if (!compared) throw new ApiError('limit_reached', 'These versions are too large to compare in words. Look at their files.', { details: { limit: 'comparison', reason: 'too_large' } })
  return { from, to, versions: [], ...compared, changes: await withoutClosedQuotes(tx, by.userId, compared.changes) }
}

// ── into the store ───────────────────────────────────────────────────────────

const digestOf = (files: ReadonlyArray<{ path: string; sha256: string }>): string =>
  new Bun.CryptoHasher('sha256').update(JSON.stringify(files.map(({ path, sha256 }) => [path, sha256]))).digest('hex')

export interface PutIn {
  projectId: string
  version: number
  entryId?: string | undefined
  title: string
  description: string
  area: db.VersionRow['area']
  note: string
  /** The person knows that only some people see the project, and that everybody sees what is in the store. */
  ofPrivate: boolean
}

export async function putIn(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, input: PutIn): Promise<StudioStoreEntry> {
  // a unit cannot be closed meanwhile, and the project stays in it
  await holdTree(tx, 'use')
  const project = await openProject(tx, input.projectId)
  // more people see what is in the store (ORG-1, ORG-3), so this is for whoever says who sees the project, and they have to mean it
  const into = input.entryId ? await db.findEntry(tx, input.entryId) : null
  const isWider = into !== null && !(await isUnder(tx, into.unitId, project.unitId))
  if (project.access === 'people' || isWider) {
    if (project.entry !== STUDIO_PROJECT_RIGHTS.length) throw noProjectRight('studio.project.share', project.id)
    if (!input.ofPrivate) {
      throw conflict('private_project', `Only ${project.access === 'people' ? 'some people' : 'the people of its unit'} see this project. ${(into ?? project).unitId === null ? 'Everybody in the organisation' : 'Everybody in the unit'} can see and copy what is in the store. Say that you want that.`)
    }
  }
  const place = into ? into.unitId : project.unitId
  // somebody may be asked for help in one project alone, and does not see its unit
  if (!into && place !== null && project.unitName === null) throw noUnitRight('studio.project.create', place)
  await requireIn(tx, by, place, 'change', 'studio.project.create')
  await knownVersion(tx, input.projectId, input.version)
  const shelved = await packageReading().shelve({ files: textsOf(await readProject(tx, input.projectId, input.version)), people: await db.membersOf(tx) })
  if (!shelved) throw new ApiError('limit_reached', 'This project is too large to be checked for the store.', { details: { limit: 'studio_store_check', reason: 'too_large' } })
  if (!shelved.ok) {
    const { reason, total } = shelved.refusal
    throw new ApiError('validation_failed', reason === 'mistakes' ? `The check of the package found ${total} errors.` : `${total} places hold something that must not be in the store.`, { details: { ...shelved.refusal } })
  }
  const files = shelved.files.map(([path, content]) => packageFile(path, content))
  const [digest, sizeBytes] = [digestOf(files), files.reduce((sum, file) => sum + file.sizeBytes, 0)]

  const room = await db.roomOf(tx)
  const at = new Date(env.now())
  let entry: db.EntryRow | null = null
  let before: db.VersionRow | undefined
  if (input.entryId) {
    const { row, entry: seen } = await hold(tx, by, input.entryId)
    if (row.withdrawnAt) throw conflict('withdrawn', 'This was taken out of the store. Bring it back first.')
    const [open] = (await db.newestOf(tx, [row.id])).filter(({ state }) => state !== 'approved')
    if (open?.state === 'waiting' && open.putInBy !== by.userId) throw conflict('waiting', 'Somebody else has put in a version that waits for its approval.', { number: open.number })
    const { newest } = seen
    const same = newest && newest.title === input.title && newest.description === input.description && newest.area === input.area
    if (same && (await db.findVersion(tx, row.id, newest.number))?.digest === digest) throw conflict('nothing_new', `This is what version ${newest.number} in the store says already.`, { number: newest.number })
    // one at a time is open: the newer one takes its place
    before = open
    if (open) {
      await db.deleteVersion(tx, row.id, open.number)
      room.sizeBytes -= open.sizeBytes
    }
    entry = row
  } else if (room.entries >= L.entries) refuseLimit('studio_store_entries', L.entries, `The store of an organisation can have at most ${L.entries} projects. Delete one that nobody needs.`)
  if (room.sizeBytes + sizeBytes > L.storedBytes) refuseLimit('studio_store_bytes', L.storedBytes, `The store of an organisation can have at most ${L.storedBytes / 1024 / 1024} MB. Delete a project that nobody needs.`)

  const id = entry?.id ?? Bun.randomUUIDv7()
  if (!entry) await db.insertEntry(tx, { id, userId: by.userId, at, unitId: project.unitId })
  const number = (entry?.lastNumber ?? 0) + 1
  await db.insertVersion(tx, id, input.projectId, {
    number, title: input.title, description: input.description, area: input.area, note: input.note, projectVersion: input.version, summary: shelved.summary, digest, sizeBytes,
    files: files.map(({ path, content }) => ({ path, content })), userId: by.userId, at, writtenBy: await writersSinceRelease(tx, input.projectId, input.version),
  })
  await record(env, tx, by, 'studio.store.put_in', id, { number, projectId: input.projectId, version: input.version, files: files.length, sizeBytes })
  const row = (await db.findEntry(tx, id))!
  // whoever may approve it themselves asks nobody, and one that takes the place of what was put in today and waits is no new question
  const isAsked = before?.state === 'waiting' && before.putInAt.toISOString().slice(0, 10) === at.toISOString().slice(0, 10)
  if (!approvesIt(by, row) && !isAsked) await tellAppWaits(env, tx, by.userId, { id, unitId: row.unitId, name: input.title, number })
  return oneShown(tx, by, row)
}

export async function decide(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, entryId: string, number: number, { decision, reason }: { decision: 'approve' | 'refuse'; reason: string }): Promise<StudioStoreEntry> {
  const { entry } = await holdToDecide(tx, by, entryId)
  const version = await db.findVersion(tx, entryId, number)
  if (!version) throw noVersion()
  const state = decision === 'approve' ? 'approved' : 'refused'
  // a second click finds it done
  if (version.state === state) return entry
  if (version.state !== 'waiting') throw conflict('decided', 'Somebody else has decided about this version.', { state: version.state })
  await db.setDecided(tx, entryId, number, { state, userId: by.userId, at: new Date(env.now()), reason })
  if (state === 'approved') await db.forgetOldest(tx, entryId, L.versions)
  await record(env, tx, by, 'studio.store.decided', entryId, { number, decision })
  await tellAppDecided(env, tx, by.userId, { id: entryId, name: version.title, number, putInBy: version.putInBy }, decision)
  return oneShown(tx, by, await db.findEntry(tx, entryId))
}

/** Takes away a version that is not approved. An entry of which nothing else is there goes with it. */
export async function takeBack(env: StudioEnv, tx: OrgTx, by: Caller, entryId: string, number: number): Promise<void> {
  const { entry } = await hold(tx, by, entryId)
  if (entry.open?.number !== number) throw (await db.findVersion(tx, entryId, number))?.state === 'approved' ? conflict('decided', 'This version is approved. The whole project can be taken out of the store.', { state: 'approved' }) : noVersion()
  if (entry.newest) await db.deleteVersion(tx, entryId, number)
  else await db.deleteEntry(tx, entryId)
  await record(env, tx, by, 'studio.store.taken_back', entryId, { number })
}

export async function withdraw(env: StudioEnv, tx: OrgTx, by: Caller, entryId: string, to: 'out' | 'in'): Promise<StudioStoreEntry> {
  const { row, entry } = await holdToDecide(tx, by, entryId)
  if ((row.withdrawnAt !== null) === (to === 'out')) return entry
  await db.markWithdrawn(tx, entryId, to === 'out' ? { userId: by.userId, at: new Date(env.now()) } : null)
  await record(env, tx, by, to === 'out' ? 'studio.store.withdrawn' : 'studio.store.brought_back', entryId, {})
  return oneShown(tx, by, await db.findEntry(tx, entryId))
}

/** For good. The projects that were made from it stay, and no longer know where they come from. */
export async function deleteFromStore(env: StudioEnv, tx: OrgTx, by: Caller, entryId: string): Promise<void> {
  const { row } = await holdToDecide(tx, by, entryId)
  if (!row.withdrawnAt) throw conflict('in_store', 'Take it out of the store first.')
  await db.deleteEntry(tx, entryId)
  await record(env, tx, by, 'studio.store.deleted', entryId, { uses: row.uses })
}

// ── out of the store ─────────────────────────────────────────────────────────

export type From = { ready: string } | { entryId: string; number: number } | { givenId: string; number: number }

/** A new project with these files. The package is called as the project is. */
export async function useFromStore(env: StudioEnv, tx: OrgTx, by: Caller, beside: Beside, { from, title, description, message, unitId }: { from: From; title: string; description: string; message: string; unitId?: string | null | undefined }): Promise<StudioProject> {
  let unitOf: string | null = null
  let files: StudioFileInput[]
  let writtenBy: Array<string | null> = []
  if ('ready' in from) files = await readyFiles(from.ready, beside.industries)
  else if ('givenId' in from) {
    if (!beside.given) throw noEntry()
    ;({ files, writers: writtenBy } = await toUse(tx, from.givenId, from.number, from.number - 1))
  } else {
    const version = await visible(tx, by, from.entryId, from.number)
    if (version.state !== 'approved') throw conflict('waiting', 'This version is not approved yet.')
    // an approver sees what is withdrawn, and nobody begins with it any more
    const entry = await db.findEntry(tx, from.entryId)
    if (entry?.withdrawnAt) throw conflict('withdrawn', 'This was taken out of the store.')
    unitOf = entry?.unitId ?? null
    files = await db.readFiles(tx, from.entryId, from.number)
    writtenBy = await db.writersOf(tx, from.entryId, from.number, from.number - 1)
  }
  const project = await createProject(env, tx, by, { title, description, message, files: await called(files, title) }, { writtenBy, unitId, unitOf })
  await db.setOrigin(tx, project.id, 'ready' in from ? { readyId: from.ready } : from, new Date(env.now()))
  if ('entryId' in from) await record(env, tx, by, 'studio.store.used', from.entryId, { number: from.number, projectId: project.id })
  if ('givenId' in from) await recordOfGiven(env, tx, by, 'studio.given.used', from.givenId, { number: from.number, projectId: project.id })
  return project
}

async function readyFiles(id: string, withIndustries: boolean): Promise<StudioFileInput[]> {
  const { filesOfReady, INDUSTRY_READY_IDS, isReadyId } = await import('@nexgile/agent-spec/app-store')
  if (!isReadyId(id) || (!withIndustries && (INDUSTRY_READY_IDS as readonly string[]).includes(id))) throw new ApiError('not_found', 'There is no such ready project.')
  return [...(await filesOfReady(id satisfies ReadyId))].map(([path, bytes]) => ({ path, content: wordsOf(bytes) }))
}

const HEAD = 'agent-package.yaml'
async function called(files: readonly StudioFileInput[], title: string): Promise<StudioFileInput[]> {
  const [{ bytesOfDraft, valueOfFile }, { idFrom }] = await Promise.all([import('@nexgile/agent-spec/files'), import('@nexgile/agent-spec/edit')])
  return files.map((file) => {
    if (file.path !== HEAD) return file
    const bytes = bytesOfWords(file.content)
    const value = valueOfFile(HEAD, bytes) as { name: string }
    return { path: HEAD, content: wordsOf(bytesOfDraft(HEAD, { ...value, name: idFrom(title, value.name, new Set()), title }, bytes)) }
  })
}

export async function originOf(tx: OrgTx, by: Caller, beside: Beside, projectId: string): Promise<StudioProjectOrigin> {
  await openProject(tx, projectId)
  const origin = await db.findOrigin(tx, projectId)
  if (!origin) return { origin: null }
  if (origin.readyId !== null) return { origin: { ready: origin.readyId } }
  if (origin.givenId !== null) return { origin: await originOfGiven(tx, origin.givenId, origin.number!, beside.given) }
  const { entryId, number } = origin as { entryId: string; number: number }
  const row = await db.findEntry(tx, entryId)
  // it belongs to a unit that the person does not see
  if (!row) return { origin: null }
  const newest = (await db.newestOf(tx, [entryId])).find(({ state }) => state === 'approved')
  // whoever is no approver does not hear that it was withdrawn, only that nothing new is there
  if (!newest) return { origin: null }
  const isNewer = !row.withdrawnAt && newest.number > number
  return {
    origin: {
      entryId, number, title: newest.title,
      newer: isNewer ? { number: newest.number, at: newest.decidedAt!.toISOString(), note: newest.note, comparable: (await db.findVersion(tx, entryId, number)) !== null } : null,
    },
  }
}

/** The version that the project has, and the one to take. */
interface Kept {
  before(): Promise<Array<{ path: string; content: string }>>
  after(): Promise<{ files: Array<{ path: string; content: string }>; writers: string[] }>
}
async function ownVersions(tx: OrgTx, by: Caller, entryId: string, has: number, wanted: number): Promise<Kept> {
  const version = await visible(tx, by, entryId, wanted)
  if (version.state !== 'approved') throw conflict('waiting', 'This version is not approved yet.')
  return {
    before: () => db.readFiles(tx, entryId, has),
    after: async () => ({ files: await db.readFiles(tx, entryId, wanted), writers: (await db.writersOf(tx, entryId, wanted, has)).filter((id) => id !== null) }),
  }
}
async function givenVersions(tx: OrgTx, givenId: string, has: number, wanted: number): Promise<Kept> {
  const { files, writers } = await toUse(tx, givenId, wanted, has)
  return { before: async () => (await filesShown(tx, givenId, has)) ?? [], after: async () => ({ files, writers }) }
}

/** Takes what a newer version changed into a project that was made from an older one. What the project changed itself stays. */
export async function takeNewer(env: StudioEnv, tx: OrgTx, by: Caller, beside: Beside, projectId: string, input: { base: number; number: number; conflicts: 'ask' | 'ours'; message: string }): Promise<StudioSaved> {
  const project = await openProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  const origin = await db.findOrigin(tx, projectId)
  if (!origin || origin.number === null || (origin.entryId === null && (origin.givenId === null || !beside.given))) throw conflict('no_origin', 'This project was not made from a project of the store.')
  const kept = origin.givenId === null ? await ownVersions(tx, by, origin.entryId!, origin.number, input.number) : await givenVersions(tx, origin.givenId, origin.number, input.number)
  if (input.number <= origin.number) throw conflict('has_it', 'This project has the changes of this version already.', { number: origin.number })
  if (input.base !== project.version) throw new ApiError('conflict', 'Somebody saved a newer version.', { details: { reason: 'newer_version', base: input.base, currentVersion: project.version, conflicts: [], total: 0 } })
  const before = new Map(textsOf(await kept.before()))
  if (before.size === 0) throw conflict('not_kept', 'The store no longer has the version that this project was made from, so nobody can tell what is new. Make a new project from it.')
  const { files, writers } = await kept.after()
  const there = new Set(files.map(({ path }) => path))
  const saved = await saveVersion(env, tx, by, projectId, {
    base: input.base, message: input.message, files, deleted: [...before.keys()].filter((path) => !there.has(path)), before, ...(input.conflicts === 'ours' && { prefer: 'theirs' as const }),
  }, 'person', writers)
  await db.setOrigin(tx, projectId, { ...origin, number: input.number }, new Date(env.now()))
  const details = { projectId, from: origin.number, number: input.number, version: saved.version.version }
  if (origin.givenId === null) await record(env, tx, by, 'studio.store.newer_taken', origin.entryId!, details)
  else await recordOfGiven(env, tx, by, 'studio.given.newer_taken', origin.givenId, details)
  return saved
}
