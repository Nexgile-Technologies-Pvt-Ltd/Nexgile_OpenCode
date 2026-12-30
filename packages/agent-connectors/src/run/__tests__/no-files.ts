/** What a function gets beside its input, for one that works with no file, writes nothing down and does not look at the settings. */
import type { FunctionParts } from '../index.ts'

const none = (): never => {
  throw new Error('This function works with no file and writes nothing down.')
}
export const NO_FILES = { limit: 100, settings: {}, known: null, isProgram: false, file: none, keep: none, writeDown: none, wait: none, me: none, turn: async () => {}, inRun: async () => [] } satisfies Partial<FunctionParts>
