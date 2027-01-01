/**
 * A model goes into a draft as a role, never as a fixed name, and with a reserve (BLD-2): the area says which model has the role, so a newer one there needs no new release. Only the
 * file of the agent and `models.yaml` change, and each comment and the order of the fields stay.
 */
import { bytesOfDraft, type PackageFiles, valueOfFile } from '../files/index.ts'
import { filePath } from '../schema/index.ts'

export interface TakenModel {
  role: string
  /** The role that steps in when no model of the first one can be reached. Null: none. */
  reserve: string | null
}

const MODELS = 'models.yaml'
type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

export type ChangedText = { path: string; content: string }

/** The files that are other ones with it. Null: there is no such agent, or nobody can read one of the two files. */
export function withModel(files: PackageFiles, agent: string, { role, reserve }: TakenModel): ChangedText[] | null {
  const path = filePath('agents', agent)
  const [ofAgent, ofModels] = [files.get(path), files.get(MODELS)]
  const file = ofAgent && valueOfFile(path, ofAgent)
  const said = ofModels ? valueOfFile(MODELS, ofModels) : { models: {} }
  if (!isFields(file) || !isFields(said) || !isFields(said.models)) return null

  const models: Fields = { ...said.models }
  const mine = Object.hasOwn(models, role) && isFields(models[role]) ? models[role] : {}
  // a reserve that somebody has written counts for each agent of this role, so it stays
  const wanted = mine.reserve ?? (reserve === role ? null : reserve)
  models[role] = { ...mine, ...(wanted !== null && { reserve: wanted }) }
  if (typeof wanted === 'string' && !Object.hasOwn(models, wanted)) models[wanted] = {}

  return changed([{ path, before: ofAgent!, value: { ...file, model: role } }, { path: MODELS, before: ofModels, value: { ...said, models } }])
}

/**
 * The same for a try of the tests, of which nothing is kept: no role has a reserve there. The tests run once more with each reserve, and that says nothing about the model that is tried.
 */
export function toTry(files: PackageFiles, agent: string, role: string): ChangedText[] | null {
  const said = files.get(MODELS) ? valueOfFile(MODELS, files.get(MODELS)!) : { models: {} }
  if (!isFields(said) || !isFields(said.models)) return null
  const models = Object.fromEntries(Object.entries(said.models).map(([id, model]) => [id, isFields(model) ? Object.fromEntries(Object.entries(model).filter(([field]) => field !== 'reserve')) : model]))
  const [alone] = changed([{ path: MODELS, before: files.get(MODELS), value: { ...said, models } }])
  const without = alone ? new Map([...files, [MODELS, new TextEncoder().encode(alone.content)]]) : files
  const more = withModel(without, agent, { role, reserve: null })
  return more && [...(alone && !more.some(({ path }) => path === MODELS) ? [alone] : []), ...more]
}

function changed(files: Array<{ path: string; before: Uint8Array | undefined; value: Fields }>): ChangedText[] {
  return files.flatMap(({ path: one, before, value }) => {
    const [was, is] = [before && new TextDecoder().decode(before), new TextDecoder().decode(bytesOfDraft(one, value, before))]
    return is === was ? [] : [{ path: one, content: is }]
  })
}
