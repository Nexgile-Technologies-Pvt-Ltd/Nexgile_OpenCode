/** What a function gets beside its input, for one that works with no file and writes nothing down. */
import type { FunctionParts } from '../index.ts'

const none = (): never => {
  throw new Error('This function works with no file and writes nothing down.')
}
export const NO_FILES = { limit: 100, known: null, isProgram: false, file: none, keep: none, writeDown: none, me: none } satisfies Partial<FunctionParts>
