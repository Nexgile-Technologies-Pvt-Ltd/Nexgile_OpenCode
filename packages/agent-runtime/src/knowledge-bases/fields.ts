/** What is known about a document beside its text, as it is kept beside its parts. */
import type { WrittenFields } from '../store/index.ts'

export const writable = (fields: WrittenFields): Record<string, string[]> => Object.fromEntries(Object.entries(fields).map(([name, values]) => [name, [...values]]))
