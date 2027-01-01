/** What somebody enters about a person, field by field, before it is saved (ACR-5). */
import { DATA_LIMITS, DataField, dataFieldKey, type DataPersonFields } from '@nexgile/platform-client'
import { valuesIn } from './rows-draft'

export interface FieldLine {
  /** For the page alone. */
  key: number
  name: string
  /** One value in each line. */
  values: string
}
export type FieldWrong = 'name' | 'twice' | 'values' | 'long'

export const linesOf = (fields: Readonly<Record<string, readonly string[]>>): FieldLine[] => Object.entries(fields).sort(([one], [other]) => one.localeCompare(other)).map(([name, values], key) => ({ key, name, values: values.join('\n') }))
/** A line in which nothing was entered is none. */
const isEmpty = ({ name, values }: FieldLine): boolean => name.trim() === '' && values.trim() === ''

/** What is wrong, by the key of its line. */
export function wrongOf(lines: readonly FieldLine[]): ReadonlyMap<number, FieldWrong> {
  const seen = new Set<string>()
  const wrong = new Map<number, FieldWrong>()
  for (const line of lines.filter((one) => !isEmpty(one))) {
    const name = DataField.safeParse(line.name)
    const values = valuesIn(line.values)
    if (!name.success) { wrong.set(line.key, 'name'); continue }
    const key = dataFieldKey(name.data)
    if (seen.has(key)) wrong.set(line.key, 'twice')
    else if (values.length === 0 || values.length > DATA_LIMITS.fieldValues) wrong.set(line.key, 'values')
    else if (values.some((value) => value.length > DATA_LIMITS.fieldValueChars)) wrong.set(line.key, 'long')
    seen.add(key)
  }
  return wrong
}

export const fieldsIn = (lines: readonly FieldLine[]): DataPersonFields => Object.fromEntries(lines.filter((one) => !isEmpty(one)).map(({ name, values }) => [name.trim(), valuesIn(values)]))
const inOneOrder = (fields: Readonly<Record<string, readonly string[]>>): string => JSON.stringify(Object.entries(fields).sort(([one], [other]) => (one < other ? -1 : 1)))
export const isSame = (one: Readonly<Record<string, readonly string[]>>, other: Readonly<Record<string, readonly string[]>>): boolean => inOneOrder(one) === inOneOrder(other)
