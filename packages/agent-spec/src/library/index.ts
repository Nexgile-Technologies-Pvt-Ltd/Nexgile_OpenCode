/**
 * A table that several projects use (FLW-4, docs/agents/decision-tables.md): the organisation keeps it in its library, and the package of a
 * project holds a copy, `ontology/rules/<name>.yaml`, whose `version` says which version of the library it is. So a release never changes
 * by itself, and nothing has to be kept up to date when somebody goes back to an old version of the project.
 */
import { same } from '../files/edit.ts'
import { givesOf, rowOf } from '../schema/fits.ts'
import type { Rule, Table, Variant } from '../schema/rules.ts'
import { type JsonGroup, partsOfRuleFile, type RuleParts } from '../tables/index.ts'

/** What each project decides for itself. A copy with another owner is still the table of the library. */
const OF_PROJECT = ['state', 'approved', 'owner', 'version'] as const
/** What comes from the library as long as the project says nothing else: from when it holds, and where it comes from. */
const PERHAPS_OF_PROJECT = ['source', 'valid'] as const
/** What the table decides, and the words with it. */
const SAYS = ['title', 'description', 'input', 'output', 'table'] as const

/** Of a variant too: who answers for it and whether somebody approved it is for each project to say. */
const saidByVariants = (table: Table | undefined): unknown => (table?.variants ? { ...table, variants: { ...table.variants, of: table.variants.of.map(({ state: _state, approved: _approved, owner: _owner, ...said }) => said) } } : table)

const pick = <Key extends keyof Rule>(rule: Rule, keys: readonly Key[]) => Object.fromEntries(keys.map((key) => [key, rule[key]]))

/** Whether both say the same, whoever is responsible for them and whether somebody has approved them. */
export const isSameTable = (one: Rule, other: Rule): boolean => same({ ...pick(one, SAYS), table: saidByVariants(one.table) }, { ...pick(other, SAYS), table: saidByVariants(other.table) })

/** The rule as the library keeps it: nobody has approved it for a project yet. */
export function forLibrary(rule: Rule, name: string, version: number): Rule {
  const { approved: _, ...said } = rule
  return { ...withVariants(said, ({ approved: _approved, ...variant }) => ({ ...variant, state: 'draft' })), id: name, version, state: 'draft' }
}
const withVariants = <Of extends Pick<Rule, 'table'>>(rule: Of, change: (variant: Variant) => Variant): Of =>
  rule.table?.variants ? { ...rule, table: { ...rule.table, variants: { ...rule.table.variants, of: rule.table.variants.of.map(change) } } } : rule

/**
 * The file that a project gets of this version. `here` is what it has now, and `old` the version of the library that this is a copy of. An
 * approval stays only when nothing is different for the one who gave it.
 */
export function forProject(newest: Rule, here: Rule | null, old: Rule | null): Rule {
  if (!here) return { ...newest, state: 'draft' }
  const kept = Object.fromEntries(PERHAPS_OF_PROJECT.flatMap((key) => (old && same(here[key], old[key]) ? [] : [[key, here[key]]])))
  const { approved: _, ...whole } = { ...newest, ...kept, owner: here.owner }
  const mine = new Map(here.table?.variants?.of.map((one) => [one.id, one]))
  // who answers for a variant is what the project says. An approval stays only with a variant that says the same, chosen by the same field
  const owned = withVariants(whole, ({ approved: _approved, owner, ...variant }) => {
    const own = mine.has(variant.id) ? mine.get(variant.id)!.owner : owner
    return { ...variant, ...(own !== undefined && { owner: own }), state: 'draft' }
  })
  const [now, before] = [owned, here].map((rule) => partsOfRuleFile(rule as unknown as JsonGroup)) as [RuleParts, RuleParts]
  const isSamePart = (id: string) => same(now.variants.find(({ variant }) => variant === id)?.content, before.variants.find(({ variant }) => variant === id)?.content)
  const said = withVariants(owned, (variant) => {
    const was = mine.get(variant.id)
    return was && isSamePart(variant.id) ? { ...variant, state: was.state, ...(was.approved && { approved: was.approved }) } : variant
  })
  const isAsBefore = same(pick(now.basis as unknown as Rule, SAYS), pick(before.basis as unknown as Rule, SAYS)) && PERHAPS_OF_PROJECT.every((key) => same(said[key], here[key]))
  return { ...said, state: isAsBefore ? here.state : 'draft', ...(isAsBefore && here.approved && { approved: here.approved }) }
}

/** What is different from one version to the other, counted. `changed`: rows and columns that both have, and that say something else. */
export interface TableDifference {
  rows: { added: number; changed: number; removed: number; /** Another row stands above another, and the table goes by it. */ moved: boolean }
  columns: { added: number; changed: number; removed: number }
  /** What happens when several rows fit, or what is more important. */
  fits: boolean
  otherwise: boolean
  /** Variants for a region, a customer or a plan. `chosen`: by another field, or another thing happens when none fits. */
  variants: { added: number; changed: number; removed: number; chosen: boolean }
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
  const variantsOf = ({ variants }: Table) => new Map(variants?.of.map(({ state: _state, approved: _approved, owner: _owner, ...said }) => [said.id, said]))
  const [oldVariants, newVariants] = [variantsOf(was), variantsOf(is)]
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
    variants: {
      added: [...newVariants.keys()].filter((id) => !oldVariants.has(id)).length,
      changed: [...newVariants].filter(([id, one]) => oldVariants.has(id) && !same(oldVariants.get(id), one)).length,
      removed: [...oldVariants.keys()].filter((id) => !newVariants.has(id)).length,
      chosen: was.variants !== undefined && is.variants !== undefined && (was.variants.by !== is.variants.by || (was.variants.when_none ?? 'basis') !== (is.variants.when_none ?? 'basis')),
    },
    words: before.title !== after.title || before.description !== after.description,
  }
}

export { copyForProject, databasesIn, forCompanyMap, isSameEntry, isSameForProjects, isSharedKind, namesBetween, isSameHere, SHARED_KINDS, SHARED_PARTS, sourcesIn, withSources, type SharedEntry, type SharedKind, type SourceNames } from './entries.ts'
export { keyOfShared, namesInCopies, pathOfShared, takeEntries, type Becomes, type EntriesToTake, type EntryToTake, type TakenEntries, type TakenEntry } from './take-entries.ts'
