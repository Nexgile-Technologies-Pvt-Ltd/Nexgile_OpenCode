/**
 * What the app saw of the tests of a thread's work (#2305), where its report says "finished": the rules are `testsSeen`'s, here they get the files that were
 * changed and whether there are tests for them. Null where nothing is to be said or nothing can be known.
 */
import { hasTestsFor, testsSeen, writtenFiles, type TestsSeen } from '@nexgile/shared/look-back'
import type { RecordMessage } from '@nexgile/shared/look-back/types'
import { filesIn, folderChanges } from './verify'

export interface WorkPlace {
  folder: string
  /** What its branch left from; without one others work in the folder too, and only what the chat itself wrote is its work. */
  base?: string
}

/** As Git names a file that was renamed: `src/{a.ts => b.ts}`, or `a.ts => src/b.ts`. */
const nowNamed = (path: string): string => path.replace(/\{[^{}]* => ([^{}]*)\}/, '$1').replace(/^.* => /, '').replaceAll('//', '/')

export async function testsOfWork(messages: readonly RecordMessage[], places: readonly WorkPlace[]): Promise<TestsSeen | null> {
  const tested: string[] = []
  for (const { folder, base } of places) {
    const changed = base ? ((await folderChanges(folder, base))?.files ?? []).map(({ path }) => nowNamed(path)) : writtenFiles(messages, folder)
    // The chat is read first: most work is tested, and then no folder has to be listed
    if (testsSeen(messages, changed) && hasTestsFor((await filesIn(folder)) ?? [], changed)) tested.push(...changed)
  }
  return testsSeen(messages, tested)
}
