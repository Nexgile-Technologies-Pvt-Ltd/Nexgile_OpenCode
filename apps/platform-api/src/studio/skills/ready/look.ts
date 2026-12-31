/**
 * What a person sees of the ready skills (BLD-6): all of them with the copies that stand in the library and in projects, one with everything that is in it, and the copies of one project.
 * No answer here is about an organisation that the person is not in, a project that is shut to them, or a skill of another unit.
 */
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { copyFrom, type ReadyCopy, type ReadySkill } from '@nexgile/agent-spec/skills/ready'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_READY_LIMITS, STUDIO_READY_WRITES,  type StudioReadyCopy, type StudioReadyInProject, type StudioReadyPlace, type StudioReadyReaders, type StudioReadySkill, type StudioReadySkillOne, type StudioReadySkills, studioRightAllows,
} from '@nexgile/platform-client'
import { type Standing } from '../../../authz/policy.ts'
import { packageFile } from '../../projects/files.ts'
import { openProject } from '../../projects/service.ts'
import { filesOf, readFiles } from '../../projects/store.ts'
import { packageReading } from '../../reading/index.ts'
import { mayInUnit } from '../../units/store.ts'
import * as sources from '../from/store.ts'
import type { SkillFiles } from '../from/versus.ts'
import { listOfFiles } from '../incoming.ts'
import type { Caller } from '../service.ts'
import { placesChanged } from './own.ts'
import { contentOf, filesOfReady, findReady, needReady, newerThan, readySkills } from './shelf.ts'
import * as db from './store.ts'

export type Looker = Caller & Standing

/** `isKept`: this copy gets its newer version from the library or from a repository, and nobody is offered another one here. */
const newerOf = (copy: ReadyCopy, isKept: boolean): string | null => (isKept ? null : newerThan(copy))

function skillJson({ id, version, areas, needs, words, search, programs, cases, measured }: ReadySkill, counts: readonly db.CopyCount[]): StudioReadySkill {
  const own = counts.flatMap(({ said, ...row }) => {
    const copy = copyFrom(said)
    return copy?.id === id ? [{ ...row, copy }] : []
  })
  const sum = (rows: ReadonlyArray<{ n: number }>) => rows.reduce((all, { n }) => all + n, 0)
  return {
    id, version, areas: [...areas], words, search, needs: { sees: needs.sees ?? false, tables: needs.tables ?? false, sources: needs.sources ?? false, writes: [...(needs.writes ?? [])] }, programs: [...programs], cases,
    measured: measured && { model: measured.model, judge: measured.judge, day: measured.day, of: measured.cases * measured.runs, with: measured.with, without: measured.without },
    library: sum(own.filter((row) => row.in === 'library')), projects: sum(own.filter((row) => row.in === 'project')), older: sum(own.filter(({ copy, isKept }) => newerOf(copy, isKept) !== null)),
  }
}

export async function listReady(tx: OrgTx): Promise<StudioReadySkills> {
  const counts = await db.countCopies(tx)
  return { skills: readySkills().map((skill) => skillJson(skill, counts)), library: await db.countLibrary(tx) }
}

const listOf = (files: Readonly<Record<string, string>>) => {
  const all = Object.entries(files).map(([path, content]) => packageFile(path, content))
  const contents = new Map(all.map(({ path, content }) => [path, content]))
  return listOfFiles(all).map((file) => ({ ...file, content: contents.get(file.path)! }))
}

export async function getReady(tx: OrgTx, by: Looker, id: string): Promise<StudioReadySkillOne> {
  const skill = needReady(id)
  const { files, cases } = await contentOf(id)
  const rows = [...(await db.copiesInLibrary(tx, id)), ...(await db.copiesInProjects(tx, id, by))]
  const copies = rows.flatMap((row) => {
    const copy = copyFrom(row.said)
    return copy ? [{ row, copy, newer: newerOf(copy, row.isKept) }] : []
  }).sort((a, b) => Number(a.newer === null) - Number(b.newer === null))
  const shown: StudioReadyPlace[] = []
  for (const { row, copy, newer } of copies.slice(0, STUDIO_READY_LIMITS.copies)) {
    const mayChange = by.writes && (row.in === 'library' ? mayInUnit(row, 'change') : row.grant !== null && studioRightAllows(row.grant, 'studio.package.edit'))
    shown.push({ in: row.in, id: row.id, title: row.title, name: row.name, readyId: id, version: copy.version, language: copy.language, newer, own: await ownOf(tx, row, copy), mayChange })
  }
  return {
    skill: skillJson(skill, rows.map(({ in: where, said, isKept }) => ({ in: where, said, isKept, n: 1 }))), changes: [...skill.changes], files: { en: listOf(files.en), de: listOf(files.de) },
    cases: cases.map((one) => ({ title: one.title, in: one.in, says: one.says, files: (one.files ?? []).map(({ name, text }) => ({ name, text })), has: [...(one.has ?? [])], hasNot: [...(one.has_not ?? [])], judge: [...(one.judge ?? [])] })),
    copies: shown,
  }
}

/** How many places somebody changed in this copy. Null for a version that this service does not have. */
async function ownOf(tx: OrgTx, { in: where, id, name }: Pick<db.PlaceRow, 'in' | 'id' | 'name'>, copy: ReadyCopy): Promise<number | null> {
  if (!findReady(copy.id)?.changes.some(({ version }) => version === copy.version)) return null
  const mine: SkillFiles = where === 'project' ? await db.folderOf(tx, id, name) : (await sources.filesWithText(tx, id, (await sources.standingOf(tx, id))!.version))!.files
  return placesChanged(await filesOfReady(copy, name), mine)
}

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [])
/** The calls with which an agent looks something up in texts, and those with which it asks tables. */
const LOOKS_UP = ['search', 'facts', 'ask_facts', 'ask_web', 'page', 'browse', 'resource']

/** Who could read a skill here, and what each of them can do beside it. */
export async function readersIn(tx: OrgTx, projectId: string, mayChange: boolean): Promise<StudioReadyReaders> {
  const { version } = await openProject(tx, projectId)
  const paths = (await filesOf(tx, projectId, version)).map(({ path }) => path)
  const of = (pattern: RegExp) => paths.filter((path) => pattern.test(path))
  const files = await readFiles(tx, projectId, version, of(/^(?:agents|ontology\/reads)\/[^/]+\.yaml$/))
  const values = await packageReading().values(files)
  const said = files.map(({ path }, at) => ({ path, id: path.slice(path.lastIndexOf('/') + 1, -'.yaml'.length), value: record(values[at]) }))
  const calls = new Map(said.filter(({ path }) => path.startsWith('ontology/')).map(({ id, value }) => [`read:${id}`, Object.keys(record(value.call))]))
  // one that says nothing has no place where the name of a skill could go
  const agents = said.filter(({ path, value }) => path.startsWith('agents/') && Object.keys(value).length > 0).map(({ id, value }): StudioReadyReaders['agents'][number] => {
    const own = [...words(value.tools), ...words(record(value.team).tools)].flatMap((tool) => calls.get(tool) ?? [])
    const kinds = words(record(value.write_files).kinds)
    const always = words(value.always_read)
    return {
      id, title: typeof value.title === 'string' && value.title.trim() !== '' ? value.title.slice(0, 200) : id, always, whenNeeded: words(value.skills).filter((name) => !always.includes(name)),
      writes: STUDIO_READY_WRITES.filter((kind) => kinds.includes(kind)), tables: own.includes('question'), sources: own.some((call) => LOOKS_UP.includes(call)), callsTools: value.max_tool_calls !== 0,
    }
  })
  const names = of(/^skills\/[^/]+\/SKILL\.md$/).map((path) => path.slice('skills/'.length, -SKILL_TEXT.length - 1))
  return { version, names, agents: agents.sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1)), mayChange }
}

export async function readyInProject(tx: OrgTx, projectId: string): Promise<StudioReadyInProject> {
  const { version } = await openProject(tx, projectId)
  const copies: StudioReadyCopy[] = []
  for (const { name, said, isKept } of await db.copiesOfProject(tx, projectId)) {
    const copy = copyFrom(said)
    if (!copy) continue
    const newer = newerOf(copy, isKept)
    copies.push({ name, readyId: copy.id, version: copy.version, language: copy.language, newer, own: newer === null ? null : await ownOf(tx, { in: 'project', id: projectId, name }, copy) })
  }
  return { version, copies }
}
