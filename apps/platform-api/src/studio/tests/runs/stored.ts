/** How a case with everything that went in is kept: the page and a search read `input`, and the test of a run has the whole of it where `input` is only its beginning. */
import { inputToShow, type SavedCase } from '@nexgile/agent-spec/make-tests'

type Fields = Record<string, unknown>
export type RunForStore = Omit<NonNullable<SavedCase['run']>, 'test'> & { test: Fields }

/** Bytes of what a page shows of the input of one run. */
export const SHOWN_BYTES = 200_000

export function storedRun({ input, run }: Pick<SavedCase, 'input' | 'run'>): { input: Fields; run: RunForStore | null } {
  if (!run) return { input, run }
  const { input: shown, isCut } = inputToShow(input, SHOWN_BYTES)
  return { input: shown, run: { ...run, test: isCut ? { ...run.test, input } : run.test } }
}
