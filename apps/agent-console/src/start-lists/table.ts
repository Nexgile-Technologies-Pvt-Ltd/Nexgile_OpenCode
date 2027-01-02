/** The table of somebody, on its way from their file to the lines that the Runtime gets (docs/agents/start-lists.md). */
import type { FormField } from '@nexgile/agent-spec/answers'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Answer, CallInput } from '../api/client.ts'
import { type Draft, inputOf, placesOf } from '../starts/input.ts'

export type Sheet = Answer<'start_lists.read'>['sheets'][number]
export type Line = Sheet['lines'][number]
export type Checked = Answer<'start_lists.check'>
export type TableBody = NonNullable<CallInput<'start_lists.check'>['body']>
/** Where the value of a field comes from. `always`: the person writes it once, and it stands beside (`Draft`). */
export type From = { column: string } | 'always'
export type Taken = Readonly<Record<string, From>>
/** What somebody has put right, by the line and the number of the column. */
export type Repairs = ReadonlyMap<string, string>

export const textOf = (cell: Line['cells'][number] | undefined): string => (cell === undefined ? '' : typeof cell === 'string' ? cell : cell.shown)
export const placeOf = (line: number, column: number): string => `${line}:${column}`
export const hiddenIn = ({ lines }: Sheet): number => lines.filter(({ isHidden }) => isHidden).length

/** The lines that go: without those that nobody sees in the spreadsheet, unless somebody wants them, and with what was put right. */
export function linesOf({ lines, columns }: Sheet, { withHidden, repairs }: { withHidden: boolean; repairs: Repairs }): Line[] {
  const some = withHidden ? lines : lines.filter(({ isHidden }) => !isHidden)
  if (repairs.size === 0) return some
  return some.map((one) => {
    if (!columns.some((_, at) => repairs.has(placeOf(one.line, at)))) return one
    return { ...one, cells: columns.map((_, at) => repairs.get(placeOf(one.line, at)) ?? one.cells[at] ?? '') }
  })
}

/** The form with these fields alone, such as `customer.country`, for what is the same for every line. */
export function onlyThese(schema: ObjectData, ids: readonly string[]): ObjectData {
  const properties = Object.fromEntries(Object.entries(schema.properties).flatMap(([name, one]): Array<[string, ObjectData['properties'][string]]> => {
    if (ids.includes(name)) return [[name, one]]
    const below = ids.filter((id) => id.startsWith(`${name}.`)).map((id) => id.slice(name.length + 1))
    return below.length > 0 && one.type === 'object' ? [[name, { ...one, ...onlyThese(one, below) }]] : []
  }))
  return { ...schema, properties, required: (schema.required ?? []).filter((name) => Object.hasOwn(properties, name)) }
}

const valueAt = (input: unknown, id: string): unknown => id.split('.').reduce<unknown>((of, name) => (typeof of === 'object' && of !== null && Object.hasOwn(of, name) ? (of as Record<string, unknown>)[name] : undefined), input)

/** What the person has said about each field, as the Runtime takes it. `missing`: fields that are the same for every line, and nobody has written what. `unclear`: numbers that can be read in two ways. */
export function fieldsToSend(schema: ObjectData, taken: Taken, draft: Draft): { fields: NonNullable<TableBody['fields']>; missing: string[]; unclear: string[] } {
  const ids = Object.keys(taken).filter((id) => taken[id] === 'always')
  const { input, unclear } = inputOf(onlyThese(schema, ids), draft)
  const fields: NonNullable<TableBody['fields']> = {}
  const missing: string[] = []
  for (const [id, from] of Object.entries(taken)) {
    if (from !== 'always') fields[id] = { column: from.column }
    else if (unclear.includes(id)) continue
    else {
      const always = valueAt(input, id)
      if (always === undefined || always === null || (Array.isArray(always) && always.length === 0)) missing.push(id)
      else fields[id] = { always: always as never }
    }
  }
  return { fields, missing, unclear }
}

/** Which field of the form is which, by the id that the Runtime gives it: `customer.country`. */
export const formFields = (schema: ObjectData): ReadonlyMap<string, FormField> => placesOf(schema, {})
/** Its name with those of the groups around it: `Customer, Country`. */
export function titleOf(fields: ReadonlyMap<string, FormField>, id: string): string {
  const names = id.split('.')
  return names.map((name, at) => fields.get(names.slice(0, at + 1).join('.'))?.title ?? name).join(', ')
}

/** So many runs would begin: a case that is there twice has one, and one that has its run already gets no other. */
export function beginsOf({ fits, there, twice }: Pick<Checked, 'fits' | 'there' | 'twice'>): number {
  const without = new Set([...there, ...twice.flatMap((group) => group.slice(1))])
  return Math.max(fits - without.size, 0)
}

/** The columns out of which nothing goes into the runs, such as a remark. */
export const unusedColumns = (columns: readonly string[], taken: Taken): string[] => columns.filter((column) => !Object.values(taken).some((from) => from !== 'always' && from.column === column))

/** The name that a list has before somebody gives it another one: that of its file, without the ending. */
export const nameOfFile = (name: string): string => name.replace(/\.[a-z0-9]{2,5}$/i, '').trim()
/** With so many lines or more, the page proposes to begin with a few. */
export const MANY = 10
export const FIRST = 5
