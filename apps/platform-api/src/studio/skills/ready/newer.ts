/**
 * A newer version of a ready skill for a copy of it (BLD-6), in the library or in a project. The service has the version that the copy is of, so what somebody changed since is known without
 * anything being kept about it. Both changes are put together by the rules of a newer version from a repository (`../from/versus.ts`): what only one side changed is joined, and where both
 * changed the same place the person says which one counts. Nothing is newer before a person has pressed the button. In the library it waits for its approval again.
 */
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { isNewerVersion, readyCopyOf, sayCopy, type ReadyCopy } from '@nexgile/agent-spec/skills/ready'
import type { OrgTx } from '@nexgile/db'
import type { StudioReadyNewer, StudioReadyTakeNewer, StudioReadyTakeNewerIn, StudioSaved, StudioSkill } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../../http/errors.ts'
import { refuseChange } from '../../branches/check.ts'
import { holdProject, openProject, saveVersion } from '../../projects/service.ts'
import { noText, type Writer } from '../../texts/service.ts'
import * as texts from '../../texts/store.ts'
import { noUnitRight, requireIn } from '../../units/rights.ts'
import { mayInUnit } from '../../units/store.ts'
import { shownFiles, sidesSaid } from '../from/newer.ts'
import * as sources from '../from/store.ts'
import { filesAfter, versus, type SkillFiles, type Versus } from '../from/versus.ts'
import { incoming, skillOf } from '../incoming.ts'
import { conflict, insertNext } from '../put.ts'
import { getSkill, type Caller, type SkillsEnv } from '../service.ts'
import { findSkill } from '../store.ts'
import { asCopyOf, filesOfReady, needReady, newerThan } from './shelf.ts'
import * as db from './store.ts'
import { record, refuseOther } from './take.ts'

const noCopy = () => conflict('no_copy', 'This is no copy of a ready skill. Its head would say which one.')
const isKept = () => conflict('comes_from_elsewhere', 'The newer versions of this copy come from the library or from the repository where somebody took it.')
const noNewer = () => new ApiError('not_found', 'There is no newer version of this ready skill.', { details: { reason: 'no_newer' } })

interface Compared {
  title: string
  /** The number of the version here that it was compared with. */
  base: number
  copy: ReadyCopy
  newest: ReadyCopy
  mine: SkillFiles
  versus: Versus
}
type Standing = Pick<Compared, 'title' | 'base' | 'mine'> & { name: string; isKept: boolean }

async function compare({ title, base, mine, name, isKept: isOther }: Standing): Promise<Compared> {
  const copy = readyCopyOf(mine.get(SKILL_TEXT) ?? '')
  if (!copy) throw noCopy()
  if (isOther) throw isKept()
  const version = newerThan(copy)
  if (version === null) throw noNewer()
  const newest = { ...copy, version }
  return { title, base, copy, newest, mine, versus: await versus(name, await filesOfReady(copy, name), mine, await filesOfReady(newest, name)) }
}

const answerOf = ({ title, base, copy, newest, versus: { files, own } }: Compared): StudioReadyNewer => ({
  readyId: copy.id, language: copy.language, version: copy.version, newest: newest.version, changes: needReady(copy.id).changes.filter(({ version }) => isNewerVersion(version, copy.version)).map((one) => ({ ...one })), base, title, own, files: shownFiles(files),
})

/** The files that the person said, which say that they are a copy of the newest version. */
const chosen = ({ mine, newest, versus: found }: Compared, choices: Parameters<typeof sidesSaid>[1]): Map<string, string> => asCopyOf(filesAfter(mine, found, sidesSaid(found, choices)), newest)

// ── in the library ───────────────────────────────────────────────────────────

/** What stands in the library, for somebody who may change it there. */
const ofLibrary = (env: SkillsEnv, orgId: string, by: Writer, id: string): Promise<Standing & { version: number }> =>
  env.db.withOrg(orgId, async (tx) => {
    const row = await findSkill(tx, id)
    if (!row) throw noText()
    if (!mayInUnit(row, 'change')) throw noUnitRight('studio.package.edit', row.unitId)
    const { name, newest, version } = (await sources.standingOf(tx, id))!
    const { files } = (await sources.filesWithText(tx, id, version))!
    return { title: row.title, base: newest, version, name, mine: files, isKept: (await sources.findFollow(tx, id)) !== null }
  }, { userId: by.userId, name: 'studio.ready.newer' })

export const newerInLibrary = async (env: SkillsEnv, orgId: string, by: Writer, id: string): Promise<StudioReadyNewer> => answerOf(await compare(await ofLibrary(env, orgId, by, id)))

export async function takeNewerInLibrary(env: SkillsEnv, orgId: string, by: Caller, id: string, { newest, base, choices, note }: z.output<typeof StudioReadyTakeNewer>): Promise<StudioSkill> {
  const standing = await ofLibrary(env, orgId, by, id)
  if (base !== standing.base) throw newerVersion(base, standing.base)
  const found = await compare(standing)
  refuseOther(needReady(found.copy.id), newest)
  // it is read once more like the folder of a stranger: put together, it can be something that neither of the two was
  const folder = await incoming(skillOf(new Map([...chosen(found, choices)].map(([path, content]) => [path, bytesOfWords(content)]))), standing.name)
  return env.db.withOrg(orgId, async (tx) => {
    const held = await texts.lockText(tx, id, 'change')
    if (!held) throw noText()
    await requireIn(tx, by, held.unitId, 'change', 'studio.package.edit')
    // somebody was faster, perhaps with this same press
    if (held.newest !== base) throw newerVersion(base, held.newest)
    await insertNext(env, tx, by, id, held, folder, { title: standing.title, note, from: standing.version, source: { kind: 'ready', ...found.newest }, came: null })
    return getSkill(tx, by, id)
  }, { userId: by.userId, name: 'studio.ready.take_newer' })
}
const newerVersion = (base: number, currentVersion: number) => conflict('newer_version', 'Somebody wrote a newer version of this skill.', { base, currentVersion })

// ── in a project ─────────────────────────────────────────────────────────────

/** What stands in the newest version of the project. */
async function ofProject(tx: OrgTx, projectId: string, name: string): Promise<Standing> {
  const project = await openProject(tx, projectId)
  const mine = await db.folderOf(tx, projectId, name)
  if (!mine.has(SKILL_TEXT)) throw new ApiError('not_found', 'This project has no such skill.', { details: { reason: 'no_skill' } })
  return { title: project.title, base: project.version, name, mine, isKept: (await db.copiesOfProject(tx, projectId)).some((copy) => copy.name === name && copy.isKept) }
}
const inProject = <T>(env: SkillsEnv, orgId: string, by: Writer, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, work, { userId: by.userId, name })

export const newerInProject = async (env: SkillsEnv, orgId: string, by: Writer, projectId: string, name: string): Promise<StudioReadyNewer> =>
  answerOf(await compare(await inProject(env, orgId, by, 'studio.ready.newer_in', (tx) => ofProject(tx, projectId, name))))

export async function takeNewerInProject(env: SkillsEnv, orgId: string, by: Writer, projectId: string, name: string, { newest, base, choices, message }: z.output<typeof StudioReadyTakeNewerIn>): Promise<StudioSaved> {
  const standing = await inProject(env, orgId, by, 'studio.ready.newer_in', (tx) => ofProject(tx, projectId, name))
  if (base !== standing.base) throw newerProject(base, standing.base)
  const found = await compare(standing)
  refuseOther(needReady(found.copy.id), newest)
  const after = chosen(found, choices)
  // the same rules as for a folder that comes into the library. A copy that somebody broke since says which file is wrong
  skillOf(new Map([...after].map(([path, content]) => [path, bytesOfWords(content)])))
  const folder = `skills/${name}/`
  const files = [...after].filter(([path, content]) => found.mine.get(path) !== content).map(([path, content]) => ({ path: `${folder}${path}`, content }))
  const deleted = [...found.mine.keys()].filter((path) => !after.has(path)).map((path) => `${folder}${path}`)
  return inProject(env, orgId, by, 'studio.ready.take_newer_in', async (tx) => {
    const project = await holdProject(tx, projectId)
    await refuseChange(env, tx, by, projectId, 'project')
    if (base !== project.version) throw newerProject(base, project.version)
    const saved = await saveVersion(env, tx, by, projectId, { base, message, files, deleted })
    await record(env, tx, by, projectId, { skill: sayCopy(found.newest), from: found.copy.version, version: saved.version.version, agents: 0 })
    return saved
  })
}
const newerProject = (base: number, currentVersion: number) => conflict('newer_version', 'Somebody saved a newer version.', { base, currentVersion, conflicts: [], total: 0 })
