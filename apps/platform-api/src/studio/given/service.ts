/**
 * Projects that organisations give to each other (LIB-4, docs/agents/given-projects.md): what goes out, who sees it when, and what a project that was made from one has to do with it afterwards.
 *
 * - **Nobody outside sees anything before a person at Nexgile said yes**, and then only the version that was sent: the title, the words and the files of one approved version of the organisation's own store.
 *   The database holds that line, not this program (`studio_given_shown`, `studio_given_files`).
 * - **An owner allows it once.** Without that nobody sends anything, and what waits is taken back when the owner stops it.
 * - **A program looks first** (`check.ts`). What it finds is told to whoever sends it, with the file and the line, and nothing is sent.
 * - **A version is a copy**, like one of the store: a project that was made from it stays as it is, also when the maker takes it back.
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a text of the package, or a reason.
 */
import { findProjects } from '@nexgile/agent-spec/app-store'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_GIVEN_LIMITS as L, type StudioComparison, type StudioGivenList, type StudioGivenNote, type StudioGivenOne, type StudioGivenQuery, type StudioGivenReported, type StudioGiving, type StudioGivingProject,
  type StudioProjectOrigin,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { withoutClosedQuotes } from '../comparison/service.ts'
import { packageFile } from '../projects/files.ts'
import { person } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { Caller } from '../store/service.ts'
import { findEntry, findVersion as findInStore, membersOf, readFiles as filesInStore } from '../store/store.ts'
import { noUnitRight } from '../units/rights.ts'
import { mayInUnit } from '../units/store.ts'
import { conflict, type GivenEnv, noGiven, noGivenVersion } from './env.ts'
import { GIVEN_ENDED_JOB } from './jobs.ts'
import * as db from './store.ts'

export function record<A extends AuditAction>(env: Pick<GivenEnv, 'audit'>, tx: OrgTx, by: Pick<Caller, 'audit' | 'meta'>, action: A, givenId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_given_project', id: givenId }, outcome: 'success', ...by.meta, details }, tx)
}

// ── what others gave ─────────────────────────────────────────────────────────

/** What a search looks at beside the title and the description. */
const wordsOf = ({ maker, area, industry, summary }: db.ShownRow): string => [maker, area, industry ?? '', ...summary.needs.connections.map(({ title }) => title), summary.flow?.title ?? ''].join(' ').replaceAll('-', ' ')

export async function listGiven(tx: OrgTx, { find, area, industry, alone, after }: z.output<typeof StudioGivenQuery>): Promise<StudioGivenList> {
  const all = await db.listShown(tx)
  const fitting = all.filter((one) => (!area || one.area === area) && (!industry || one.industry === industry) && (!alone || one.summary.needs.connections.length === 0))
  const { list, isNear } = findProjects(fitting, find, (one) => ({ title: one.title, description: one.description, words: wordsOf(one) }))
  const page = list.slice(after, after + L.page)
  return { projects: page.map(db.shownJson), found: list.length, all: all.length, isNear, next: after + page.length < list.length ? after + page.length : null }
}

/** The approved versions of one, the newest first. The same 404 for one that waits, one that was taken back, and one that never was. */
async function shownVersions(tx: OrgTx, givenId: string): Promise<[db.ShownRow, ...db.ShownRow[]]> {
  const [newest, ...older] = await db.versionsShown(tx, givenId)
  if (!newest) throw noGiven()
  return [newest, ...older]
}
async function shownVersion(tx: OrgTx, givenId: string, number: number): Promise<db.ShownRow> {
  const version = (await shownVersions(tx, givenId)).find((one) => one.number === number)
  if (!version) throw noGivenVersion()
  return version
}
const filesOf = async (tx: OrgTx, givenId: string, number: number) => {
  await shownVersion(tx, givenId, number)
  const files = await db.filesShown(tx, givenId, number)
  if (!files) throw noGivenVersion()
  return files
}
const textsOf = (files: ReadonlyArray<{ path: string; content: string }>) => files.map(({ path, content }): [string, string] => [path, content])

export async function oneGiven(tx: OrgTx, by: Caller, givenId: string): Promise<StudioGivenOne> {
  const versions = await shownVersions(tx, givenId)
  return {
    project: db.shownJson(versions[0]),
    versions: versions.map(({ number, note, checkedAt }) => ({ number, note, checkedAt: checkedAt.toISOString() })),
    reported: (await db.reportsOf(tx, givenId, by.userId, L.reports)).map(db.reportJson),
  }
}

export const packageOfGiven = async (tx: OrgTx, givenId: string, number: number) => ({ number, files: (await filesOf(tx, givenId, number)).map(({ path, content }) => packageFile(path, content)) })

/** What is different between two versions, in words. */
export async function compareFiles(before: Array<[string, string]>, after: Array<[string, string]>, { from, to }: { from: number; to: number }): Promise<StudioComparison> {
  const compared = await packageReading().compare({ before, after, histories: [], backwards: from > to })
  if (!compared) throw new ApiError('limit_reached', 'These versions are too large to compare in words. Look at their files.', { details: { limit: 'comparison', reason: 'too_large' } })
  return { from, to, versions: [], ...compared }
}
export async function compareGiven(tx: OrgTx, by: Caller, givenId: string, between: { from: number; to: number }): Promise<StudioComparison> {
  const compared = await compareFiles(textsOf(await filesOf(tx, givenId, between.from)), textsOf(await filesOf(tx, givenId, between.to)), between)
  return { ...compared, changes: await withoutClosedQuotes(tx, by.userId, compared.changes) }
}

/** Tells the people at Nexgile that something is wrong with it. Its maker does not hear who said so. */
export async function reportGiven(env: GivenEnv, tx: OrgTx, by: Caller, givenId: string, { number, kind, words }: { number: number; kind: StudioGivenReported['kind']; words: string }): Promise<StudioGivenReported> {
  const { title } = await shownVersion(tx, givenId, number)
  const waiting = (await db.reportsOf(tx, givenId, by.userId, L.reports)).find((one) => one.answeredAt === null && one.number === number && one.kind === kind && one.words === words)
  // a second click finds it done
  if (waiting) return db.reportJson(waiting)
  if ((await db.openReports(tx, givenId)) >= L.reports) throw new ApiError('limit_reached', `Nexgile looks at ${L.reports} reports of your organisation about this project already. Wait for an answer.`, { details: { limit: 'studio_given_reports', max: L.reports } })
  const [id, at] = [Bun.randomUUIDv7(), new Date(env.now())]
  await db.insertReport(tx, { id, givenId, title, number, kind, words, userId: by.userId, at })
  await record(env, tx, by, 'studio.given.reported', givenId, { number, kind })
  return { id, givenId, title, number, kind, words, at: at.toISOString(), answer: null }
}

// ── into a project here ──────────────────────────────────────────────────────

/** The files of a version for a new project, or for one that takes what is new in it, and who of this organisation wrote in them: they do not approve its release. */
export async function toUse(tx: OrgTx, givenId: string, number: number, after = 0): Promise<{ title: string; files: Array<{ path: string; content: string }>; writers: string[] }> {
  const { title } = await shownVersion(tx, givenId, number)
  return { title, files: await filesOf(tx, givenId, number), writers: await db.writersHere(tx, givenId, number, after) }
}

/** What a project was made from. `on`: the way is open; while it is not, the page says only where the project comes from. */
export async function originOfGiven(tx: OrgTx, givenId: string, number: number, on: boolean): Promise<NonNullable<StudioProjectOrigin['origin']>> {
  const state = await db.originState(tx, givenId)
  if (!state) return { givenId, number, title: null, maker: null, newer: null, ended: { by: 'maker', at: null, reason: '' } }
  const { title, maker, endedAt, endedAs, endReason } = state
  if (endedAt) return { givenId, number, title, maker, newer: null, ended: { by: endedAs!, at: endedAt.toISOString(), reason: endReason } }
  const versions = on ? await db.versionsShown(tx, givenId) : []
  const [newest] = versions
  return {
    givenId, number, title, maker, ended: null,
    newer: newest && newest.number > number ? { number: newest.number, at: newest.checkedAt.toISOString(), note: newest.note, comparable: versions.some((one) => one.number === number) } : null,
  }
}

// ── what the organisation gives ──────────────────────────────────────────────

/** What the caller sees of these: a version that waits or was refused is for who sent it, and for who may send. */
async function givingOf(tx: OrgTx, by: Caller, rows: readonly db.GivenRow[]): Promise<StudioGivingProject[]> {
  const versions = Map.groupBy(await db.newestOf(tx, rows.map(({ id }) => id)), ({ givenId }) => givenId)
  return rows.flatMap((row): StudioGivingProject[] => {
    const of = versions.get(row.id) ?? []
    const open = of.find(({ state, sentBy }) => (state === 'waiting' || state === 'refused') && (by.approves || sentBy === by.userId))
    const newest = of.find(({ state }) => state === 'approved')
    const last = of.find(({ state }) => state === 'ended')
    if (!open && !newest && !last) return []
    return [{
      id: row.id, entryId: row.entryId, newest: newest ? db.versionJson(newest) : null, open: open ? db.versionJson(open) : null, uses: row.uses,
      // a version that waits can stand beside the end of the one before
      ended: row.endedAt && last ? { by: row.endedAs!, person: row.endedAs === 'maker' ? person(row.endedBy, row.endedByName) : null, at: row.endedAt.toISOString(), reason: row.endReason, title: last.title } : null,
    }]
  })
}

export async function giving(tx: OrgTx, by: Caller, checks: boolean): Promise<StudioGiving> {
  const allowed = await db.findGiving(tx)
  return {
    allowed: allowed && { by: person(allowed.allowedBy, allowed.allowedByName), at: allowed.allowedAt.toISOString() },
    maker: (await db.makerOf(tx)).name, projects: await givingOf(tx, by, await db.listGiven(tx)), reported: (await db.reportsOf(tx, null, by.userId, L.reported)).map(db.reportJson), limit: L.projects, checks,
  }
}

/** An owner lets projects of the organisation go out, or stops it: what waits is taken back then. What everybody sees stays until somebody takes it back. */
export async function allowGiving(env: GivenEnv, tx: OrgTx, by: Caller, isAllowed: boolean): Promise<void> {
  await db.holdGiving(tx)
  if (((await db.findGiving(tx)) !== null) === isAllowed) return
  if (isAllowed) {
    if ((await db.makerOf(tx)).personal) throw conflict('personal_space', 'What goes to other organisations comes from an organisation, which answers for it.')
    await db.allowGiving(tx, by.userId, new Date(env.now()))
    await env.audit.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.giving.allowed', target: { type: 'org', id: tx.orgId }, outcome: 'success', ...by.meta, details: {} }, tx)
    return
  }
  await db.stopGiving(tx)
  const rows = await db.listGiven(tx)
  const waiting = (await db.newestOf(tx, rows.map(({ id }) => id))).filter(({ state }) => state === 'waiting')
  for (const { givenId, number } of waiting) await takeVersionBack(env, tx, by, (await db.lockGiven(tx, { id: givenId }))!, number)
  await env.audit.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.giving.stopped', target: { type: 'org', id: tx.orgId }, outcome: 'success', ...by.meta, details: { takenBack: waiting.length } }, tx)
}

const digestOf = (files: ReadonlyArray<{ path: string; sha256: string }>): string => new Bun.CryptoHasher('sha256').update(JSON.stringify(files.map(({ path, sha256 }) => [path, sha256]))).digest('hex')

export interface Send {
  entryId: string
  number: number
  industry: db.VersionRow['industry']
  licence: db.VersionRow['licence']
  note: string
}

/** Sends a version of the organisation's own store to the people at Nexgile, when the program finds nothing that stops it. */
export async function send(env: GivenEnv, tx: OrgTx, by: Caller, { entryId, number, industry, licence, note }: Send): Promise<StudioGivingProject> {
  await db.holdGiving(tx)
  if (!(await db.findGiving(tx))) throw conflict('not_allowed', 'An owner has to allow first that projects go to other organisations.')
  const entry = await findEntry(tx, entryId)
  if (!entry) throw noGiven()
  if (!mayInUnit(entry, 'release')) throw noUnitRight('studio.store.approve', entry.unitId)
  if (entry.withdrawnAt) throw conflict('withdrawn', 'This was taken out of the store. Bring it back first.')
  const version = await findInStore(tx, entryId, number)
  if (!version) throw noGivenVersion()
  if (version.state !== 'approved') throw conflict('not_approved', 'This version is not approved in your own store yet.')

  const given = await db.lockGiven(tx, { entryId })
  const versions = given ? await db.newestOf(tx, [given.id]) : []
  const open = versions.find(({ state }) => state === 'waiting' || state === 'refused')
  if (open?.state === 'waiting') throw conflict('waiting', `Version ${open.storeNumber} of it waits for the check already. Take it back first.`, { number: open.storeNumber })
  const newest = versions.find(({ state }) => state === 'approved')
  const { title, description, area } = version
  if (newest && newest.digest === version.digest && [newest.title, newest.description, newest.area, newest.industry, newest.licence].join('\n') === [title, description, area, industry, licence].join('\n')) {
    throw conflict('nothing_new', 'Everybody sees exactly this already.')
  }

  const files = await filesInStore(tx, entryId, number)
  const looked = await packageReading().lookBeforeGiving({ files: textsOf(files), people: await membersOf(tx), licence, beside: { title, description, note } })
  if (!looked) throw new ApiError('limit_reached', 'This project is too large to be checked for other organisations.', { details: { limit: 'studio_given_check', reason: 'too_large' } })
  if (!looked.ok) throw new ApiError('validation_failed', `The program found ${looked.refusal.total} places that must not go to other organisations.`, { details: { ...looked.refusal } })
  const tested = await db.testsOfVersion(tx, entry.projectId, version.projectVersion)
  if (tested === 'failed') throw new ApiError('validation_failed', 'The tests of this version failed the last time that somebody ran them.', { details: { reason: 'not_for_others', places: [{ code: 'failing_test', file: 'tests/', line: null, text: null }], total: 1 } })
  const notes: StudioGivenNote[] = [...(tested === null ? [{ code: 'tests_not_run' as const, file: 'tests/', line: null, text: null }] : []), ...looked.notes].slice(0, L.places)

  const room = await db.roomOf(tx)
  if (!newest && !open && room.projects >= L.projects) throw new ApiError('limit_reached', `An organisation can give at most ${L.projects} projects at the same time. Take one back first.`, { details: { limit: 'studio_given_projects', max: L.projects } })
  if (room.sizeBytes - (open?.sizeBytes ?? 0) + version.sizeBytes > L.storedBytes) {
    throw new ApiError('limit_reached', `What an organisation gives can have at most ${L.storedBytes / 1024 / 1024} MB. Take a project back first.`, { details: { limit: 'studio_given_bytes', max: L.storedBytes } })
  }
  const at = new Date(env.now())
  const id = given?.id ?? Bun.randomUUIDv7()
  if (!given) await db.insertGiven(tx, { id, entryId, userId: by.userId, at })
  // the one that was refused makes room
  if (open) await db.deleteVersion(tx, id, open.number)
  const next = (given?.lastNumber ?? 0) + 1
  await db.insertVersion(tx, id, entryId, {
    number: next, title, description, area, industry, licence, note, storeNumber: number, summary: looked.summary, notes, sizeBytes: version.sizeBytes, files, digest: digestOf(files.map(({ path, content }) => packageFile(path, content))), userId: by.userId, at,
  })
  await record(env, tx, by, 'studio.given.sent', id, { number: next, entryId, storeNumber: number, licence, files: files.length, sizeBytes: version.sizeBytes, notes: notes.length })
  const [shown] = await givingOf(tx, by, [(await db.lockGiven(tx, { id }))!])
  return shown!
}

/** A version that nobody outside has seen. A project of which nothing else is there goes with it. */
async function takeVersionBack(env: GivenEnv, tx: OrgTx, by: Caller, given: db.GivenRow, number: number): Promise<void> {
  const versions = await db.newestOf(tx, [given.id])
  const version = versions.find((one) => one.number === number)
  if (!version) throw noGivenVersion()
  if (version.state === 'approved' || version.state === 'ended') throw conflict('decided', 'Everybody sees this version. The whole project can be taken back.', { state: 'approved' })
  if (versions.length === 1) await db.deleteGiven(tx, given.id)
  else await db.deleteVersion(tx, given.id, number)
  await record(env, tx, by, 'studio.given.taken_back', given.id, { number })
}

/** With a number the version that waits or was refused, without one the whole project. */
export async function takeBack(env: GivenEnv, tx: OrgTx, by: Caller, givenId: string, { number, reason }: { number?: number | undefined; reason: string }): Promise<void> {
  await db.holdGiving(tx)
  const given = await db.lockGiven(tx, { id: givenId })
  if (!given) throw noGiven()
  const entry = given.entryId === null ? null : await findEntry(tx, given.entryId)
  if (entry && !mayInUnit(entry, 'release')) throw noUnitRight('studio.store.approve', entry.unitId)
  if (number !== undefined) return takeVersionBack(env, tx, by, given, number)
  const versions = await db.newestOf(tx, [given.id])
  const open = versions.find(({ state }) => state === 'waiting' || state === 'refused')
  const newest = versions.find(({ state }) => state === 'approved')
  if (open) await takeVersionBack(env, tx, by, given, open.number)
  // a second click finds it done
  if (!newest) return
  await end(env, tx, given.id, { as: 'maker', userId: by.userId, reason })
  await record(env, tx, by, 'studio.given.ended', given.id, { number: newest.number, uses: given.uses })
}

/** Nobody sees it from now on, and whoever has a copy is told. */
export async function end(env: GivenEnv, tx: OrgTx, givenId: string, by: { as: 'maker' | 'nexgile'; userId: string; reason: string }): Promise<void> {
  await db.endGiven(tx, givenId, { ...by, at: new Date(env.now()) })
  await env.queue.enqueue({ kind: GIVEN_ENDED_JOB, orgId: tx.orgId, payload: { given_id: givenId } }, tx)
}
