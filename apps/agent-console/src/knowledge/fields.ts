/** What is known about a document beside its text, as a person writes it: a name, and its values with commas between them. */

export interface WrittenField {
  name: string
  values: string
}
/** The Runtime takes no more for a document. */
export const MOST_FIELDS = 30

/** Those that somebody has said. The others stand in the file, and come from there again with its next text. */
export const saidFields = ({ fields, said }: { fields: Readonly<Record<string, readonly string[]>>; said: readonly string[] }): WrittenField[] =>
  Object.entries(fields).filter(([name]) => said.includes(name)).map(([name, values]) => ({ name, values: values.map((value) => (value.includes(',') ? `"${value}"` : value)).join(', ') }))

/** `DE, "Berlin, Mitte"` has two values. */
export const valuesIn = (text: string): string[] => [...new Set([...text.matchAll(/"([^"]*)"|([^,]+)/g)].map(([, quoted, plain]) => (quoted ?? plain ?? '').trim()).filter((value) => value !== ''))]

/** `lacks`: the first line in which a name or a value is missing, or whose name stands there twice. */
export function fieldsOf(written: readonly WrittenField[]): { fields: Record<string, string[]>; lacks: number | null } {
  const all = written.map(({ name, values }) => ({ name: name.trim(), values: valuesIn(values) }))
  const used = all.map((one, at) => ({ ...one, at })).filter(({ name, values }) => name !== '' || values.length > 0)
  const wrong = used.find(({ name, values, at }) => name === '' || values.length === 0 || used.some((other) => other.at < at && other.name.toLowerCase() === name.toLowerCase()))
  return { fields: Object.fromEntries(used.map(({ name, values }) => [name, values])), lacks: wrong?.at ?? null }
}
