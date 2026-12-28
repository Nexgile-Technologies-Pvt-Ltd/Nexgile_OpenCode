/** What is known about a document beside its text, as a person writes it: a name, and its values with commas between them. */

export interface WrittenField {
  name: string
  values: string
}
/** The Runtime takes no more (`packages/agent-spec/src/documents/fields.ts`, which the tests compare). */
export const [MOST_FIELDS, LONGEST_NAME] = [30, 60]
const [MOST_VALUES, LONGEST_VALUE] = [50, 200]
/** The longest list of values that somebody can type. */
export const LONGEST_LIST = MOST_VALUES * (LONGEST_VALUE + 2)
const NAME = /^\p{L}[\p{L}\p{M}\p{N} _.-]*$/u
export const isFieldName = (name: string): boolean => name.length <= LONGEST_NAME && NAME.test(name)
export const areValues = (values: readonly string[]): boolean => values.length > 0 && values.length <= MOST_VALUES && values.every((value) => value.length <= LONGEST_VALUE)

/** Those that somebody has said. The others stand in the file, and come from there again with its next text. */
export const saidFields = ({ fields, said }: { fields: Readonly<Record<string, readonly string[]>>; said: readonly string[] }): WrittenField[] =>
  Object.entries(fields).filter(([name]) => said.includes(name)).map(([name, values]) => ({ name, values: listOf(values) }))

/** `DE, "Berlin, Mitte"` for two values. A sign that would divide or end one stands in quotes, and a quote in them twice, as in a CSV file. */
export const listOf = (values: readonly string[]): string => values.map((value) => (/[",]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)).join(', ')

/** The other way round. */
export const valuesIn = (text: string): string[] =>
  [...new Set([...text.matchAll(/\s*(?:"((?:[^"]|"")*)"\s*(?=,|$)|([^,]+))/g)].map(([, quoted, plain]) => (quoted?.replaceAll('""', '"') ?? plain ?? '').trim()).filter((value) => value !== ''))]

const sameName = (one: string, other: string): boolean => one.normalize('NFKC').toLowerCase() === other.normalize('NFKC').toLowerCase()

/** `lacks`: the first line whose name or values the Runtime would not take, or whose name stands there twice. */
export function fieldsOf(written: readonly WrittenField[]): { fields: Record<string, string[]>; lacks: number | null } {
  const all = written.map(({ name, values }) => ({ name: name.trim(), values: valuesIn(values) }))
  const used = all.map((one, at) => ({ ...one, at })).filter(({ name, values }) => name !== '' || values.length > 0)
  const wrong = used.find(({ name, values, at }) => !isFieldName(name) || !areValues(values) || used.some((other) => other.at < at && sameName(other.name, name)))
  return { fields: Object.fromEntries(used.map(({ name, values }) => [name, values])), lacks: wrong?.at ?? null }
}
