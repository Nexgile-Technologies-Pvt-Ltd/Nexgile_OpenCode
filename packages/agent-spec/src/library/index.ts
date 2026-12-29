/**
 * A table that several projects use (FLW-4, docs/agents/decision-tables.md): the organisation keeps it in its library, and the package of a
 * project holds a copy, `ontology/rules/<name>.yaml`, whose `version` says which version of the library it is. So a release never changes
 * by itself, and nothing has to be kept up to date when somebody goes back to an old version of the project.
 */
import { same } from '../files/edit.ts'
import { givesOf, rowOf } from '../schema/fits.ts'
import type { Rule, Table } from '../schema/rules.ts'

/** What each project decides for itself. A copy with another owner is still the table of the library. */
const OF_PROJECT = ['state', 'approved', 'owner', 'version'] as const
/** What comes from the library as long as the project says nothing else: from when it holds, and where it comes from. */
const PERHAPS_OF_PROJECT = ['source', 'valid'] as const
/** What the table decides, and the words with it. */
const SAYS = ['title', 'description', 'input', 'output', 'table'] as const

const pick = <Key extends keyof Rule>(rule: Rule, keys: readonly Key[]) => Object.fromEntries(keys.map((key) => [key, rule[key]]))

/** Whether both say the same, whoever is responsible for them and whether somebody has approved them. */
export const isSameTable = (one: Rule, other: Rule): boolean => same(pick(one, SAYS), pick(other, SAYS))

/** The rule as the library keeps it: nobody has approved it for a project yet. */
export function forLibrary(rule: Rule, name: string, version: number): Rule {
  const { approved: _, ...said } = rule
  return { ...said, id: name, version, state: 'draft' }
}

/**
 * The file that a project gets of this version. `here` is what it has now, and `old` the version of the library that this is a copy of. An
 * approval stays only when nothing is different for the one who gave it.
 */
export function forProject(newest: Rule, here: Rule | null, old: Rule | null): Rule {
  if (!here) return { ...newest, state: 'draft' }
  const kept = Object.fromEntries(PERHAPS_OF_PROJECT.flatMap((key) => (old && same(here[key], old[key]) ? [] : [[key, here[key]]])))
  const { approved: _, ...said } = { ...newest, ...kept, owner: here.owner }
  const isAsBefore = isSameTable(newest, here) && PERHAPS_OF_PROJECT.every((key) => same(said[key], here[key]))
  return { ...said, state: isAsBefore ? here.state : 'draft', ...(isAsBefore && here.approved && { approved: here.approved }) }
}

/** What is different from one version to the other, counted. `changed`: rows and columns that both have, and that say something else. */
export interface TableDifference {
  rows: { added: number; changed: number; removed: number; /** Another row stands above another, and the table goes by it. */ moved: boolean }
  columns: { added: number; changed: number; removed: number }
  /** What happens when several rows fit, or what is more important. */
  fits: boolean
  otherwise: boolean
  /** The title or the description. */
  words: boolean
}

const goesByPlace = ({ fits }: Table): boolean => fits === 'first' || fits === 'list_by_row'

/** The list that a table gives, or the number of its rows, without what stands in the entries: that is in the columns. A list of plain values has only one name. */
function wholeOf({ output, table }: Rule): object | null {
  const gives = givesOf({ output, table: table! })
  if ('problem' in gives || !(gives.as === 'count' || (gives.as === 'list' && !gives.isPlain))) return null
  const { title, description } = output.properties[gives.name]!
  return { name: gives.name, title, description }
}

/** Both have a table. A row that differs only in a column which came or went is not a changed one: the column says it. */
export function differenceOf(before: Rule, after: Rule): TableDifference {
  const [was, is] = [before.table!, after.table!]
  const columns = { added: 0, changed: 0, removed: 0 }
  const both = { when: new Set<string>(), then: new Set<string>() }
  const given = ({ output, table }: Rule) => rowOf({ output, table: table! }).properties
  for (const [part, old, now] of [['when', before.input.properties, after.input.properties], ['then', given(before), given(after)]] as const) {
    for (const name of Object.keys(old)) {
      if (!Object.hasOwn(now, name)) columns.removed++
      else {
        both[part].add(name)
        if (!same(old[name], now[name])) columns.changed++
      }
    }
    columns.added += Object.keys(now).filter((name) => !Object.hasOwn(old, name)).length
  }
  const [oldWhole, whole] = [before, after].map(wholeOf)
  if (oldWhole && whole && !same(oldWhole, whole)) columns.changed++
  const seen = (row: Table['rows'][number]) => {
    const kept = (values: object, names: ReadonlySet<string>) => Object.fromEntries(Object.entries(values).filter(([name]) => names.has(name)))
    return { when: kept(row.when, both.when), then: kept(row.then, both.then), note: row.note }
  }
  const [old, now] = [new Map(was.rows.map((row) => [row.id, row])), new Map(is.rows.map((row) => [row.id, row]))]
  const stay = is.rows.filter(({ id }) => old.has(id))
  const oldOrder = was.rows.filter(({ id }) => now.has(id)).map(({ id }) => id)
  return {
    rows: {
      added: is.rows.length - stay.length,
      changed: stay.filter((row) => !same(seen(old.get(row.id)!), seen(row))).length,
      removed: was.rows.length - stay.length,
      moved: goesByPlace(is) && stay.some(({ id }, place) => oldOrder[place] !== id),
    },
    columns,
    fits: (was.fits ?? 'one') !== (is.fits ?? 'one') || !same(was.order, is.order),
    otherwise: !same(was.otherwise, is.otherwise),
    words: before.title !== after.title || before.description !== after.description,
  }
}
