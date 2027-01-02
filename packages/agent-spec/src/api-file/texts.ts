import { startOf } from '../cut/index.ts'
import { type ApiFileVersion, inVersion } from './index.ts'
import { keyNames, securityForPrograms } from './keys.ts'
import { type ApiFile, type Group, isGroup, type Json } from './shapes.ts'

/** One operation, written down. */
interface Piece {
  group: string
  path: string
  /** `"get":{…`, with its security to follow. */
  text: { everybody: string; programs: string }
  /** Who has to sign in, and how. `programs` is null where a program cannot call it. */
  security: { everybody: string; programs: string | null }
}
interface Pieces {
  /** The beginning of the file with its tags to follow: everything that stands in it for every group. */
  head: string
  pieces: Piece[]
  /** The names of the schemas that the operations of a group need. */
  needs: Map<string, ReadonlySet<string>>
  schemas: Map<string, string>
  /** The ways to sign in, and what stands around the schemas. They have another place in each version. */
  around: { everybody: string; programs: string; end: string }
}

export interface AskedFile {
  version: ApiFileVersion
  /** Where an answer has one of some texts, a later version may have another one. */
  hasOpenWords?: boolean
  /** Only what a program with a key can call, and nothing about the session of a person in a browser. */
  isForPrograms?: boolean
  /** Empty: all of them. `studio` is also each group whose name begins with `studio.`. */
  groups: readonly string[]
}

/** Whether somebody who wants `name` means this group. */
const means = (name: string, group: string): boolean => group === name || group.startsWith(`${name}.`)

/** The names of groups as somebody writes them into an address: `runs, files`. */
export const groupsOf = (text: string): string[] => [...new Set(text.split(',').map((name) => name.trim()).filter((name) => name !== ''))]

/** The names of the schemas that this part refers to, also those that they refer to themselves. */
function namesIn(part: Json, schemas: Group, found: Set<string>): Set<string> {
  if (Array.isArray(part)) for (const one of part) namesIn(one, schemas, found)
  else if (isGroup(part)) {
    for (const [key, value] of Object.entries(part)) {
      if (key !== '$ref' || typeof value !== 'string') {
        namesIn(value, schemas, found)
        continue
      }
      const name = value.slice(value.lastIndexOf('/') + 1)
      if (found.has(name)) continue
      found.add(name)
      namesIn(schemas[name] ?? null, schemas, found)
    }
  }
  return found
}

/**
 * What takes JSON or a form takes the same in both, and a program sends JSON. With two kinds of body openapi-python-client writes a function that Python cannot
 * read, when nothing else in it can be left out. A form with files stays: JSON has no place for them.
 */
function withOneBody(operation: Group): Group {
  const { requestBody: body } = operation
  if (!isGroup(body) || !isGroup(body.content) || !('application/json' in body.content)) return operation
  const { 'application/x-www-form-urlencoded': form, ...content } = body.content
  return form === undefined ? operation : { ...operation, requestBody: { ...body, content } }
}

function inPieces(file: ApiFile, version: ApiFileVersion): Pieces {
  const { paths, components, definitions, tags: _tags, ...head } = inVersion(file, version)
  const schemas = (isGroup(components) ? components.schemas : definitions) as Group
  const names = isGroup(components) ? keyNames({ components } as Pick<ApiFile, 'components'>) : []
  const needs = new Map<string, Set<string>>()
  const pieces = Object.entries(paths as ApiFile['paths']).flatMap(([path, methods]) => Object.entries(methods).map(([method, { security, ...operation }]): Piece => {
    const [group] = operation.tags as [string]
    namesIn(operation, schemas, needs.get(group) ?? needs.set(group, new Set()).get(group)!)
    const everybody = JSON.stringify(security)
    // 2.0 has only what a program can call
    const programs = isGroup(components) ? securityForPrograms({ security: security! }, names) : undefined
    const textOf = (one: Group): string => `${JSON.stringify(method)}:${JSON.stringify(one).slice(0, -1)}`
    const text = textOf(operation)
    const ofOneBody = withOneBody(operation)
    return { group, path, text: { everybody: text, programs: ofOneBody === operation ? text : textOf(ofOneBody) }, security: { everybody, programs: programs === undefined ? everybody : programs && JSON.stringify(programs) } }
  }))
  const schemes = (only?: readonly string[]): string => {
    if (!isGroup(components)) return '"definitions":{'
    const some = Object.entries(components.securitySchemes as Group).filter(([name]) => only?.includes(name) ?? true)
    return `"components":{"securitySchemes":${JSON.stringify(Object.fromEntries(some))},"schemas":{`
  }
  return {
    head: JSON.stringify(head).slice(0, -1),
    pieces,
    needs,
    schemas: new Map(Object.entries(schemas).map(([name, schema]) => [name, `${JSON.stringify(name)}:${JSON.stringify(schema)}`])),
    around: { everybody: schemes(), programs: schemes(names), end: isGroup(components) ? '}}' : '}' },
  }
}

/**
 * The texts of a description for everybody who asks a server for it. Nobody has to sign in for it, so an answer may not cost much: a version is made once, when
 * the first one wants it, and then lies there in pieces. A file with some groups is only put together.
 */
export class ApiTexts {
  readonly #made = new Map<string, Pieces>()
  readonly #make: (hasOpenWords: boolean) => ApiFile
  /** `make`: the file after `forOthers`. */
  constructor(make: (hasOpenWords: boolean) => ApiFile) {
    this.#make = make
  }

  #of({ version, hasOpenWords = false }: AskedFile): Pieces {
    const name = `${version} ${hasOpenWords}`
    const made = this.#made.get(name) ?? inPieces(this.#make(hasOpenWords), version)
    this.#made.set(name, made)
    return made
  }

  /** The groups that such a file can have, in the order of the alphabet. */
  groups(asked: AskedFile): string[] {
    const { pieces } = this.#of(asked)
    return [...new Set(pieces.filter(({ security }) => !asked.isForPrograms || security.programs !== null).map(({ group }) => group))].sort()
  }

  /** What is wrong with the groups that somebody asks for, for whoever asks. Null: all of them are there. */
  problem(asked: AskedFile): string | null {
    const known = this.groups(asked)
    const unknown = asked.groups.filter((name) => !known.some((group) => means(name, group)))
    if (unknown.length === 0) return null
    const names = unknown.slice(0, 10).map((name) => `"${startOf(name, 80)}"`).join(', ')
    const all = this.groups({ version: '3.1', groups: [] })
    return unknown.every((name) => all.some((group) => means(name, group))) ? `${names}: for these routes a person signs in in a browser, so they are not in this file.` : `There is no group ${names}. These are there: ${known.join(', ')}.`
  }

  text(asked: AskedFile): string {
    const { head, pieces, needs, schemas, around } = this.#of(asked)
    const who = asked.isForPrograms ? 'programs' : 'everybody'
    const wanted = new Set(this.groups(asked).filter((group) => asked.groups.length === 0 || asked.groups.some((name) => means(name, group))))
    const paths = new Map<string, string[]>()
    for (const { group, path, text, security } of pieces) {
      if (!wanted.has(group) || security[who] === null) continue
      const method = `${text[who]},"security":${security[who]}}`
      const methods = paths.get(path)
      if (methods) methods.push(method)
      else paths.set(path, [method])
    }
    const names = new Set([...wanted].flatMap((name) => [...(needs.get(name) ?? [])]))
    return [
      head,
      `"tags":${JSON.stringify([...wanted].sort().map((name) => ({ name })))}`,
      `"paths":{${[...paths].map(([path, methods]) => `${JSON.stringify(path)}:{${methods.join()}}`).join()}}`,
      `${around[who]}${[...schemas].filter(([name]) => names.has(name)).map(([, text]) => text).join()}${around.end}}`,
    ].join()
  }
}
