/** The things of a package: an agent, a read, a rule, an action, a policy, a connection. Each is a file, or an entry of the file that holds all of them. */
import { referencesOf, withNewNames } from '../changes/references.ts'
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { fieldOfThing } from '../meanings/index.ts'
import type { BusinessObject } from '../schema/objects.ts'
import { PACKAGE_PARTS, filePath, idProblemOf, partOfPath, type PartName } from '../schema/package.ts'
import type { MapThing } from '../schema/things.ts'
import { skillOfFile } from '../schema/skill-files.ts'
import { kindOfTemplate } from '../schema/written-files.ts'
import type { Json } from '../schema/values.ts'
import { EditError, type PlaceOfUse } from './problem.ts'
import { isFields, type Fields } from './raw.ts'

/** The parts whose things stand in one file, by their names. */
const IN_ONE_FILE: Partial<Record<PartName, string>> = { connections: 'connections', models: 'models' }

/** What a command has changed: the new value of a file, or null for one that is gone. A policy is a text. */
export type NewValues = Map<string, unknown>

const nameField = (part: PartName) => (part === 'skills' ? 'name' : 'id')
/** A part whose files are one text, or bytes, and have no fields. */
export const isWhole = (part: PartName): boolean => PACKAGE_PARTS[part].format === 'text' || PACKAGE_PARTS[part].format === 'file'

/** The files beside the text of a skill, by their paths in its folder. */
export const filesOfSkill = (files: PackageFiles, skill: string): string[] =>
  [...files.keys()].flatMap((file) => {
    const { part, id } = partOfPath(file) ?? {}
    return part === 'skillFiles' && skillOfFile(id!).skill === skill ? [skillOfFile(id!).path] : []
  }).sort()

const titleOf = (part: PartName) => PACKAGE_PARTS[part].title.toLowerCase()

/** The entries of `connections.yaml` or `models.yaml`. */
function entriesOf(files: PackageFiles, part: PartName): { file: string; value: Fields; entries: Fields } | null {
  const name = IN_ONE_FILE[part]
  if (name === undefined) return null
  const file = filePath(part)
  const look = lookAt(files, file)
  if (files.has(file) && look?.value !== null && !isFields(look?.value)) throw new EditError('unreadable', `"${file}" has a mistake that has to be repaired first. It is not written over.`)
  const value: Fields = isFields(look?.value) ? structuredClone(look.value) : {}
  const entries: Fields = isFields(value[name]) ? value[name] : {}
  value[name] = entries
  return { file, value, entries }
}
export const has = (files: PackageFiles, part: PartName, id: string): boolean => {
  const all = entriesOf(files, part)
  return all ? Object.hasOwn(all.entries, id) : files.has(filePath(part, id))
}

function checkName(files: PackageFiles, part: PartName, id: string): void {
  const problem = idProblemOf(part, id)
  if (problem) throw new EditError('bad_id', problem)
  if (has(files, part, id)) throw new EditError('id_taken', `This package already has the ${titleOf(part)} "${id}". Choose another id.`)
}

/** A new thing. Of a file with an id inside, the id is written into it. */
export function addThing(files: PackageFiles, part: PartName, id: string, value: Json): NewValues {
  if (PACKAGE_PARTS[part].after === undefined && IN_ONE_FILE[part] === undefined) throw new EditError('not_there', 'A package has one head.')
  checkName(files, part, id)
  const all = entriesOf(files, part)
  if (all) {
    all.entries[id] = value
    return new Map([[all.file, all.value]])
  }
  if (isWhole(part)) return new Map([[filePath(part, id), typeof value === 'string' ? value : '']])
  return new Map([[filePath(part, id), { [nameField(part)]: id, ...(isFields(value) && value), [nameField(part)]: id }]])
}

/**
 * Every place that names a thing. A file that is half-written says less, and never stops the others. A note is no use: it stays when its workflow
 * goes, and only gets the new name (`among`).
 */
export function usesOfThing(files: PackageFiles, part: PartName, id: string, among: (kind: PartName) => boolean = (kind) => kind !== 'notes'): PlaceOfUse[] {
  const own = PACKAGE_PARTS[part].after === undefined ? null : filePath(part, id)
  return [...files.keys()].flatMap((file) => {
    const kind = partOfPath(file)?.part
    const value = kind && among(kind) && file !== own ? lookAt(files, file)?.value : undefined
    if (kind === undefined || value === undefined || value === null) return []
    try {
      return referencesOf(kind, value as Json).filter((one) => one.part === part && one.id === id).map(({ path, step }) => ({ file, path, uses: id, ...(step && { step }) }))
    } catch {
      return []
    }
  })
}

/** In a policy a thing has another kind of name, and a read is an action. A comment and any other text stay. */
const IN_POLICY: Partial<Record<PartName, string>> = { agents: 'Agent', workflows: 'Workflow', actions: 'Action', reads: 'Action' }
function renameInPolicy(text: string, part: PartName, id: string, to: string): string {
  return text.replace(/\/\/[^\n]*|\b(Agent|Workflow|Action)(\s*::\s*)"([^"\\\n]*)"|"(?:[^"\\]|\\.)*"/g, (whole, kind?: string, between = '', name = '') => (kind !== undefined && kind === IN_POLICY[part] && name === id ? `${kind}${between}"${to}"` : whole))
}

/** A thing and an object can have the same id, and `order_line.pieces` is the field of the thing as long as it has one. */
function isMeant(files: PackageFiles, part: PartName, id: string, field: string): boolean {
  const thing = lookAt(files, filePath('things', id))?.value
  if (!isFields(thing)) return true
  try {
    const objects = Object.fromEntries(Object.values(thing.in as unknown as MapThing['in']).flatMap(({ object }) => { const value = lookAt(files, filePath('objects', object))?.value; return isFields(value) ? [[object, value as unknown as BusinessObject]] : [] }))
    return (fieldOfThing({ objects }, thing as unknown as MapThing, field) !== undefined) === (part === 'things')
  } catch {
    return part === 'things'
  }
}

/** The facts of a document have its name: they go where it goes. */
const PAIR: Partial<Record<PartName, PartName>> = { documents: 'facts', facts: 'documents' }

/** Another id for a thing, in its own file and in every file that names it. */
export function renameThing(files: PackageFiles, part: PartName, id: string, to: string): NewValues {
  const next: NewValues = new Map()
  if (!has(files, part, id)) throw new EditError('not_there', `This package has no ${titleOf(part)} "${id}" any more.`)
  if (id === to) return next
  checkName(files, part, to)
  if (part === 'templates' && kindOfTemplate(id) !== kindOfTemplate(to)) throw new EditError('bad_id', `The file stays what it is, so its name still ends with ".${kindOfTemplate(id)}". To make another kind of file of it, open it and save it there under another name.`)
  const all = entriesOf(files, part)
  const own = filePath(part, id)
  /** A file that names it: also its own, when a workflow starts itself. Of a half-written one, as much as can be read. */
  const withNewName = (kind: PartName, value: unknown): Fields => {
    try {
      return withNewNames(kind, value as Json, (named, name, field) => (named === part && name === id && (field === undefined || isMeant(files, part, id, field)) ? to : undefined)) as Fields
    } catch {
      return value as Fields
    }
  }
  if (all) {
    // In the same place of the file
    const entries = Object.fromEntries(Object.entries(all.entries).map(([name, value]) => [name === id ? to : name, value]))
    if (part === 'models') for (const model of Object.values(entries)) if (isFields(model) && model.reserve === id) model.reserve = to
    all.value[IN_ONE_FILE[part]!] = entries
    next.set(all.file, all.value)
  } else {
    const value = lookAt(files, own)?.value
    const isText = isWhole(part)
    if (!isText && !isFields(value)) throw new EditError('unreadable', `"${own}" has a mistake that has to be repaired first. It is not written over.`)
    next.set(own, null)
    next.set(filePath(part, to), isText ? value : { ...withNewName(part, value), [nameField(part)]: to })
  }
  // a skill is its whole folder
  for (const path of part === 'skills' ? filesOfSkill(files, id) : []) {
    next.set(filePath('skillFiles', `${id}/${path}`), null)
    next.set(filePath('skillFiles', `${to}/${path}`), lookAt(files, filePath('skillFiles', `${id}/${path}`))!.value)
  }
  const pair = PAIR[part]
  if (pair !== undefined && has(files, pair, id)) {
    const value = lookAt(files, filePath(pair, id))?.value
    if (!isFields(value)) throw new EditError('unreadable', `"${filePath(pair, id)}" has a mistake that has to be repaired first. It is not written over.`)
    checkName(files, pair, to)
    next.set(filePath(pair, id), null)
    next.set(filePath(pair, to), { ...value, id: to })
  }
  for (const { file } of usesOfThing(files, part, id, () => true)) {
    if (next.has(file)) continue
    const { part: kind } = partOfPath(file)!
    const value = lookAt(files, file)!.value
    next.set(file, kind === 'policies' ? renameInPolicy(String(value), part, id, to) : withNewName(kind, value))
  }
  return next
}

/** Takes a thing away. When others name it, it says who, and does it only with `anyway`. */
export function removeThing(files: PackageFiles, part: PartName, id: string, anyway: boolean): NewValues {
  if (!has(files, part, id)) throw new EditError('not_there', `This package has no ${titleOf(part)} "${id}" any more.`)
  const places = usesOfThing(files, part, id)
  if (places.length > 0 && !anyway) {
    const count = new Set(places.map(({ file }) => file)).size
    throw new EditError('is_used', `The ${titleOf(part)} "${id}" is used in ${count === 1 ? 'one file' : `${count} files`}. Without it, these have a name that nothing has.`, places)
  }
  const all = entriesOf(files, part)
  // nobody could look up the facts of a document that is gone
  if (part === 'skills') return new Map([filePath(part, id), ...filesOfSkill(files, id).map((path) => filePath('skillFiles', `${id}/${path}`))].map((path) => [path, null]))
  if (!all) return new Map([[filePath(part, id), null], ...(part === 'documents' && has(files, 'facts', id) ? [[filePath('facts', id), null] as [string, null]] : [])])
  delete all.entries[id]
  return new Map([[all.file, all.value]])
}
