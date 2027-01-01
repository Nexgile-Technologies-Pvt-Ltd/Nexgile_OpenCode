/**
 * Somebody takes a ready skill (BLD-6): into the library, where it waits for the approval of somebody else like everything that comes in there, or into a project, whose release needs its
 * second person as before. What comes in is the text that the page showed, in the language that the person chose, and the head of it says what it is a copy of. Or they try it first, in a
 * small project of their own.
 *
 * There is no way around a rule in it: the same rights, limits, locks, protected branches and rows of the record as for a skill that somebody writes there by hand.
 */
import { bytesOfWords, wordsOf } from '@nexgile/agent-spec/files'
import { idProblem, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { projectOfSkill, sayCopy, TRY_AGENT, type ReadyCopy, type ReadySkill } from '@nexgile/agent-spec/skills/ready'
import type { OrgTx } from '@nexgile/db'
import type { StudioProjectAccessKind, StudioReadyTake, StudioReadyTakeInto, StudioReadyTry, StudioReadyTrying, StudioSaved, StudioSkill } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditDetailsOf } from '../../../audit/catalogue.ts'
import { ApiError } from '../../../http/errors.ts'
import { refuseChange } from '../../branches/check.ts'
import { createProject, holdProject, saveVersion, type StudioEnv } from '../../projects/service.ts'
import { filesOf, findProject, projectJson, readFiles } from '../../projects/store.ts'
import type { TellEnv } from '../../second-person.ts'
import { packageReading } from '../../reading/index.ts'
import { refuseFull, type Writer } from '../../texts/service.ts'
import * as texts from '../../texts/store.ts'
import { unitForNew } from '../../units/rights.ts'
import { incoming, skillOf } from '../incoming.ts'
import { conflict, insertNew, nameTaken, ownerFrom, sumOf } from '../put.ts'
import { getSkill, type Caller } from '../service.ts'
import * as skills from '../store.ts'
import { contentOf, filesOfReady, needReady } from './shelf.ts'
import * as db from './store.ts'

export function record(env: StudioEnv, tx: OrgTx, by: Writer, projectId: string, details: AuditDetailsOf<'studio.ready_skill.taken'>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.ready_skill.taken', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...by.meta, details }, tx)
}

/** 409 when the service was renewed since the person looked: they take what they have seen, and nothing else. */
export function refuseOther(skill: ReadySkill, version: string): void {
  if (skill.version !== version) throw conflict('newer_ready', `Version ${skill.version} of this ready skill is there. Look at that one.`, { version: skill.version })
}
function nameFrom(said: string | undefined, id: string, field: string): string {
  const name = said ?? id
  const problem = idProblem(name)
  if (problem !== null) throw new ApiError('validation_failed', problem, { details: { reason: 'skill', field } })
  return name
}

// ── into the library ─────────────────────────────────────────────────────────

export async function takeIntoLibrary(env: StudioEnv & TellEnv, tx: OrgTx, by: Caller, readyId: string, input: z.output<typeof StudioReadyTake>): Promise<StudioSkill> {
  const { version, language, note } = input
  const skill = needReady(readyId)
  refuseOther(skill, version)
  const name = nameFrom(input.name, readyId, 'name')
  const title = input.title ?? skill.words[language].title
  // read like the folder of a stranger: the same rules for its names, sizes and head, and the same look at what is in it
  const folder = await incoming(skillOf(new Map([...(await filesOfReady({ id: readyId, version, language }, name))].map(([path, content]) => [path, bytesOfWords(content)]))), name)
  const unitId = await unitForNew(tx, by, input.unitId, 'studio.package.edit')
  const taken = await texts.namesInUse(tx)
  if (taken.has(name)) {
    const there = (await skills.skillsNamed(tx, [name])).get(name)!
    // the same request once more, whose answer never came back
    if (there.isSeen && there.newest === 1 && there.writtenBy === by.userId && there.title === title && there.sum === sumOf(folder)) return getSkill(tx, by, there.id)
    throw nameTaken(name, there)
  }
  const owner = input.owner === undefined ? { id: by.userId, role: null } : await ownerFrom(tx, input.owner)
  const { id } = await insertNew(env, tx, by, taken, { title, note, unitId, owner, name, named: () => Promise.resolve(folder), source: { kind: 'ready', id: readyId, version, language }, came: null })
  return getSkill(tx, by, id)
}

// ── into a project ───────────────────────────────────────────────────────────

export async function takeIntoProject(env: StudioEnv, tx: OrgTx, by: Writer, projectId: string, input: z.output<typeof StudioReadyTakeInto>): Promise<StudioSaved> {
  const { readyId, version, language, base, message } = input
  const skill = needReady(readyId)
  const name = nameFrom(input.name, readyId, 'name')
  const project = await holdProject(tx, projectId)
  await refuseChange(env, tx, by, projectId, 'project')
  refuseOther(skill, version)
  if (base !== project.version) throw conflict('newer_version', 'Somebody saved a newer version.', { base, currentVersion: project.version, conflicts: [], total: 0 })

  const folder = `skills/${name}/`
  const standing = await filesOf(tx, projectId, project.version)
  if (standing.some(({ path }) => path.startsWith(folder))) throw conflict('name_taken', `This project has a skill "${name}" already.`, { name })
  const count = standing.filter(({ path }) => /^skills\/[^/]+\/SKILL\.md$/.test(path)).length
  if (count >= PACKAGE_LIMITS.skills) throw new ApiError('limit_reached', `A package can have at most ${PACKAGE_LIMITS.skills} skills.`, { details: { limit: 'studio_package_skills', max: PACKAGE_LIMITS.skills } })

  // whoever is named in both reads it always
  const always = [...new Set(input.always)]
  const whenNeeded = [...new Set(input.agents)].filter((id) => !always.includes(id))
  const pathOf = (id: string) => `agents/${id}.yaml`
  const now = new Map((await readFiles(tx, projectId, project.version, [...always, ...whenNeeded].map(pathOf))).map(({ path, content }) => [path, content]))
  const missing = [...always, ...whenNeeded].find((id) => !now.has(pathOf(id)))
  if (missing !== undefined) throw new ApiError('validation_failed', `This project has no agent "${missing}".`, { details: { reason: 'no_agent' } })
  const of = (ids: readonly string[]) => ids.map((id): [string, string] => [pathOf(id), now.get(pathOf(id))!])
  const copy: ReadyCopy = { id: readyId, version, language }
  const own = [...(await filesOfReady(copy, name))]
  const [first, others] = [await packageReading().letRead({ files: of(always), skill: name, always: true, hasFiles: own.length > 1 }), await packageReading().letRead({ files: of(whenNeeded), skill: name })]
  refuseFull([first, others])
  const broken = [...first.broken, ...others.broken][0]
  if (broken !== undefined) throw conflict('broken_agent', 'Nobody can read what is written in the file of this agent. Repair it first.', { file: broken })

  const files = [...own.map(([path, content]) => ({ path: `${folder}${path}`, content })), ...[...first.files, ...others.files].map(([path, content]) => ({ path, content }))]
  // a skill of the library had this name here once: this one is no version of that
  await db.forgetUse(tx, projectId, name)
  const saved = await saveVersion(env, tx, by, projectId, { base, message, files, deleted: [] })
  await record(env, tx, by, projectId, { skill: sayCopy(copy), from: null, version: saved.version.version, agents: first.files.length + others.files.length, ...(first.files.length > 0 && { always: first.files.length }) })
  return saved
}

// ── to try it ────────────────────────────────────────────────────────────────

/** What the package of such a project is called. By it somebody who presses again finds the one that they have. */
export const tryName = (id: string, language: string): string => `try-${id}-${language}`

/** A small project with one agent that has the skill, and the ten cases of the skill as its tests. Whoever pressed the button before gets the one that they made then. */
export async function tryIt(env: StudioEnv, tx: OrgTx, by: Writer, readyId: string, { language }: z.output<typeof StudioReadyTry>, access: StudioProjectAccessKind | undefined): Promise<StudioReadyTrying> {
  const skill = needReady(readyId)
  const { files, cases } = await contentOf(readyId)
  const name = tryName(readyId, language)
  await db.lockTries(tx, by.userId)
  const there = await db.findTry(tx, by.userId, name, sayCopy({ id: readyId, version: skill.version, language }))
  const mine = there === null ? null : await findProject(tx, there)
  if (mine) return { project: projectJson(mine), agent: TRY_AGENT, wasThere: true }
  const written = [...projectOfSkill({ skill, language, files: files[language], cases, name })].map(([path, bytes]) => ({ path, content: wordsOf(bytes) }))
  const { title, description } = TRY_WORDS[language](skill.words[language].title)
  const project = await createProject(env, tx, by, { title, description, files: written, message: '' }, { access })
  return { project, agent: TRY_AGENT, wasThere: false }
}
const TRY_WORDS = {
  en: (title: string) => ({ title: `Try: ${title}`, description: `To try the ready skill "${title}". Its ten cases are the tests of this project. Delete it when nobody needs it any more.` }),
  de: (title: string) => ({ title: `Ausprobieren: ${title}`, description: `Zum Ausprobieren des fertigen Skills „${title}“. Seine zehn Fälle sind die Tests dieses Projekts. Löscht es, wenn es niemand mehr braucht.` }),
}
