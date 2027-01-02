/**
 * The values of the steps in one project (BLD-9, docs/agents/ways.md#values-of-a-step): which places of its files are different on purpose, what each step's branch says
 * there, and a new value in one of them. The value itself stands in the files of the branch and nowhere else, so a change of it is a version like every other: rights,
 * locks, protection, limits and the record hold.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_WAY_LIMITS as L, type StudioStepSettings, type StudioStepValue, type StudioStepValueAdd, type StudioStepValuePut, type StudioStepValues } from '@nexgile/platform-client'
import type { Single } from '@nexgile/agent-spec/merge'
import type { z } from 'zod'
import { allowsInProject, type ProjectStanding } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import { mayReleaseProject } from '../branches/check.ts'
import { holdBranch, holdMain, type BranchActor, type BranchEnv } from '../branches/service.ts'
import { listBranches, type BranchRow } from '../branches/store.ts'
import { openProject, saveVersion } from '../projects/service.ts'
import { filesOf, person, readFiles } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { isSecret, isYaml } from './reading.ts'
import { branchesOfSteps, recordWay, refuseWay } from './service.ts'
import { deleteValue, insertValue, listValues, wayOf, type StepRow, type ValuePlace } from './store.ts'

const mayEdit = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.package.edit')
const noPlace = (): ApiError => refuseWay('no_such_place', 'This branch has no single value there.')
const noValue = (): ApiError => new ApiError('not_found', 'The project has no such value of a step.')

async function stepsOf(tx: OrgTx, projectId: string): Promise<{ mainId: string; steps: StepRow[]; branches: BranchRow[] }> {
  const project = await openProject(tx, projectId)
  const mainId = project.branchOf ?? project.id
  const { way } = await wayOf(tx, mainId)
  if (!way) throw refuseWay('no_way', 'This project goes no way, so it has no steps.')
  return { mainId, steps: way.steps, branches: await listBranches(tx, mainId) }
}

type Said = { state: 'value'; value: Single } | { state: 'file'; sha256: string } | { state: 'missing' } | { state: 'secret' }
/** What the newest version of a branch says at each of these places, in their order. */
async function saidBy(tx: OrgTx, branch: BranchRow, places: readonly ValuePlace[]): Promise<Said[]> {
  const sums = new Map((await filesOf(tx, branch.id, branch.version)).map(({ path, sha256 }) => [path, sha256]))
  const inFile = Map.groupBy(places.filter(({ file, path }) => path.length > 0 && sums.has(file)), ({ file }) => file)
  const files = inFile.size === 0 ? [] : (await readFiles(tx, branch.id, branch.version, [...inFile.keys()])).map(({ path, content }) => ({ path, content, places: inFile.get(path)!.map((one) => one.path) }))
  const read = await packageReading().singles({ files })
  const found = new Map(files.flatMap(({ path }, at) => inFile.get(path)!.map(({ id }, nth) => [id, read[at]?.[nth] ?? null] as const)))
  return places.map(({ id, file, path }): Said => {
    if (path.length === 0) return sums.has(file) ? { state: 'file', sha256: sums.get(file)! } : { state: 'missing' }
    const one = found.get(id)
    return !one ? { state: 'missing' } : isSecret(one.value) ? { state: 'secret' } : { state: 'value', value: one.value }
  })
}

export async function viewValues(tx: OrgTx, actor: BranchActor, projectId: string): Promise<StudioStepValues> {
  const { mainId, steps, branches } = await stepsOf(tx, projectId)
  const places = await listValues(tx, mainId)
  const { at } = branchesOfSteps(steps, branches, projectId)
  const mayRelease = await mayReleaseProject(tx, mainId, actor.userId)
  const columns = await Promise.all(at.flatMap((branch, nth) => (branch ? [{ step: steps[nth]!.id, branch }] : [])).map(async (one) => ({ ...one, says: await saidBy(tx, one.branch, places) })))
  return {
    may: { change: mayEdit(actor) },
    values: places.map(({ id, file, path, addedBy, addedByName, addedAt }, nth): StudioStepValue => {
      const says = columns.map(({ says }) => says[nth]!)
      return {
        id, file, path, added: { by: person(addedBy, addedByName), at: addedAt.toISOString() },
        cells: columns.map(({ step, branch }, of) => {
          const said = says[of]!
          return {
            step, branch: { id: branch.id, name: branch.name, version: branch.version }, state: said.state, value: said.state === 'value' ? said.value : null,
            mayChange: said.state === 'value' && mayEdit(actor) && (!branch.isProtected || mayRelease),
          }
        }),
        differs: new Set(says.map((one) => JSON.stringify(one))).size > 1,
      }
    }),
  }
}

/** What of this branch can be a value of the step. */
export async function lookForSettings(tx: OrgTx, projectId: string, search: string): Promise<StudioStepSettings> {
  const { mainId, branches } = await stepsOf(tx, projectId)
  const branch = branches.find(({ id }) => id === projectId)!
  const named = (await listValues(tx, mainId)).map(({ file, path }) => ({ file, path }))
  const files = (await readFiles(tx, branch.id, branch.version)).map(({ path, content }): [string, string] => [path, content])
  const found = await packageReading().settings({ files, search, named, limit: L.settings })
  if (!found) throw new ApiError('limit_reached', 'This project is too large to look through all of its settings.', { details: { limit: 'settings', reason: 'too_large' } })
  return found
}

export async function addValue(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, { file, path }: z.output<typeof StudioStepValueAdd>): Promise<StudioStepValues> {
  const main = await holdMain(tx, actor, projectId)
  const { mainId, branches } = await stepsOf(tx, projectId)
  const places = await listValues(tx, mainId)
  const branch = branches.find(({ id }) => id === projectId)!
  const same = places.find((one) => one.file === file && JSON.stringify(one.path) === JSON.stringify(path))
  // the same press twice
  if (same) return viewValues(tx, actor, projectId)
  if (places.some((one) => one.file === file && (one.path.length === 0 || path.length === 0))) throw refuseWay('named_already', 'The whole file and a place in it cannot both be a value of the step. Take the other one away first.')
  if (places.length >= L.values) throw new ApiError('limit_reached', `A project can have at most ${L.values} values of its steps.`, { details: { limit: 'studio_step_values', max: L.values } })
  const [said] = await saidBy(tx, branch, [{ id: 'new', file, path, addedBy: null, addedByName: null, addedAt: new Date(0) }])
  if (said!.state === 'missing') throw path.length === 0 || isYaml(file) ? noPlace() : refuseWay('no_such_place', 'Only a file of settings has single values. Take the whole file.')
  if (said!.state === 'secret') throw aSecret()
  const id = Bun.randomUUIDv7()
  await insertValue(tx, main.id, { id, file, path }, actor.userId, new Date(env.now()))
  await recordWay(env, tx, actor, 'studio.step_value.added', { type: 'studio_project', id: main.id }, { valueId: id, isFile: path.length === 0 })
  return viewValues(tx, actor, projectId)
}
const aSecret = (): ApiError => new ApiError('validation_failed', 'This looks like a password or a key. It belongs to a connection of the Runtime, and never into a package.', { details: [{ path: 'value', message: 'must be no password and no key' }] })

/** Writes another value into the branch of a step. That is a version of the branch, as if somebody had changed the file. */
export async function putValue(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, id: string, { branch: branchId, version, value }: z.output<typeof StudioStepValuePut>): Promise<StudioStepValues> {
  const main = await holdMain(tx, actor, projectId)
  const place = (await listValues(tx, main.id)).find((one) => one.id === id)
  if (!place) throw noValue()
  const branch = await holdBranch(tx, main, branchId)
  if (typeof value === 'string' && isSecret(value)) throw aSecret()
  const [file] = place.path.length === 0 ? [] : await readFiles(tx, branch.id, branch.version, [place.file])
  const next = file && (await packageReading().putSingle({ content: file.content, place: place.path, value }))
  if (!file || next === null || next === undefined) throw noPlace()
  if (next !== file.content) {
    if (branch.version !== version) throw refuseWay('newer_version', `Somebody changed the branch "${branch.name}" since you looked at it. Look at it again.`)
    await saveVersion(env, tx, actor, branch.id, { base: version, message: '', named: false, files: [{ path: place.file, content: next }], deleted: [] })
  }
  return viewValues(tx, actor, projectId)
}

export async function removeValue(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, id: string): Promise<void> {
  const main = await holdMain(tx, actor, projectId)
  if (!(await deleteValue(tx, main.id, id))) throw noValue()
  await recordWay(env, tx, actor, 'studio.step_value.removed', { type: 'studio_project', id: main.id }, { valueId: id })
}
