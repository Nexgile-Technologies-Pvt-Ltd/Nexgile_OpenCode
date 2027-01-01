/**
 * What keeps an entry from being complete: by the format of its file, and for a number, the rows that a role sees and the query of an example by the columns that they name, because a
 * database would find that only when somebody asks. The map of a project of Studio asks it (view.ts), and the map of the company (company-map/view.ts); `Look` says what each of them has.
 */
import type { EntryKind } from '@nexgile/agent-ontology'
import { exampleProblems } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import { namedIn } from '@nexgile/agent-spec/asked'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { checkRowsOfRoles } from '@nexgile/agent-spec/places'
import { isObjectNumber, PACKAGE_PARTS, readPart, type BusinessObject, type PackageExample, type PackageNumber } from '@nexgile/agent-spec/schema'
import { wholeRuleOf } from '@nexgile/agent-spec/tables'
import { STUDIO_MAP_LIMITS as L, type StudioMapProblem } from '@nexgile/platform-client'
import { partOfKind } from './catch-up.ts'

/** The other entries of the map that an entry is held against. Those that are out are never there. */
export interface Look {
  entries(keys: ReadonlyArray<{ kind: EntryKind; id: string }>): Promise<MapEntry[]>
  /** The links that have one of these objects on each side. */
  linksAmong(objects: readonly string[]): Promise<MapEntry[]>
}

export const asProblems = (problems: readonly { path: readonly (string | number)[]; message: string }[]): StudioMapProblem[] => problems.slice(0, L.problems).map(({ path, message }) => ({ path: path.map(String), message }))

/** The same for every kind but a variant, which stands in the file of its rule. */
export async function problemsIn(look: Look, { kind, content }: { kind: EntryKind; content: EntryContent }): Promise<StudioMapProblem[]> {
  // of a table with variants, what each of them says is looked at with it, and not with the basis
  const whole = kind === 'rule' ? wholeRuleOf(content, () => null) : content
  const read = readPart(PACKAGE_PARTS[partOfKind(kind)].schema, { ...whole, state: 'draft' })
  if (!read.ok) return asProblems(read.problems)
  if (kind === 'object') return asProblems(checkRowsOfRoles(read.value as BusinessObject).filter(({ severity }) => severity === 'error'))
  if (kind === 'example') return asProblems(exampleProblems(read.value as PackageExample, await namedByQuery(look, (read.value as PackageExample).query), new Date().toISOString().slice(0, 10)))
  if (kind !== 'number') return []
  const number = read.value as PackageNumber
  const wrong = (message: string) => [{ path: ['object'], message }]
  if (!isObjectNumber(number)) return (await look.entries([{ kind: 'thing', id: number.thing! }])).length > 0 ? [] : asProblems([{ path: ['thing'], message: `The map has no thing "${number.thing}".` }])
  const [entry] = await look.entries([{ kind: 'object', id: number.object }])
  if (!entry) return wrong(`The map has no business object "${number.object}".`)
  const object = readPart(PACKAGE_PARTS.objects.schema, { ...entry.content, state: 'draft' })
  if (!object.ok) return wrong(`Something is missing in the business object "${number.object}", so nobody can work out a number over its rows.`)
  const table = object.value as BusinessObject
  if (!table.questions) return wrong(`Agents are not asked about the business object "${number.object}" yet. Say there in which database it lies, and which rows each role sees.`)
  return asProblems(checkNumber(number, table).problems.filter(({ severity }) => severity === 'error'))
}

/** The tables and numbers that a query names, and the links between these tables. */
export async function namedByQuery(look: Look, query: string): Promise<MapEntry[]> {
  const ids = [...namedIn(query)].map((name) => name.replaceAll('_', '-'))
  const named = await look.entries(ids.flatMap((id) => [{ kind: 'object', id }, { kind: 'number', id }] as const))
  // a number is worked out over the rows of a table that the query does not have to name
  const others = named.flatMap(({ kind, content }) => (kind === 'number' && typeof content.object === 'string' && !ids.includes(content.object) ? [content.object] : []))
  const tables = others.length === 0 ? [] : await look.entries(others.map((id) => ({ kind: 'object', id })))
  const all = [...named, ...tables]
  return [...all, ...(await look.linksAmong(all.flatMap(({ kind, content }) => (kind === 'object' ? [content.id] : []))))]
}
