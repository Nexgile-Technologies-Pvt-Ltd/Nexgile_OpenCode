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
import { idFrom } from '@nexgile/agent-spec/edit'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { idProblem, isProgram } from '@nexgile/agent-spec/schema'
import { isMarked, lookAtSkill, SKILL_TEXT, type FoundSkill } from '@nexgile/agent-spec/skills'
import type { Db, OrgTx } from '@nexgile/db'
import {
  STUDIO_SKILL_LIMITS as L, STUDIO_TEXT_LIMITS,
  type StudioSkill, type StudioSkillChange, type StudioSkillDecide, type StudioSkillFileContent, type StudioSkillFound, type StudioSkillList, type StudioSkillLookFor, type StudioSkillNew, type StudioSkillsFound,
  type StudioSkillSource, type StudioSkillWrite,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { StudioEnv } from '../projects/service.ts'
import { noText, type Writer } from '../texts/service.ts'
import * as texts from '../texts/store.ts'
import { noUnitRight, requireIn, unitForNew } from '../units/rights.ts'
import { mayInUnit } from '../units/store.ts'
import { bytesOfSent, incoming, listOfFiles, refuseLeftOut, skillOf, type Incoming } from './incoming.ts'
import { repositoryOf, SkillsInRepository, type RepositoryEnv } from './repository.ts'
import * as db from './store.ts'

/** Who asks: `approves` and `writes` are what their role lets them, before their right in a unit counts. */
export interface Caller extends Writer {
  approves: boolean
  writes: boolean
}
export interface SkillsEnv extends StudioEnv, RepositoryEnv {
  db: Db
}

type Given = z.output<typeof StudioSkillNew>['given']

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, by: Writer, action: A, textId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_text', id: textId }, outcome: 'success', ...by.meta, details }, tx)
}

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const noVersion = () => new ApiError('not_found', 'This version of the skill is not kept.')
const inOrg = <T>(env: SkillsEnv, orgId: string, by: Writer, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, work, { userId: by.userId, name })

// ── reading ──────────────────────────────────────────────────────────────────

export async function listSkills(tx: OrgTx): Promise<StudioSkillList> {
  return { skills: (await db.listSkills(tx)).map(db.skillJson), limit: L.skills, projects: await db.countProjects(tx) }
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
  return {
    skill: db.skillJson(row),
    shown: {
      ...db.versionJson(shown), description: shown.description, text: text.file, notices, mayDecide: await mayDecide(tx, by, row, shown, versions[0]!.version),
      list: listOfFiles([{ path: SKILL_TEXT, sizeBytes: Buffer.byteLength(text.file), sha256: text.sha256 }, ...(await db.sumsAt(tx, id, version))]),
    },
    versions: versions.map(db.versionJson),
    uses: await texts.usesOf(tx, id),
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

async function mayDecide(tx: OrgTx, by: Caller, row: db.SkillRow, shown: { version: number; state: texts.VersionState }, newest: number): Promise<StudioSkill['shown']['mayDecide']> {
  if (shown.state !== 'waits') return 'decided'
  if (shown.version !== newest) return 'overtaken'
  if (!by.approves || !mayInUnit(row, 'release')) return 'no_right'
  return (await isOwnWork(tx, by, row, shown.version)) ? 'own_work' : 'yes'
}

/** Whether they wrote something in it that nobody has approved yet. Whoever is alone in the organisation has nobody to ask. */
async function isOwnWork(tx: OrgTx, by: Writer, { id, state, version }: Pick<db.SkillRow, 'id' | 'state' | 'version'>, number: number): Promise<boolean> {
  return (await texts.writersOf(tx, id, number, state === 'open' ? version : 0)).includes(by.userId) && !(await db.isAlone(tx, by.userId))
}

export async function decide(env: StudioEnv, tx: OrgTx, by: Caller, id: string, number: number, { decision, seen, reason }: z.output<typeof StudioSkillDecide>): Promise<StudioSkill> {
  const held = await texts.lockText(tx, id, 'change')
  if (!held) throw noText()
  await requireIn(tx, by, held.unitId, 'release', 'studio.skill.approve')
  const version = (await db.versionsOf(tx, id)).find((one) => one.version === number)
  const text = await db.textAt(tx, id, number)
  if (!version || !text) throw noVersion()
  const state = decision === 'approve' ? 'open' : 'refused'
  // a second click finds it done
  if (version.state === state) return getSkill(tx, by, id, number)
  if (version.state !== 'waits') throw conflict('decided', 'Somebody else has decided about this version.', { state: version.state })
  if (number !== held.newest) throw conflict('newer_version', 'A newer version of this skill is there. Look at that one.', { currentVersion: held.newest })
  if (await isOwnWork(tx, by, { id, ...held }, number)) throw conflict('own_work', 'You wrote something in this version. Somebody else has to look at it.')
  const missing = [...new Set(text.notices.filter(isMarked).map(({ code }) => code))].filter((code) => !seen.includes(code))
  if (decision === 'approve' && missing.length > 0) throw conflict('not_seen', 'Look first at what stands out in this version.', { codes: missing })
  await db.setDecided(tx, id, number, { state, userId: by.userId, at: new Date(env.now()), reason })
  await record(env, tx, by, 'studio.skill.decided', id, { number, decision, own: version.writtenBy === by.userId, marked: new Set(text.notices.filter(isMarked).map(({ code }) => code)).size })
  return getSkill(tx, by, id, number)
}

// ── what comes in ────────────────────────────────────────────────────────────

/** The folder of what was given, read before the transaction of the change opens. `before`: the files of the version that was changed by hand. */
async function readGiven(env: SkillsEnv, orgId: string, by: Writer, given: Given, before: ReadonlyMap<string, Uint8Array>): Promise<{ found: FoundSkill; source: StudioSkillSource }> {
  if (given.kind === 'git') {
    const place = new SkillsInRepository(env, { orgId, userId: by.userId }, await inOrg(env, orgId, by, 'studio.skills.repository', (tx) => repositoryOf(tx, given.repositoryId)))
    const { skills } = await place.skills(await place.commitOf(given.commit), given.folder, 1)
    const found = skills.find(({ folder }) => folder === given.folder)
    if (!found) throw new ApiError('not_found', `There is no file "SKILL.md" in the folder "${given.folder}" itself.`, { details: { reason: 'no_skill' } })
    if (found.mistakes.length > 0) {
      const [{ file, message }] = found.mistakes as [FoundSkill['mistakes'][number]]
      throw new ApiError('validation_failed', file === '' ? message : `${file}: ${message}`, { details: { reason: 'skill', mistakes: found.mistakes.slice(0, 100), total: found.mistakes.length } })
    }
    return { found, source: place.source(given.commit, given.folder) }
  }
  const files = new Map(before)
  if (given.kind === 'hand') for (const path of given.deleted) files.delete(path)
  for (const [path, bytes] of bytesOfSent(given.files)) files.set(path, bytes)
  const found = skillOf(files)
  if (given.kind === 'hand') refuseLeftOut(found)
  return { found, source: given.kind === 'zip' ? { kind: 'zip', name: given.name } : { kind: 'hand' } }
}

const writtenDetails = (version: number, folder: Incoming, source: StudioSkillSource): AuditDetailsOf<'studio.text.written'> => ({
  version, characters: folder.characters, files: folder.files.length + 1, programs: folder.files.filter(({ path }) => isProgram(path)).length, from: source.kind, waits: true,
})

/** `there`: the files of the version before, of which nothing is kept twice. Whoever adds files holds the names of the library, so that two of them are not both the last. */
async function requireRoom(tx: OrgTx, folder: Incoming, there: ReadonlyArray<{ path: string; sha256: string }> = []): Promise<void> {
  const added = folder.files.filter((file) => !there.some(({ path, sha256 }) => path === file.path && sha256 === file.sha256)).reduce((sum, { sizeBytes }) => sum + sizeBytes, 0)
  if (added === 0) return
  if ((await db.storedBytes(tx)) + added > L.storedBytes) {
    throw new ApiError('limit_reached', `The files of all skills of an organisation can have ${L.storedBytes / 1024 ** 3} GB together. Delete a skill that nobody needs.`, { details: { limit: 'studio_skill_bytes', max: L.storedBytes } })
  }
}

async function ownerFrom(tx: OrgTx, said: { personId: string } | { role: string } | null): Promise<{ id: string | null; role: string | null }> {
  if (said === null) return { id: null, role: null }
  if ('role' in said) return { id: null, role: said.role }
  if (!(await db.isMember(tx, said.personId))) throw new ApiError('validation_failed', 'This person is not in the organisation.', { details: { reason: 'no_member', field: 'owner' } })
  return { id: said.personId, role: null }
}

export async function createSkill(env: SkillsEnv, orgId: string, by: Caller, input: z.output<typeof StudioSkillNew>): Promise<StudioSkill> {
  const { title, given, note } = input
  if (given.kind === 'hand' && given.deleted.length > 0) throw new ApiError('validation_failed', 'A new skill has no files that could go.', { details: { reason: 'skill', field: 'given.deleted' } })
  const { found, source } = await readGiven(env, orgId, by, given, new Map())
  // a name of the person's own choice, else that of a folder that came from outside. By hand the title makes it, and it is another one when that is taken
  const wish = input.name ?? (given.kind === 'hand' ? null : found.name)
  const problem = wish === null ? null : idProblem(wish)
  if (problem !== null) throw new ApiError('validation_failed', problem, { details: { reason: 'skill', field: 'name' } })
  const folder = await incoming(found, wish ?? found.name)

  return inOrg(env, orgId, by, 'studio.skills.create', async (tx) => {
    const unitId = await unitForNew(tx, by, input.unitId, 'studio.package.edit')
    const taken = await texts.namesInUse(tx)
    if (wish !== null && taken.has(wish)) {
      const there = (await db.skillsNamed(tx, [wish])).get(wish)!
      // the same request once more, whose answer never came back
      if (there.isSeen && there.newest === 1 && there.writtenBy === by.userId && there.title === title && there.sum === sumOf(folder)) return getSkill(tx, by, there.id)
      throw conflict('name_taken', `The library has a skill "${wish}" already.`, { name: wish, ...(there.isSeen && { id: there.id, title: there.title, newest: there.newest }) })
    }
    // without a name of its own the same words would make a second skill beside the first
    if (wish === null) for (const made of await db.justMadeBy(tx, by.userId, title)) if (sumOf(await incoming(found, made.name)) === made.sum) return getSkill(tx, by, made.id)
    if (taken.size >= L.skills) throw new ApiError('limit_reached', `An organisation can have at most ${L.skills} skills. Delete one that nobody needs.`, { details: { limit: 'studio_texts', max: L.skills } })
    await requireRoom(tx, folder)
    const name = wish ?? idFrom(title, 'skill', taken)
    const own = name === folder.name ? folder : await incoming(found, name)
    const id = Bun.randomUUIDv7()
    const owner = input.owner === undefined ? { id: by.userId, role: null } : await ownerFrom(tx, input.owner)
    await texts.insertText(tx, { id, name, unitId, owner }, { ...own, title, version: 1, state: 'waits', source, note, userId: by.userId, at: new Date(env.now()) })
    await record(env, tx, by, 'studio.text.written', id, writtenDetails(1, own, source))
    return getSkill(tx, by, id)
  })
}

const sumOf = ({ name, sha256, files }: Incoming): string => (files.length === 0 ? sha256 : texts.sumOfFolder(name, [{ path: SKILL_TEXT, sha256 }, ...files]))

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
  const { found, source } = await readGiven(env, orgId, by, given, old)
  const folder = await incoming(found, name)

  return inOrg(env, orgId, by, 'studio.skills.write', async (tx) => {
    const held = await texts.lockText(tx, id, 'change')
    if (!held) throw noText()
    await requireIn(tx, by, held.unitId, 'change', 'studio.package.edit')
    const newest = (await db.skillsNamed(tx, [name])).get(name)!
    const title = input.title ?? newest.title
    // also a second click, or what somebody else wrote meanwhile in the same words
    if (newest.sum === sumOf(folder) && newest.title === title) return getSkill(tx, by, id, held.newest)
    if (base !== held.newest) throw conflict('newer_version', 'Somebody wrote a newer version of this skill.', { base, currentVersion: held.newest })
    if (held.newest >= STUDIO_TEXT_LIMITS.versionNumber) throw new ApiError('limit_reached', 'This skill was changed too often. Make a new one.', { details: { limit: 'studio_text_versions', max: STUDIO_TEXT_LIMITS.versionNumber } })
    if (folder.files.length > 0) await texts.namesInUse(tx)
    await requireRoom(tx, folder, await db.sumsAt(tx, id, held.newest))
    const version = held.newest + 1
    await texts.addVersion(tx, id, name, { ...folder, title, version, state: 'waits', source, note, userId: by.userId, at: new Date(env.now()) }, STUDIO_TEXT_LIMITS.versions)
    await record(env, tx, by, 'studio.text.written', id, writtenDetails(version, folder, source))
    return getSkill(tx, by, id, version)
  })
}

/** What stands in a repository, before anything of it comes in. */
export async function lookInRepository(env: SkillsEnv, orgId: string, by: Writer, { repositoryId, ref, folder }: z.output<typeof StudioSkillLookFor>): Promise<StudioSkillsFound> {
  const place = new SkillsInRepository(env, { orgId, userId: by.userId }, await inOrg(env, orgId, by, 'studio.skills.repository', (tx) => repositoryOf(tx, repositoryId)))
  const commit = await place.commitOf(ref)
  const { skills, isMore } = await place.skills(commit, folder, L.found)
  const has = await inOrg(env, orgId, by, 'studio.skills.found', (tx) => db.skillsNamed(tx, skills.map(({ name }) => name)))
  const found: StudioSkillFound[] = []
  for (const skill of skills) {
    const there = has.get(skill.name)
    const folderOfIt = skill.mistakes.length > 0 ? null : await incoming(skill, skill.name)
    const files = [...skill.files].map(([path, bytes]) => ({ path, sizeBytes: bytes.byteLength, sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex') }))
    found.push({
      folder: skill.folder, name: skill.name, description: skill.description, notes: skill.notes, mistakes: skill.mistakes, notices: folderOfIt?.notices ?? [],
      list: listOfFiles(files), sizeBytes: files.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0),
      has: there?.isSeen ? { id: there.id, title: there.title, newest: there.newest, same: folderOfIt !== null && there.sum === sumOf(folderOfIt) } : null,
    })
  }
  return { commit: commit.commitSha, url: place.pageOf(commit.commitSha), skills: found, isMore }
}

// ── who answers for it, and who may have it ──────────────────────────────────

export async function changeSkill(env: StudioEnv, tx: OrgTx, by: Caller, id: string, { owner, audience, projects, proposed: said }: z.output<typeof StudioSkillChange>): Promise<StudioSkill> {
  const held = await texts.lockText(tx, id, 'change')
  if (!held) throw noText()
  await requireIn(tx, by, held.unitId, 'change', 'studio.package.edit')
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
  await record(env, tx, by, 'studio.skill.shared', id, {
    ...(owner !== undefined && { owner: owner === null ? 'nobody' as const : 'role' in owner ? 'role' as const : 'person' as const }), ...(audience !== undefined && { audience }), ...(projects !== undefined && { projects: new Set(projects).size }),
    ...(proposed !== undefined && { proposed: proposed ?? 'no' as const }),
  })
  return getSkill(tx, by, id)
}
