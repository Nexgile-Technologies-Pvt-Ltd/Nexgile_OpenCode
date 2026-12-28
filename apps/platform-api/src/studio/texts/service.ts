/**
 * The shared texts of Studio (#1771, docs/agents/shared-texts.md): what holds for the whole organisation, written once, and taken over by
 * projects as a skill.
 *
 * - **A new version changes no project.** A person takes it into each of them, so a release says what it said when it was signed.
 * - **The file says which version a project has.** Nothing has to be kept up to date when somebody goes back to an old version of the project,
 *   puts its files in anew, or gets them from Git.
 * - **A unit has texts of its own** (ORG-3). Projects of that unit and below it take them; whoever may change things there writes them.
 * - **The words keep their authors.** Whoever wrote something in a text cannot approve the release of a project that took it (STU-8).
 *
 * Every change writes its audit row in its own transaction. No row and no log line holds a text.
 */
import { bytesOfDraft, valueOfFile } from '@nexgile/agent-spec/files'
import { idFrom } from '@nexgile/agent-spec/edit'
import { PACKAGE_LIMITS, SkillSchema } from '@nexgile/agent-spec/schema'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_TEXT_LIMITS as L, type StudioProjectTexts, type StudioSaved, type StudioText, type StudioTextAt, type StudioTextList, type StudioTextNew, type StudioTextSecret, type StudioTextTake } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseLocked } from '../locks/check.ts'
import { packageFile } from '../projects/files.ts'
import { holdProject, openProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { filesOf, readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { requireIn, unitForNew } from '../units/rights.ts'
import { isUnder, lineOf } from '../units/store.ts'
import * as db from './store.ts'

export interface Writer extends StudioActor {
  userId: string
}
type Written = z.output<typeof StudioTextNew>
type Taking = z.output<typeof StudioTextTake>

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, by: StudioActor, action: A, textId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_text', id: textId }, outcome: 'success', ...by.meta, details }, tx)
}

const noText = () => new ApiError('not_found', 'There is no such shared text.')
const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const pathOf = (name: string): string => `skills/${name}/SKILL.md`
const bodyOf = (name: string, file: string): string => (valueOfFile(pathOf(name), new TextEncoder().encode(file)) as { body: string }).body

// ── reading ──────────────────────────────────────────────────────────────────

export async function listTexts(tx: OrgTx): Promise<StudioTextList> {
  return { texts: (await db.listTexts(tx)).map(db.textJson), limit: L.texts }
}

export async function getText(tx: OrgTx, id: string): Promise<StudioText> {
  const text = await db.findText(tx, id)
  if (!text) throw noText()
  const { file } = (await db.findVersion(tx, id, text.version))!
  return { text: db.textJson(text), body: bodyOf(text.name, file), versions: await db.versionsOf(tx, id), uses: await db.usesOf(tx, id) }
}

export async function getVersion(tx: OrgTx, id: string, version: number): Promise<StudioTextAt> {
  const text = await db.findText(tx, id)
  if (!text) throw noText()
  const at = await db.findVersion(tx, id, version)
  if (!at) throw new ApiError('not_found', 'This version of the text is not kept.')
  return { version, title: at.title, description: at.description, body: bodyOf(text.name, at.file) }
}

// ── writing ──────────────────────────────────────────────────────────────────

/** The file that every project gets. Refuses what cannot be a skill, and what must not go into every project. */
function fileOf(name: string, { title, description, body }: Pick<Written, 'title' | 'description' | 'body'>) {
  const plain = (text: string) => text.replaceAll(/\r\n?/g, '\n')
  const said = { title, description: plain(description), body: plain(body) }
  for (const field of ['title', 'description', 'body'] as const) {
    const places = secretsInWords(said[field]).map(([start]) => start)
    if (places.length === 0) continue
    const details: StudioTextSecret = { reason: 'secret', field, line: said[field].slice(0, Math.min(...places)).split('\n').length }
    throw new ApiError('validation_failed', 'A password or a key stands in this text. Every project would get it.', { details })
  }
  const skill = { name, description: said.description, body: `${said.body}\n` }
  const { error } = SkillSchema.safeParse(skill)
  if (error) throw new ApiError('validation_failed', error.issues[0]!.message, { details: { reason: 'text', field: String(error.issues[0]!.path[0] ?? 'body') } })
  const { content, sha256 } = packageFile(pathOf(name), new TextDecoder().decode(bytesOfDraft(pathOf(name), skill)))
  return { title, description: said.description, file: content, sha256, characters: [...said.body].length }
}

export async function createText(env: StudioEnv, tx: OrgTx, by: Writer, { unitId: said, ...input }: Written): Promise<StudioText> {
  const unitId = await unitForNew(tx, by, said, 'studio.package.edit')
  const taken = await db.namesInUse(tx)
  if (taken.size >= L.texts) throw new ApiError('limit_reached', `An organisation can have at most ${L.texts} shared texts. Delete one that nobody needs.`, { details: { limit: 'studio_texts', max: L.texts } })
  const name = idFrom(input.title, 'text', taken)
  const file = fileOf(name, input)
  const id = Bun.randomUUIDv7()
  await db.insertText(tx, { id, name, unitId }, { ...file, version: 1, note: input.note, userId: by.userId, at: new Date(env.now()) })
  await record(env, tx, by, 'studio.text.written', id, { version: 1, characters: file.characters })
  return getText(tx, id)
}

export async function writeText(env: StudioEnv, tx: OrgTx, by: Writer, id: string, { base, ...input }: Omit<Written, 'unitId'> & { base: number }): Promise<StudioText> {
  const text = await db.lockText(tx, id, 'change')
  if (!text) throw noText()
  await requireIn(tx, by, text.unitId, 'change', 'studio.package.edit')
  const file = fileOf(text.name, input)
  const newest = (await db.findVersion(tx, id, text.version))!
  // also a second click, or what somebody else wrote meanwhile in the same words
  if (newest.sha256 === file.sha256 && newest.title === file.title) return getText(tx, id)
  if (base !== text.version) throw conflict('newer_version', 'Somebody wrote a newer version of this text.', { base, currentVersion: text.version })
  if (text.version >= L.versionNumber) throw new ApiError('limit_reached', 'This text was changed too often. Make a new one.', { details: { limit: 'studio_text_versions', max: L.versionNumber } })
  const version = text.version + 1
  await db.addVersion(tx, id, { ...file, version, note: input.note, userId: by.userId, at: new Date(env.now()) }, L.versions)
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
  const texts = (await db.listTexts(tx)).flatMap((row) => {
    const { id, name, title, description, version, note, writtenAt } = db.textJson(row)
    const here = standing.get(id)
    const has = here && (here.same ?? here.taken)
    // one of another unit is not for this project, unless it has it already
    if (!has && row.unitId !== null && !above.includes(row.unitId)) return []
    return [{ text: { id, name, title, description, version, note, writtenAt }, has: here && has ? { version: has, changed: here.same === null } : null, isNameTaken: here !== undefined && !has }]
  })
  return { texts, version: project.version }
}

/** Takes a text into a project, or its newer version, and lets agents read it. What the project changed in it stays, unless the person says otherwise. */
export async function takeText(env: StudioEnv, tx: OrgTx, by: Writer, projectId: string, input: Taking): Promise<StudioSaved> {
  const project = await holdProject(tx, projectId)
  await refuseLocked(env, tx, projectId, 'project')
  if (input.base !== project.version) throw conflict('newer_version', 'Somebody saved a newer version.', { base: input.base, currentVersion: project.version, conflicts: [], total: 0 })
  const text = await db.lockText(tx, input.textId, 'use')
  if (!text) throw noText()
  if (!(await isUnder(tx, project.unitId, text.unitId))) throw conflict('other_unit', 'This text belongs to another unit than the project. Only projects of its unit and below it can take it.')
  if (input.version !== text.version) throw conflict('newer_text', 'Somebody wrote a newer version of this text.', { version: text.version })

  const path = pathOf(text.name)
  const agentPaths = [...new Set(input.agents)].map((id) => `agents/${id}.yaml`)
  const now = new Map((await readFiles(tx, projectId, project.version, [path, ...agentPaths])).map(({ path: at, content }) => [at, content]))
  const missing = agentPaths.findIndex((at) => !now.has(at))
  if (missing >= 0) throw new ApiError('validation_failed', `This project has no agent "${[...new Set(input.agents)][missing]}".`, { details: { reason: 'no_agent' } })
  const newest = (await db.findVersion(tx, input.textId, text.version))!
  const { same = null, taken = null } = (await db.standingIn(tx, projectId)).find(({ textId }) => textId === input.textId) ?? {}

  const files: Array<{ path: string; content: string }> = []
  const before = new Map<string, string>()
  let from: number | null = same ?? taken
  const mine = now.get(path)
  if (mine === undefined) {
    const skills = (await filesOf(tx, projectId, project.version)).filter((file) => file.path.startsWith('skills/')).length
    if (skills >= PACKAGE_LIMITS.skills) throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.skills} skills.`, { details: { limit: 'studio_package_skills', max: PACKAGE_LIMITS.skills } })
    from = null
  }
  if (mine === undefined || same !== null || input.conflicts === 'replace') {
    // nothing of the project's own is lost, or the person said so
    if (mine !== newest.file) files.push({ path, content: newest.file })
    if (same === null) from = null
  } else if (taken === null) {
    throw conflict('name_taken', `This project has a skill "${text.name}" of its own.`, { name: text.name })
  } else if (taken < text.version) {
    // changed here, and changed there: both changes together
    before.set(path, (await db.findVersion(tx, input.textId, taken))!.file)
    files.push({ path, content: newest.file })
  }

  const reads = await packageReading().letRead({ files: agentPaths.map((at): [string, string] => [at, now.get(at)!]), skill: text.name })
  if (reads.broken.length > 0) throw conflict('broken_agent', 'Nobody can read what is written in the file of this agent. Repair it first.', { file: reads.broken[0] })
  for (const [at, content] of reads.files) {
    files.push({ path: at, content })
    before.set(at, now.get(at)!)
  }
  const isNew = files.some((file) => file.path === path)
  const writers = isNew ? (await db.writersOf(tx, input.textId, text.version, from ?? 0)).filter((id) => id !== by.userId) : []
  const saved = await saveVersion(env, tx, by, projectId, {
    base: input.base, message: input.message, files, deleted: [], ...(before.has(path) && { before }), ...(input.conflicts === 'keep' && { prefer: 'theirs' as const }),
  }, 'person', writers)
  await db.setUse(tx, projectId, input.textId, text.version, new Date(env.now()))
  await record(env, tx, by, 'studio.text.taken', input.textId, { projectId, from, number: text.version, version: saved.version.version, agents: reads.files.length })
  return saved
}
