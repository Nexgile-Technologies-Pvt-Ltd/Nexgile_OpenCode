/**
 * The library of skills of an organisation (LIB-2, docs/agents/skills.md): how something is done, written once, with its files and its small
 * programs. It stands on the shared texts (`../texts`), which take a skill into a project.
 *
 * - **What comes in waits.** Somebody else than its writer looks at it and approves it, and before that no project can take it. Whoever is alone
 *   in their organisation approves their own; a release still needs a second person.
 * - **Nobody approves what they have not seen.** The approval names each kind of thing that the look has marked, such as a key or a hidden order.
 * - **A version never changes.** What is approved is what somebody looked at, and a project that has it keeps it until a person takes a newer one.
 * - **Nothing half stays.** A skill comes in with all of its files in one transaction; what a repository holds is read before it opens.
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a text, a path or an address.
 */
import { isDeepStrictEqual } from 'node:util'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { idProblem } from '@nexgile/agent-spec/schema'
import { isMarked, lookAtSkill, SKILL_TEXT, type FoundSkill, type SkillNotice } from '@nexgile/agent-spec/skills'
import type { Db, OrgTx } from '@nexgile/db'
import {
  STUDIO_SKILL_LIMITS as L, type StudioSkill, type StudioSkillChange, type StudioSkillDecide, type StudioSkillFileContent, type StudioSkillList, type StudioSkillNew, type StudioSkillWrite,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { StudioEnv } from '../projects/service.ts'
import { type ForPeople, type TellEnv, tellKeptDecided, writersOf } from '../second-person.ts'
import { noText, type Writer } from '../texts/service.ts'
import * as texts from '../texts/store.ts'
import { noUnitRight, requireIn, unitForNew } from '../units/rights.ts'
import { mayInUnit } from '../units/store.ts'
import type { LookEnv } from './from/follow.ts'
import { changeSource } from './from/newer.ts'
import { bytesOfSent, incoming, listOfFiles, refuseLeftOut, skillOf } from './incoming.ts'
import { conflict, followThem, insertNew, insertNext, nameTaken, ownerFrom, record, sumOf, type Given } from './put.ts'
import { readySkills } from './ready/shelf.ts'
import { SkillsInRepository } from './repository.ts'
import * as db from './store.ts'
import { noticesOf, refuseMistakes } from './take.ts'
import { isElsewhere, sourceOf, whereIs } from './where.ts'

/** Who asks: `approves` and `writes` are what their role lets them, before their right in a unit counts. */
export interface Caller extends Writer {
  approves: boolean
  writes: boolean
}
export interface SkillsEnv extends StudioEnv, LookEnv, TellEnv {
  db: Db
}

type Sent = z.output<typeof StudioSkillNew>['given']

const noVersion = () => new ApiError('not_found', 'This version of the skill is not kept.')
const inOrg = <T>(env: SkillsEnv, orgId: string, by: Writer, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, work, { userId: by.userId, name })

// ── reading ──────────────────────────────────────────────────────────────────

export async function listSkills(tx: OrgTx): Promise<StudioSkillList> {
  return { skills: (await db.listSkills(tx)).map(db.skillJson), limit: L.skills, projects: await db.countProjects(tx), ready: readySkills().length }
}

export async function getSkill(tx: OrgTx, by: Caller, id: string, asked?: number): Promise<StudioSkill> {
  const row = await db.findSkill(tx, id)
  if (!row) throw noText()
  const versions = await db.versionsOf(tx, id)
  const version = asked ?? row.waiting ?? row.version
  const shown = versions.find((one) => one.version === version)
  const text = await db.textAt(tx, id, version)
  if (!shown || !text) throw noVersion()
  // one from before the library was never looked at: what a person has to know of it is found now
  const notices = shown.source === null && text.notices.length === 0 ? (await lookAtSkill(new Map([[SKILL_TEXT, bytesOfWords(text.file)]]))).notices : text.notices
  const uses = await texts.usesOf(tx, id)
  return {
    skill: db.skillJson(row),
    shown: {
      ...db.versionJson(shown), description: shown.description, text: text.file, notices, mayDecide: await mayDecide(tx, by, row, shown, versions[0]!.version),
      list: listOfFiles([{ path: SKILL_TEXT, sizeBytes: Buffer.byteLength(text.file), sha256: text.sha256 }, ...(await db.sumsAt(tx, id, version))]),
    },
    versions: versions.map(db.versionJson),
    uses,
    unseen: by.writes && mayInUnit(row, 'change') ? await texts.unseenUses(tx, id, uses.length) : 0,
    shares: await db.sharesOf(tx, id),
    mayChange: by.writes && mayInUnit(row, 'change'),
  }
}

export async function fileOf(tx: OrgTx, id: string, version: number, path: string): Promise<StudioSkillFileContent> {
  if (!(await db.findSkill(tx, id))) throw noText()
  const text = await db.textAt(tx, id, version)
  if (!text) throw noVersion()
  if (path === SKILL_TEXT) return { path, content: text.file, sha256: text.sha256, sizeBytes: Buffer.byteLength(text.file) }
  const file = await db.fileAt(tx, id, version, path)
  if (!file) throw new ApiError('not_found', 'This version of the skill has no such file.')
  return { path, ...file }
}

// ── who decides ──────────────────────────────────────────────────────────────

export async function mayDecide(tx: OrgTx, by: Caller, row: db.SkillRow, shown: { version: number; state: texts.VersionState }, newest: number): Promise<StudioSkill['shown']['mayDecide']> {
  if (shown.state !== 'waits') return 'decided'
  if (shown.version !== newest) return 'overtaken'
  if (!by.approves || !mayInUnit(row, 'release')) return 'no_right'
  return (await isOwnWork(tx, by, row, shown.version)) ? 'own_work' : 'yes'
}

/** Whether they wrote something in it that nobody has approved yet. Whoever is alone in the organisation has nobody to ask. */
async function isOwnWork(tx: OrgTx, by: Writer, { id, state, version }: Pick<db.SkillRow, 'id' | 'state' | 'version'>, number: number): Promise<boolean> {
  return (await texts.writersOf(tx, id, number, state === 'open' ? version : 0)).includes(by.userId) && !(await db.isAlone(tx, by.userId))
}

export async function decide(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, id: string, number: number, said: z.output<typeof StudioSkillDecide>): Promise<StudioSkill> {
  const concerns = await decideOne(env, tx, by, id, number, said)
  if (concerns) await tellKeptDecided(env, tx, by.userId, 'skill', said.decision, [concerns])
  return getSkill(tx, by, id, number)
}
/** Who wrote in it, for the caller to tell them. Null when it was decided before. */
export async function decideOne(env: StudioEnv, tx: OrgTx, by: Caller, id: string, number: number, { decision, seen, reason }: z.output<typeof StudioSkillDecide>): Promise<ForPeople | null> {
  const held = await texts.lockText(tx, id, 'change')
  if (!held) throw noText()
  await requireIn(tx, by, held.unitId, 'release', 'studio.skill.approve')
  const version = (await db.versionsOf(tx, id)).find((one) => one.version === number)
  const text = await db.textAt(tx, id, number)
  if (!version || !text) throw noVersion()
  const state = decision === 'approve' ? 'open' : 'refused'
  // a second click finds it done
  if (version.state === state) return null
  if (version.state !== 'waits') throw conflict('decided', 'Somebody else has decided about this version.', { state: version.state })
  if (number !== held.newest) throw conflict('newer_version', 'A newer version of this skill is there. Look at that one.', { currentVersion: held.newest })
  if (await isOwnWork(tx, by, { id, ...held }, number)) throw conflict('own_work', 'You wrote something in this version. Somebody else has to look at it.')
  const missing = [...new Set(text.notices.filter(isMarked).map(({ code }) => code))].filter((code) => !seen.includes(code))
  if (decision === 'approve' && missing.length > 0) throw conflict('not_seen', 'Look first at what stands out in this version.', { codes: missing })
  const concerns = await writersOf(tx, 'skill', id)
  await db.setDecided(tx, id, number, { state, userId: by.userId, at: new Date(env.now()), reason })
  await record(env, tx, by, 'studio.skill.decided', id, { number, decision, own: version.writtenBy === by.userId, marked: new Set(text.notices.filter(isMarked).map(({ code }) => code)).size })
  return concerns
}

// ── what comes in ────────────────────────────────────────────────────────────

/** The folder of what was given, read before the transaction of the change opens. `before`: the files of the version that was changed by hand. */
async function readGiven(env: SkillsEnv, orgId: string, by: Writer, given: Sent, before: ReadonlyMap<string, Uint8Array>): Promise<Given & { found: FoundSkill; also: SkillNotice[] }> {
  if (given.kind === 'git') {
    const where = await whereIs(env, orgId, by, { repositoryId: given.repositoryId })
    const { commit, folder, ref = { kind: 'commit', name: commit } } = given
    const found = await new SkillsInRepository(where.place).one(commit, folder)
    refuseMistakes(found)
    return { found, also: noticesOf(found, await isElsewhere(where.place, ref, commit)), source: sourceOf(where, found, ref, commit), came: { where, ref, commit, folder, sum: found.sum } }
  }
  const files = new Map(before)
  if (given.kind === 'hand') for (const path of given.deleted) files.delete(path)
  for (const [path, bytes] of bytesOfSent(given.files)) files.set(path, bytes)
  const found = skillOf(files)
  if (given.kind === 'hand') refuseLeftOut(found)
  return { found, also: [], source: given.kind === 'zip' ? { kind: 'zip', name: given.name } : { kind: 'hand' }, came: null }
}

export async function createSkill(env: SkillsEnv, orgId: string, by: Caller, input: z.output<typeof StudioSkillNew>): Promise<StudioSkill> {
  const { title, given, note } = input
  if (given.kind === 'hand' && given.deleted.length > 0) throw new ApiError('validation_failed', 'A new skill has no files that could go.', { details: { reason: 'skill', field: 'given.deleted' } })
  const { found, also, source, came } = await readGiven(env, orgId, by, given, new Map())
  // a name of the person's own choice, else that of a folder that came from outside. By hand the title makes it, and it is another one when that is taken
  const wish = input.name ?? (given.kind === 'hand' ? null : found.name)
  const problem = wish === null ? null : idProblem(wish)
  if (problem !== null) throw new ApiError('validation_failed', problem, { details: { reason: 'skill', field: 'name' } })
  const named = (name: string) => incoming(found, name, also)
  const folder = await named(wish ?? found.name)

  return inOrg(env, orgId, by, 'studio.skills.create', async (tx) => {
    const unitId = await unitForNew(tx, by, input.unitId, 'studio.package.edit')
    const taken = await texts.namesInUse(tx)
    if (wish !== null && taken.has(wish)) {
      const there = (await db.skillsNamed(tx, [wish])).get(wish)!
      // the same request once more, whose answer never came back
      if (there.isSeen && there.newest === 1 && there.writtenBy === by.userId && there.title === title && there.sum === sumOf(folder)) return getSkill(tx, by, there.id)
      throw nameTaken(wish, there)
    }
    // without a name of its own the same words would make a second skill beside the first
    if (wish === null) for (const made of await db.justMadeBy(tx, by.userId, title)) if (sumOf(await named(made.name)) === made.sum) return getSkill(tx, by, made.id)
    const owner = input.owner === undefined ? { id: by.userId, role: null } : await ownerFrom(tx, input.owner)
    const { id } = await insertNew(env, tx, by, taken, { title, note, unitId, owner, name: wish, named, source, came })
    await followThem(env, tx, [{ id, came }])
    return getSkill(tx, by, id)
  })
}

export async function writeSkill(env: SkillsEnv, orgId: string, by: Caller, id: string, input: z.output<typeof StudioSkillWrite>): Promise<StudioSkill> {
  const { base, from = base, given, note } = input
  const { name, old } = await inOrg(env, orgId, by, 'studio.skills.before', async (tx) => {
    const row = await db.findSkill(tx, id)
    if (!row) throw noText()
    if (!mayInUnit(row, 'change')) throw noUnitRight('studio.package.edit', row.unitId)
    if (given.kind !== 'hand') return { name: row.name, old: new Map<string, Uint8Array>() }
    const text = await db.textAt(tx, id, from)
    if (!text) throw noVersion()
    return { name: row.name, old: new Map([[SKILL_TEXT, bytesOfWords(text.file)], ...(await texts.filesAt(tx, id, from)).map(({ path, content }): [string, Uint8Array] => [path, bytesOfWords(content)])]) }
  })
  const { found, also, source, came } = await readGiven(env, orgId, by, given, old)
  const folder = await incoming(found, name, also)

  return inOrg(env, orgId, by, 'studio.skills.write', async (tx) => {
    const held = await texts.lockText(tx, id, 'change')
    if (!held) throw noText()
    await requireIn(tx, by, held.unitId, 'change', 'studio.package.edit')
    const newest = (await db.skillsNamed(tx, [name])).get(name)!
    const title = input.title ?? newest.title
    // also a second click, or what somebody else wrote meanwhile in the same words
    if (newest.sum === sumOf(folder) && newest.title === title) return getSkill(tx, by, id, held.newest)
    if (base !== held.newest) throw conflict('newer_version', 'Somebody wrote a newer version of this skill.', { base, currentVersion: held.newest })
    const version = await insertNext(env, tx, by, id, held, folder, { title, note, from, source, came })
    await followThem(env, tx, [{ id, came }])
    return getSkill(tx, by, id, version)
  })
}

// ── who answers for it, and who may have it ──────────────────────────────────

export async function changeSkill(env: StudioEnv, tx: OrgTx, by: Caller, id: string, { owner, audience, projects, proposed: said, source }: z.output<typeof StudioSkillChange>): Promise<StudioSkill> {
  const held = await texts.lockText(tx, id, 'change')
  if (!held) throw noText()
  await requireIn(tx, by, held.unitId, 'change', 'studio.package.edit')
  const before = await getSkill(tx, by, id)
  if (owner !== undefined) await db.setOwner(tx, id, await ownerFrom(tx, owner))
  if (projects !== undefined) {
    const seen = await db.projectsAmong(tx, projects)
    if (projects.some((project) => !seen.has(project))) throw new ApiError('not_found', 'There is no such project.')
    await db.setShares(tx, id, [...seen], by.userId, new Date(env.now()))
  }
  if (audience !== undefined) await db.setAudience(tx, id, audience)
  const isForAll = (audience ?? held.audience) === 'everybody'
  if (said && !isForAll) throw conflict('not_for_everybody', 'Only a skill that all projects may take can be proposed for new ones.')
  // a new project is not among those that are named, so nothing is proposed that it could not take
  const proposed = isForAll ? said : audience === 'projects' && held.proposed !== null ? null : said
  if (proposed && held.proposed === null && (await db.countProposed(tx)) >= L.proposed) throw new ApiError('limit_reached', `At most ${L.proposed} skills can be proposed for new projects.`, { details: { limit: 'studio_proposed_texts', max: L.proposed } })
  if (proposed !== undefined) await db.setProposed(tx, id, proposed)
  if (source !== undefined) await changeSource(env, tx, id, source)
  const after = await getSkill(tx, by, id)
  // a request that was sent a second time changes nothing, and the record says it once
  if (source === undefined && isDeepStrictEqual(before, after)) return after
  await record(env, tx, by, 'studio.skill.shared', id, {
    ...(owner !== undefined && { owner: owner === null ? 'nobody' as const : 'role' in owner ? 'role' as const : 'person' as const }), ...(audience !== undefined && { audience }), ...(projects !== undefined && { projects: new Set(projects).size }),
    ...(proposed !== undefined && { proposed: proposed ?? 'no' as const }), ...(source !== undefined && { source: source.do }),
  })
  return after
}
