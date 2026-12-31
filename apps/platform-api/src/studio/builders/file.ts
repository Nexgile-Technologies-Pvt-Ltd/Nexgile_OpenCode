/**
 * The report of who builds as a table: a file for a spreadsheet, or for a program (SEE-4). One row for each of the finest lines and none for a sum. Changes, releases,
 * tries and costs add up; an agent on which two people worked stands in the lines of both.
 */
import {
  STUDIO_BUILDERS_COLUMNS, STUDIO_USUAL_BUILDERS_COLUMNS, type StudioBuildersBy, type StudioBuildersColumn, type StudioBuildersKey, type StudioBuildersReport, type StudioBuildersSums,
  type StudioBuiltThing,
} from '@nexgile/platform-client'
import { englishWords, type Words } from '../../specs/work-items/export-csv.ts'
import { decimal, type UseTable, type Value } from '../all-runtimes/use-file.ts'

type Cell = readonly [id: string, value: (sums: StudioBuildersSums) => Value]
const built = (what: StudioBuiltThing): readonly Cell[] => [[`${what}_made`, (sums) => sums[what].made], [`${what}_changed`, (sums) => sums[what].changed]]
const CELLS: Readonly<Record<StudioBuildersColumn, readonly Cell[]>> = {
  people: [['people', ({ people }) => people]],
  projects: [['projects', ({ projects }) => projects]],
  changes: [['changes', ({ changes }) => changes]],
  agents: built('agents'), workflows: built('workflows'), documents: built('documents'), map: built('map'),
  releases: [['releases', ({ releases }) => releases]],
  checked: [['checked', ({ checked }) => checked]],
  tries: [['tries', ({ tries }) => tries]],
  try_cost: [['try_cost_usd', ({ tryCostUsd }) => decimal(tryCostUsd)]],
  tests: [['tests', ({ tests }) => tests]],
  last: [['last_on', ({ lastOn }) => lastOn]],
}
/** What stood in the days beside. For a person only, because a program asks for those days itself. */
const BEFORE: Partial<Record<StudioBuildersColumn, (sums: StudioBuildersSums) => Value>> = {
  changes: ({ before }) => before?.changes ?? null, releases: ({ before }) => before?.releases ?? null, tries: ({ before }) => before?.tries ?? null,
}

type KeyOf<By extends StudioBuildersBy> = Extract<StudioBuildersKey, { by: By }>
type KeyCell<By extends StudioBuildersBy> = readonly [id: string, text: (key: KeyOf<By>, words: Words) => string]
const at = (by: 'day' | 'week' | 'month') => [[by, ({ at: day }: { at: string }) => day]] as never
const KEYS: { readonly [By in StudioBuildersBy]: ReadonlyArray<KeyCell<By>> } = {
  person: [['person', ({ person }, words) => (person ? (person.name ?? person.id) : words('studio.builders.nobody'))]],
  project: [['project', ({ title }) => title]],
  unit: [['unit', ({ unit }) => unit?.name ?? '']],
  day: at('day'), week: at('week'), month: at('month'),
}
const NAMES: Words = (name) => (name === 'studio.builders.nobody' ? '(nobody)' : name.slice(name.lastIndexOf('.') + 1))

/** Those that somebody has chosen, each once and in their order. Null: one of them is no column. */
export function buildersColumnsAsked(columns: string | undefined): readonly StudioBuildersColumn[] | null {
  if (!columns) return STUDIO_USUAL_BUILDERS_COLUMNS
  const asked = [...new Set(columns.split(','))]
  return asked.every((one): one is StudioBuildersColumn => (STUDIO_BUILDERS_COLUMNS as readonly string[]).includes(one)) ? asked : null
}

/** `columns` null: for a program, with all of them. */
export function buildersTable({ days, beside, by, then, lines }: StudioBuildersReport, columns: readonly StudioBuildersColumn[] | null, english: Words = englishWords): UseTable {
  const words = columns ? english : NAMES
  const headOf = (id: string): string => words(`studio.builders.file.${id}`)
  const values = (columns ?? STUDIO_BUILDERS_COLUMNS).flatMap((column) => {
    const before = columns && beside ? BEFORE[column] : undefined
    return [...CELLS[column].map(([id, value]) => [headOf(id), value] as const), ...(before ? [[`${headOf(column)}, ${beside!.from} – ${beside!.to}`, before] as const] : [])]
  })
  const cellsOf = (key: StudioBuildersKey): string[] => (KEYS[key.by] as ReadonlyArray<KeyCell<StudioBuildersBy>>).map(([, text]) => text(key as never, words))
  const row = (about: readonly StudioBuildersKey[], sums: StudioBuildersSums): Value[] => [days.from, days.to, ...about.flatMap(cellsOf), ...values.map(([, value]) => value(sums))]
  return {
    title: words('studio.builders.title'), sheet: words('studio.builders.file.sheet'),
    heads: [...['from', 'to', ...[by, ...(then ? [then] : [])].flatMap((one) => KEYS[one].map(([id]) => id))].map(headOf), ...values.map(([head]) => head)],
    rows: lines.flatMap((line) => (then ? line.lines.map((inner) => row([line.key, inner.key], inner.sums)) : [row([line.key], line.sums)])),
  }
}
