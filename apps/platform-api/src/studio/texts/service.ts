/**
 * The shared texts of Studio (#1771, docs/agents/shared-texts.md): what holds for the whole organisation, written once, and taken over by
 * projects as a skill.
 *
 * - **A new version changes no project.** A person takes it into each of them, so a release says what it said when it was signed.
 * - **The file says which version a project has.** Nothing has to be kept up to date when somebody goes back to an old version of the project,
 *   puts its files in anew, or gets them from Git.
 * - **A unit has texts of its own** (ORG-3). Projects of that unit and below it take them; whoever may change things there writes them.
 * - **The words keep their authors.** Whoever wrote something in a text cannot approve the release of a project that took it (STU-8).
 * - **A text can be the folder of a skill** (LIB-2, `../skills`): a project gets all of its files. While the library is on, a new version waits
 *   until somebody else has approved it, also one that was written here.
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a text.
 */
import { lookAtSkill, SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { bytesOfDraft, bytesOfWords, valueOfFile, wordsOf } from '@nexgile/agent-spec/files'
import { idFrom } from '@nexgile/agent-spec/edit'
import { PACKAGE_LIMITS, SkillSchema } from '@nexgile/agent-spec/schema'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_SKILL_LIMITS, STUDIO_TEXT_LIMITS as L, type StudioProject, type StudioProjectCreate, type StudioProjectTexts, type StudioSaved, type StudioText, type StudioTextAt, type StudioTextList, type StudioTextNew, type StudioTextSecret, type StudioTextTake } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseChange } from '../branches/check.ts'
import { packageFile } from '../projects/files.ts'
import { createProject, holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { filesOf, readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { requireIn, unitForNew } from '../units/rights.ts'
import { holdTree, isUnder, lineOf } from '../units/store.ts'
import * as db from './store.ts'

export interface Writer extends StudioActor {
  userId: string
}
/** `library`: the switch of the library of skills (`studio.gaps.lib`) is on. */
export interface TextsEnv extends StudioEnv {
  library: (who: { orgId: string; userId: string }) => boolean
}
type Written = z.output<typeof StudioTextNew>
type Taking = z.output<typeof StudioTextTake>

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, by: StudioActor, action: A, textId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_text', id: textId }, outcome: 'success', ...by.meta, details }, tx)
}

export const noText = () => new ApiError('not_found', 'There is no such shared text.')
const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const pathOf = (name: string): string => `skills/${name}/SKILL.md`
const valueOf = (name: string, file: string) => valueOfFile(pathOf(name), bytesOfWords(file)) as { body: string } & Record<string, unknown>
const bodyOf = (name: string, file: string): string => valueOf(name, file).body
const mostTexts = (env: TextsEnv, tx: OrgTx, userId: string): number => (env.library({ orgId: tx.orgId, userId }) ? STUDIO_SKILL_LIMITS.skills : L.texts)

// ── reading ──────────────────────────────────────────────────────────────────

export async function listTexts(env: TextsEnv, tx: OrgTx, by: { userId: string }): Promise<StudioTextList> {
  return { texts: (await db.listTexts(tx)).map(db.textJson), limit: mostTexts(env, tx, by.userId) }
}

/** `countsAll`: for somebody who may delete it, it counts also the projects that they do not see. Whoever wrote it just now may. */
export async function getText(tx: OrgTx, id: string, countsAll = true): Promise<StudioText> {
  const text = await db.findText(tx, id)
  if (!text) throw noText()
  const { file } = (await db.findVersion(tx, id, text.version))!
  const uses = await db.usesOf(tx, id)
  return { text: db.textJson(text), body: bodyOf(text.name, file), versions: await db.versionsOf(tx, id), uses, unseen: countsAll ? await db.unseenUses(tx, id, uses.length) : 0 }
}

export async function getVersion(tx: OrgTx, id: string, version: number): Promise<StudioTextAt> {
  const text = await db.findText(tx, id)
  if (!text) throw noText()
  const at = await db.findVersion(tx, id, version)
  if (!at) throw new ApiError('not_found', 'This version of the text is not kept.')
  return { version, title: at.title, description: at.description, body: bodyOf(text.name, at.file) }
}

// ── writing ──────────────────────────────────────────────────────────────────

/** The file that every project gets. Refuses what cannot be a skill, and what must not go into every project. `before`: the file that it takes the place of, of whose head all else stays. */
function fileOf(name: string, { title, description, body }: Pick<Written, 'title' | 'description' | 'body'>, before?: string) {
  const plain = (text: string) => text.replaceAll(/\r\n?/g, '\n')
  const said = { title, description: plain(description), body: plain(body) }
  for (const field of ['title', 'description', 'body'] as const) {
    const places = secretsInWords(said[field]).map(([start]) => start)
    if (places.length === 0) continue
    const details: StudioTextSecret = { reason: 'secret', field, line: said[field].slice(0, Math.min(...places)).split('\n').length }
    throw new ApiError('validation_failed', 'A password or a key stands in this text. Every project would get it.', { details })
  }
  const skill = { ...(before !== undefined && valueOf(name, before)), name, description: said.description, body: `${said.body}\n` }
  const { error } = SkillSchema.safeParse(skill)
  if (error) throw new ApiError('validation_failed', error.issues[0]!.message, { details: { reason: 'text', field: String(error.issues[0]!.path[0] ?? 'body') } })
  const { content, sha256 } = packageFile(pathOf(name), wordsOf(bytesOfDraft(pathOf(name), skill)))
  return { title, description: said.description, file: content, sha256, characters: [...said.body].length }
}

/** Whether it waits for somebody else, and what the look at it has found. `from`: the version that was changed. */
async function lookedAt(env: TextsEnv, tx: OrgTx, by: Writer, file: string, files: readonly db.FolderFile[], from: number | null): Promise<Pick<db.NewVersion, 'state' | 'notices' | 'source' | 'files' | 'from'>> {
  if (!env.library({ orgId: tx.orgId, userId: by.userId })) return { state: 'open', notices: [], source: { kind: 'hand' }, files, from }
  const { notices } = await lookAtSkill(new Map([[SKILL_TEXT, bytesOfWords(file)], ...files.map(({ path, content }): [string, Uint8Array] => [path, bytesOfWords(content)])]))
  return { state: 'waits', notices, source: { kind: 'hand' }, files, from }
}

export async function createText(env: TextsEnv, tx: OrgTx, by: Writer, { unitId: said, ...input }: Written): Promise<StudioText> {
  const unitId = await unitForNew(tx, by, said, 'studio.package.edit')
  const taken = await db.namesInUse(tx)
  const most = mostTexts(env, tx, by.userId)
  if (taken.size >= most) throw new ApiError('limit_reached', `An organisation can have at most ${most} shared texts. Delete one that nobody needs.`, { details: { limit: 'studio_texts', max: most } })
  const name = idFrom(input.title, 'text', taken)
  const file = fileOf(name, input)
  const id = Bun.randomUUIDv7()
  await db.insertText(tx, { id, name, unitId }, { ...file, ...(await lookedAt(env, tx, by, file.file, [], null)), version: 1, note: input.note, userId: by.userId, at: new Date(env.now()) })
  await record(env, tx, by, 'studio.text.written', id, { version: 1, characters: file.characters })
  return getText(tx, id)
}

export async function writeText(env: TextsEnv, tx: OrgTx, by: Writer, id: string, { base, ...input }: Omit<Written, 'unitId'> & { base: number }): Promise<StudioText> {
  const text = await db.lockText(tx, id, 'change')
  if (!text) throw noText()
  await requireIn(tx, by, text.unitId, 'change', 'studio.package.edit')
  const newest = (await db.findVersion(tx, id, text.newest))!
  const file = fileOf(text.name, input, newest.file)
  // also a second click, or what somebody else wrote meanwhile in the same words
  if (newest.sha256 === file.sha256 && newest.title === file.title) return getText(tx, id)
  if (base !== text.newest) throw conflict('newer_version', 'Somebody wrote a newer version of this text.', { base, currentVersion: text.newest })
  if (text.newest >= L.versionNumber) throw new ApiError('limit_reached', 'This text was changed too often. Make a new one.', { details: { limit: 'studio_text_versions', max: L.versionNumber } })
  const version = text.newest + 1
  const looked = await lookedAt(env, tx, by, file.file, await db.filesAt(tx, id, text.newest), text.newest)
  await db.addVersion(tx, id, text.name, { ...file, ...looked, version, note: input.note, userId: by.userId, at: new Date(env.now()) }, L.versions)
  await record(env, tx, by, 'studio.text.written', id, { version, characters: file.characters })
  return getText(tx, id)
}

/** For good. The projects that have it keep it as a skill of their own. */
export async function deleteText(env: StudioEnv, tx: OrgTx, by: Writer, id: string): Promise<void> {
  const text = await db.lockText(tx, id, 'change')
  if (!text) throw noText()
  await requireIn(tx, by, text.unitId, 'change', 'studio.package.edit')
  const { projects } = (await forNobody(tx, () => db.findText(tx, id)))!
  await db.deleteText(tx, id)
  await record(env, tx, by, 'studio.text.deleted', id, { projects })
}

// ── in a project ─────────────────────────────────────────────────────────────

export async function textsOfProject(tx: OrgTx, projectId: string): Promise<StudioProjectTexts> {
  const project = await openProject(tx, projectId)
  const standing = new Map((await db.standingIn(tx, projectId)).map((one) => [one.textId, one]))
  const above = await lineOf(tx, project.unitId)
  const others = await db.notFor(tx, projectId)
  const texts = (await db.listTexts(tx)).flatMap((row) => {
    const { id, name, title, description, version, note, writtenAt, proposed } = db.textJson(row)
    const here = standing.get(id)
    const has = here && (here.same ?? here.taken)
    // one of another unit is not for this project, unless it has it already
    if (!has && ((row.unitId !== null && !above.includes(row.unitId)) || others.has(id))) return []
    // nobody has approved a version of it yet
    if (row.state !== 'open') return []
    return [{ text: { id, name, title, description, version, note, writtenAt, ...(proposed && { proposed }) }, has: here && has ? { version: has, changed: here.same === null } : null, isNameTaken: here !== undefined && !has, ...(others.has(id) && { isForOthers: true as const }) }]
  })
  return { texts, version: project.version }
}

/** The folder that a project gets of this version. */
const folderAt = async (tx: OrgTx, id: string, { name, version }: Pick<db.HeldText, 'name' | 'version'>): Promise<Array<{ path: string; content: string; sha256: string }>> => {
  const { file, sha256 } = (await db.findVersion(tx, id, version))!
  return [{ path: pathOf(name), content: file, sha256 }, ...(await db.filesAt(tx, id, version)).map((one) => ({ ...one, path: `skills/${name}/${one.path}` }))]
}

/** Takes a text into a project, or its newer version, and lets agents read it. What the project changed in it stays, unless the person says otherwise. */
export async function takeText(env: StudioEnv, tx: OrgTx, by: Writer, projectId: string, input: Taking): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  if (input.base !== project.version) throw conflict('newer_version', 'Somebody saved a newer version.', { base: input.base, currentVersion: project.version, conflicts: [], total: 0 })
  const text = await db.lockText(tx, input.textId, 'use')
  if (!text) throw noText()
  if (!(await isUnder(tx, project.unitId, text.unitId))) throw conflict('other_unit', 'This text belongs to another unit than the project. Only projects of its unit and below it can take it.')
  if (text.state !== 'open') throw conflict('not_approved', 'Nobody has approved a version of this skill yet.', { version: text.version })
  if ((await db.notFor(tx, projectId)).has(input.textId)) throw conflict('not_shared', 'This skill is for other projects only. Whoever answers for it can share it with this one.')
  if (input.version !== text.version) throw conflict('newer_text', 'Somebody wrote a newer version of this text.', { version: text.version })

  const folder = `skills/${text.name}/`
  // whoever is named in both reads it always
  const agents = [...new Set([...input.always, ...input.agents])]
  const agentPaths = agents.map((id) => `agents/${id}.yaml`)
  const standing = await filesOf(tx, projectId, project.version)
  const mine = standing.filter((file) => file.path.startsWith(folder))
  const now = new Map((await readFiles(tx, projectId, project.version, agentPaths)).map(({ path: at, content }) => [at, content]))
  const missing = agentPaths.findIndex((at) => !now.has(at))
  if (missing >= 0) throw new ApiError('validation_failed', `This project has no agent "${agents[missing]}".`, { details: { reason: 'no_agent' } })
  const newest = await folderAt(tx, input.textId, text)
  const { same = null, taken = null } = (await db.standingIn(tx, projectId)).find(({ textId }) => textId === input.textId) ?? {}

  const files: Array<{ path: string; content: string }> = []
  const before = new Map<string, string>()
  const deleted: string[] = []
  // what changed in the project and what changed in the library are put together
  let isBoth = false
  let from: number | null = same ?? taken
  if (mine.length === 0) {
    const skills = standing.filter((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file.path)).length
    if (skills >= PACKAGE_LIMITS.skills) throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.skills} skills.`, { details: { limit: 'studio_package_skills', max: PACKAGE_LIMITS.skills } })
    from = null
  }
  if (mine.length === 0 || same !== null || input.conflicts === 'replace') {
    // nothing of the project's own is lost, or the person said so
    const sums = new Map(mine.map((file) => [file.path, file.sha256]))
    files.push(...newest.filter((file) => sums.get(file.path) !== file.sha256).map((file) => ({ path: file.path, content: file.content })))
    deleted.push(...mine.map((file) => file.path).filter((at) => !newest.some((file) => file.path === at)))
    if (same === null) from = null
  } else if (taken === null) {
    throw conflict('name_taken', `This project has a skill "${text.name}" of its own.`, { name: text.name })
  } else if (taken < text.version) {
    isBoth = true
    const old = new Map((await folderAt(tx, input.textId, { ...text, version: taken })).map((file) => [file.path, file]))
    for (const { path: at, content, sha256 } of newest) {
      if (old.get(at)?.sha256 === sha256) continue
      files.push({ path: at, content })
      if (old.has(at)) before.set(at, old.get(at)!.content)
    }
    for (const [at, { content }] of old) {
      if (newest.some((file) => file.path === at) || !mine.some((file) => file.path === at)) continue
      deleted.push(at)
      before.set(at, content)
    }
  }

  const of = (ids: readonly string[]) => ids.map((id): [string, string] => [`agents/${id}.yaml`, now.get(`agents/${id}.yaml`)!])
  const always = agents.slice(0, new Set(input.always).size)
  const [first, others] = [await packageReading().letRead({ files: of(always), skill: text.name, always: true, hasFiles: newest.length > 1 }), await packageReading().letRead({ files: of(agents.slice(always.length)), skill: text.name })]
  const reads = { files: [...first.files, ...others.files], broken: [...first.broken, ...others.broken] }
  refuseFull([first, others])
  if (reads.broken.length > 0) throw conflict('broken_agent', 'Nobody can read what is written in the file of this agent. Repair it first.', { file: reads.broken[0] })
  for (const [at, content] of reads.files) {
    files.push({ path: at, content })
    before.set(at, now.get(at)!)
  }
  const isNew = files.length + deleted.length > reads.files.length
  const writers = isNew ? (await db.writersOf(tx, input.textId, text.version, from ?? 0)).filter((id) => id !== by.userId) : []
  const saved = await saveVersion(env, tx, by, projectId, {
    base: input.base, message: input.message, files, deleted, ...(isBoth && { before }), ...(input.conflicts === 'keep' && { prefer: 'theirs' as const }),
  }, 'person', writers)
  await db.setUse(tx, projectId, input.textId, text.version, new Date(env.now()))
  await record(env, tx, by, 'studio.text.taken', input.textId, { projectId, from, number: text.version, version: saved.version.version, agents: reads.files.length, ...(first.files.length > 0 && { always: first.files.length }) })
  return saved
}

type Coming = z.output<typeof StudioProjectCreate>['texts']
type NewProject = Parameters<typeof createProject>

/** An agent has room for so many texts that it always reads. One more would be a file that nobody can read. */
export function refuseFull(answers: ReadonlyArray<{ full: readonly string[] }>): void {
  const file = answers.flatMap(({ full }) => full)[0]
  if (file !== undefined) throw new ApiError('limit_reached', `An agent always reads at most ${PACKAGE_LIMITS.alwaysRead} texts, and ${file} has so many already.`, { details: { limit: 'studio_always_read', max: PACKAGE_LIMITS.alwaysRead, file } })
}

/**
 * A new project that has shared texts from its first version (LIB-3): each comes in as a skill, and all agents of the files read it. An agent whose
 * file nobody can read stays as it is: whoever repairs it lets it read the text then.
 */
export async function createProjectWith(env: StudioEnv, tx: OrgTx, by: Writer, input: NewProject[3], options: NonNullable<NewProject[4]>, coming: Coming): Promise<StudioProject> {
  if (new Set(coming.map(({ textId }) => textId)).size !== coming.length) throw new ApiError('validation_failed', 'One of the texts stands there twice.', { details: { reason: 'text_twice' } })
  let files = [...input.files]
  const taken: Array<Coming[number] & Pick<db.HeldText, 'name' | 'unitId'> & { agents: number }> = []
  const writers = new Set<string | null>(options.writtenBy ?? [])
  // the units and the person first: whoever closes a unit or takes somebody out holds them, and after them the texts that belonged there
  if (coming.length > 0) {
    await holdTree(tx, 'use')
    if (by.userId !== null) await tx.named('studio.texts.of_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${by.userId} for key share`
  }
  // in the same order for everybody: two new projects never wait for each other
  const held = new Map<string, db.HeldText>()
  for (const id of coming.map(({ textId }) => textId).sort()) {
    const text = await db.lockText(tx, id, 'use')
    if (!text) throw noText()
    held.set(id, text)
  }
  for (const one of coming) {
    const text = held.get(one.textId)!
    if (text.state !== 'open') throw conflict('not_approved', 'Nobody has approved a version of this skill yet.', { version: text.version })
    if (text.audience !== 'everybody') throw conflict('not_shared', 'This skill is for other projects only. Whoever answers for it can share it with this one.')
    if (one.version !== text.version) throw conflict('newer_text', 'Somebody wrote a newer version of this text.', { version: text.version })
    if (files.some(({ path }) => path.startsWith(`skills/${text.name}/`))) throw conflict('name_taken', `This project has a skill "${text.name}" of its own.`, { name: text.name })
    const agents = files.filter(({ path }) => /^agents\/[^/]+\.yaml$/.test(path))
    const folder = await folderAt(tx, one.textId, text)
    const read = await packageReading().letRead({ files: agents.map(({ path, content }): [string, string] => [path, content]), skill: text.name, always: one.read === 'always', hasFiles: folder.length > 1 })
    refuseFull([read])
    const reads = new Map(read.files)
    files = [...files.map((file) => ({ ...file, content: reads.get(file.path) ?? file.content })), ...folder.map(({ path, content }) => ({ path, content }))]
    for (const writer of await db.writersOf(tx, one.textId, text.version, 0)) if (writer !== by.userId) writers.add(writer)
    taken.push({ ...one, name: text.name, unitId: text.unitId, agents: reads.size })
  }
  const project = await createProject(env, tx, by, { ...input, files }, { ...options, writtenBy: [...writers] })
  const line = await lineOf(tx, project.unit?.id ?? null)
  for (const { textId, version, unitId, read, agents } of taken) {
    if (unitId !== null && !line.includes(unitId)) throw conflict('other_unit', 'This text belongs to another unit than the project. Only projects of its unit and below it can take it.')
    await db.setUse(tx, project.id, textId, version, new Date(env.now()))
    await record(env, tx, by, 'studio.text.taken', textId, { projectId: project.id, from: null, number: version, version: 1, agents, ...(read === 'always' && agents > 0 && { always: agents }) })
  }
  return project
}
