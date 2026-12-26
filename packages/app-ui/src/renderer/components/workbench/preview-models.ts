/**
 * Texts of files that are not open in a tab, for Monaco's list of definitions and uses: it shows the lines around each
 * place and can read them from a text model only. The texts of the last list stay until the next one is asked for.
 */

import type { WorkbenchTextFile } from '@nexgile/shared/protocol'
import { languageForPath, monaco } from './monaco'

/** Files of one list that are read; a place in one of the others is still listed and opens with a click */
export const MAX_PREVIEWS = 100
const AT_ONCE = 8

const previews = new Map<string, monaco.editor.ITextModel>()

export function releasePreview(path: string): void {
  previews.get(path)?.dispose()
  previews.delete(path)
}

/** Replaces the previews by those of `paths`; a file that cannot be read has none. */
export async function showPreviews(paths: Iterable<string>, read: (path: string) => Promise<WorkbenchTextFile>): Promise<void> {
  const wanted = [...new Set(paths)].slice(0, MAX_PREVIEWS)
  for (const path of [...previews.keys()]) if (!wanted.includes(path)) releasePreview(path)
  const left = [...wanted]
  const readNext = async (): Promise<void> => {
    for (let path = left.shift(); path !== undefined; path = left.shift()) {
      const file = await read(path).catch(() => null)
      const uri = monaco.Uri.file(path)
      if (!file || file.binary || file.tooLarge) continue
      const text = file.content.replace(/\r\n/g, '\n')
      const known = previews.get(path)
      if (known) known.setValue(text)
      // A tab may have opened it while it was read
      else if (!monaco.editor.getModel(uri)) previews.set(path, monaco.editor.createModel(text, languageForPath(path), uri))
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, readNext))
}
