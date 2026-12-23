/**
 * The routines of a database against the ones in the project's repositories (DBR-1.2): which are in both and differ, and
 * which are only in the database. What counts as a difference is said in `routines.ts`.
 *
 * A repository often holds a routine more than once: every script of a migration tool that changed it. It is the same when
 * any of them is the text the database has; when none is, the last one by its path is named (`V2__…` before `V10__…`).
 */
import type { DbObject } from './read.ts'
import { routinesIn, type Routine, type RoutineKind } from './routines.ts'

/** A routine of a repository, without its text: what is kept between two comparisons. */
export interface RepositoryRoutine {
  kind: RoutineKind
  schema: string | null
  name: string
  on?: string
  line: number
  endLine: number
  args: string
  /** Its sign, and the ones it has when it belongs to a schema that its text names. */
  sign: string
  signs?: Record<string, string>
}

/** Where a routine of a repository stands. */
export interface RoutinePlace {
  /** The place of its repository in the list the comparison was asked for. */
  repository: number
  path: string
}

/** A routine of an export, without its text: what a comparison needs of the database's side. */
export interface DatabaseRoutine {
  kind: RoutineKind
  schema: string | null
  name: string
  /** Its file in the import. */
  path: string
  /** The table of a trigger, or the arguments of a routine that shares its name with others. */
  detail?: string
  /** Its arguments as they are compared; only where several share its name. */
  args?: string
  /** null: encrypted or encoded in the database, so nobody can say. */
  sign: string | null
}

export type ComparedRoutine = Omit<DatabaseRoutine, 'args' | 'sign'>

/** Where the other half stands: the last of them, by its path. */
export interface DifferentRoutine extends ComparedRoutine {
  other: RoutinePlace & { line: number; endLine: number }
}

export interface RoutineComparison {
  /** In both, with another text. */
  different: DifferentRoutine[]
  /** In the database, and in none of the repositories. */
  onlyInDatabase: ComparedRoutine[]
  unreadable: ComparedRoutine[]
  /** How many are in both with the same text. */
  same: number
}

const KIND_OF: Readonly<Record<string, RoutineKind>> = {
  'procedure': 'procedure', 'function': 'function', 'trigger': 'trigger', 'database trigger': 'trigger', 'package': 'package', 'package body': 'package body',
}

/** The routines of a file of a repository. `schemas` are the ones of the export, in small letters. */
export function repositoryRoutines(text: string, schemas: readonly string[]): RepositoryRoutine[] {
  const small = text.toLowerCase()
  const inText = schemas.filter(schema => small.includes(schema))
  return routinesIn(text).map((r): RepositoryRoutine => {
    const sign = r.sign(null)
    const signs = r.schema === null ? inText.map(schema => [schema, r.sign(schema)] as const).filter(([, other]) => other !== sign) : []
    return {
      kind: r.kind, schema: r.schema, name: r.name, ...(r.on === undefined ? {} : { on: r.on }), line: r.line, endLine: r.endLine, args: r.args, sign,
      ...(signs.length > 0 ? { signs: Object.fromEntries(signs) } : {}),
    }
  })
}

/** The schemas of an export, in small letters. */
export const exportSchemas = (objects: readonly DbObject[]): string[] => [...new Set(objects.flatMap(o => (o.schema === null ? [] : [o.schema.toLowerCase()])))].sort()

const keyOf = (kind: RoutineKind, name: string): string => `${kind}\0${name}`

/** `V2__a.sql` before `V10__a.sql`. */
const byPath = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

interface Found extends RoutinePlace {
  routine: RepositoryRoutine
}

/** The routines of an export; `paths` are the files of its objects (`objectPaths`). */
export function databaseRoutines(objects: readonly DbObject[], paths: readonly string[]): DatabaseRoutine[] {
  const nameKey = (o: DbObject, kind: RoutineKind) => `${o.schema?.toLowerCase() ?? ''}\0${keyOf(kind, o.name.toLowerCase())}`
  // how many share a name: only then their arguments are shown and looked at
  const named = new Map<string, number>()
  const kinds = objects.map(o => KIND_OF[o.kind])
  objects.forEach((o, i) => {
    const kind = kinds[i]
    if (kind) named.set(nameKey(o, kind), (named.get(nameKey(o, kind)) ?? 0) + 1)
  })
  return objects.flatMap((o, i): DatabaseRoutine[] => {
    const kind = kinds[i]
    if (!kind) return []
    const several = kind !== 'trigger' && named.get(nameKey(o, kind))! > 1
    const detail = kind === 'trigger' ? o.on : several ? o.arguments : undefined
    const own = o.unreadable !== undefined ? undefined : routinesIn(o.text).find(r => r.kind === kind)
    return [{
      kind, schema: o.schema, name: o.name, path: paths[i]!, ...(detail ? { detail } : {}),
      ...(several && own ? { args: own.args } : {}), sign: own?.sign(o.schema) ?? null,
    }]
  })
}

/** Compares the routines of an export with those of the repositories' files. */
export function compareRoutines(database: readonly DatabaseRoutine[], files: Iterable<RoutinePlace & { routines: readonly RepositoryRoutine[] }>): RoutineComparison {
  const byKey = new Map<string, Found[]>()
  for (const { repository, path, routines } of files) {
    for (const routine of routines) {
      const key = keyOf(routine.kind, routine.name)
      const list = byKey.get(key)
      if (list) list.push({ repository, path, routine })
      else byKey.set(key, [{ repository, path, routine }])
    }
  }
  for (const list of byKey.values()) list.sort((a, b) => a.repository - b.repository || byPath.compare(a.path, b.path) || a.routine.line - b.routine.line)

  const out: RoutineComparison = { different: [], onlyInDatabase: [], unreadable: [], same: 0 }
  for (const { args, sign, ...routine } of database) {
    if (sign === null) {
      out.unreadable.push(routine)
      continue
    }
    const schema = routine.schema?.toLowerCase() ?? null
    const table = routine.kind === 'trigger' ? routine.detail?.toLowerCase() : undefined
    const fits = (byKey.get(keyOf(routine.kind, routine.name.toLowerCase())) ?? []).filter(({ routine: r }) =>
      (r.schema === null || schema === null || r.schema === schema) && (r.on === undefined || table === undefined || r.on === table))
    if (fits.some(({ routine: r }) => r.sign === sign || (schema !== null && r.signs?.[schema] === sign))) {
      out.same++
      continue
    }
    // of several with one name, only the one with these arguments is its other half
    const last = (args === undefined ? fits : fits.filter(({ routine: r }) => r.args === args)).at(-1)
    if (last) out.different.push({ ...routine, other: { repository: last.repository, path: last.path, line: last.routine.line, endLine: last.routine.endLine } })
    else out.onlyInDatabase.push(routine)
  }
  return out
}
