/**
 * A program that a model wrote after it had read what a step has opened (STP-1). The program that is kept has the signs there, and the one that runs has
 * the values, also in the answers and the input that lie in its folder. Whatever else the area hides stays a sign: this program is the model's.
 */
import type { KnownFiles } from '../code/index.ts'
import type { BoxFile, ContentChecks, RunScope } from '../contracts/index.ts'
import { knownValues } from '../interpreter/hidden.ts'
import type { FolderFile } from './folder.ts'

export interface ProgramToOpen {
  program: string
  /** As it is kept, one for each of `files`. */
  folder: readonly FolderFile[]
  files: readonly BoxFile[]
}

/** `holds`: whether a value stands in it now. */
export async function withReadable(content: Pick<ContentChecks, 'reveal'>, scope: Pick<RunScope, 'areaId' | 'caseId'>, { program, folder, files }: ProgramToOpen): Promise<KnownFiles & { program: string; holds: boolean }> {
  // a file of the case is what a person gave or a step has written, and is taken as it is
  const texts = files.map(({ bytes }, index) => (folder[index]!.from.kind === 'case' ? null : wordsOf(bytes)))
  const { value, hide } = await knownValues(content, scope, { program, texts }, ['readable'])
  const isSame = (index: number): boolean => value.texts[index] === texts[index]
  return {
    program: value.program,
    files: files.map((file, index) => (isSame(index) ? file : { ...file, bytes: new TextEncoder().encode(value.texts[index]!) })),
    holds: value.program !== program || !texts.every((_, index) => isSame(index)),
    taken: (made) => made,
    said: (errors) => errors,
    hide: (made) => hide(made, 'names too'),
  }
}

function wordsOf(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
