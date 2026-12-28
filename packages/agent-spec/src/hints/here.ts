/** A package while one of its files is written: which things there are, and what each of them says. Files are read when somebody asks. */
import { lookAt, type PackageFiles } from '../files/index.ts'
import type { KnownSystems } from '../apps/index.ts'
import { filePath, partOfPath, type PartName, type ProblemPath } from '../schema/index.ts'
import type { Known } from '../places/index.ts'
import { isFields } from './json-schema.ts'
import { dataOf, objectOf, workflowOf } from './half-written.ts'

export type Fields = Readonly<Record<string, unknown>>

/** What a file says stays the same while its bytes are the same. */
const read = new WeakMap<Uint8Array, { value: unknown }>()
function valueIn(files: PackageFiles, path: string): unknown {
  const bytes = files.get(path)
  if (!bytes) return undefined
  const known = read.get(bytes) ?? { value: lookAt(files, path)?.value }
  read.set(bytes, known)
  return known.value
}

export const at = (value: unknown, path: ProblemPath): unknown => path.reduce<unknown>((now, name) => (Array.isArray(now) ? now[Number(name)] : isFields(now) && Object.hasOwn(now, name) ? now[name as string] : undefined), value)
export const fieldsAt = (value: unknown, path: ProblemPath): Fields => {
  const found = at(value, path)
  return isFields(found) ? found : {}
}
export const listAt = (value: unknown, path: ProblemPath): readonly unknown[] => {
  const found = at(value, path)
  return Array.isArray(found) ? found : []
}
export const textAt = (value: unknown, path: ProblemPath): string => {
  const found = at(value, path)
  return typeof found === 'string' ? found : ''
}

/** The same file with an empty text at a place. */
export function withText(file: unknown, path: ProblemPath): unknown {
  const [name, ...rest] = path
  if (name === undefined) return ''
  if (Array.isArray(file)) return file.map((item, index) => (index === name ? withText(item, rest) : item))
  return { ...(isFields(file) && file), [name]: withText(isFields(file) ? file[name as string] : undefined, rest) }
}

export class Here {
  readonly known: Known
  private readonly byPart = new Map<PartName, string[]>()

  private readonly files: PackageFiles
  readonly part: PartName
  readonly id: string | undefined
  readonly file: unknown
  readonly systems: KnownSystems | undefined

  /** `file` is what the open file says now, without what is being typed. */
  constructor(files: PackageFiles, part: PartName, id: string | undefined, file: unknown, systems?: KnownSystems) {
    this.files = files
    this.part = part
    this.id = id
    this.file = file
    this.systems = systems
    for (const path of files.keys()) {
      const found = partOfPath(path)
      if (found?.id === undefined) continue
      const ids = this.byPart.get(found.part)
      if (ids) ids.push(found.id)
      else this.byPart.set(found.part, [found.id])
    }
    // Each one is read only when a step names it
    const all = (part: PartName, shape: (value: Fields) => unknown) => {
      const things = {}
      for (const id of this.ids(part)) Object.defineProperty(things, id, { enumerable: true, get: () => shape(this.value(part, id)) })
      return things
    }
    const sides = (value: Fields) => ({ ...value, input: objectOf(value.input), output: dataOf(value.output) ?? objectOf(null) })
    this.known = { agents: all('agents', sides), reads: all('reads', sides), rules: all('rules', sides), actions: all('actions', sides), workflows: all('workflows', workflowOf), tests: all('tests', (value) => ({ ...value, expect: isFields(value.expect) ? value.expect : {} })) } as Known
    // What has happened in a ready connection starts a workflow, and only the catalogue knows its fields
    if (systems) {
      this.known.apps = systems.apps
      this.known.connections = { connections: Object.fromEntries(Object.entries(fieldsAt(this.value('connections'), ['connections'])).filter(([, one]) => isFields(one))) } as Known['connections']
    }
  }

  /** An entry of `connections.yaml`, as far as it is written. */
  connection(name: string): Fields | undefined {
    const all = fieldsAt(this.value('connections'), ['connections'])
    return Object.hasOwn(all, name) && isFields(all[name]) ? all[name] : undefined
  }

  ids(part: PartName): readonly string[] {
    return this.byPart.get(part) ?? []
  }

  value(part: PartName, id?: string): Fields {
    const value = part === this.part && id === this.id ? this.file : valueIn(this.files, filePath(part, id))
    return isFields(value) ? value : {}
  }
}
