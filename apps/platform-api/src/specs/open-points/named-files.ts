/** IMP-7: which files a work item's text names, so that whoever takes it up is told what is odd in them. */

/** Names that say nothing of which file is meant. */
const GENERAL = /^(?:index|main|mod|app|init|__init__|utils?|helpers?|types?|constants?|config|common|readme)\.[^.]+$/i
const WORD = String.raw`[\p{L}\p{N}_-]`

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`)

/**
 * The paths of `paths` that the text names: as a whole, from one of their folders on (`export/orders.ts`), or by the name
 * alone (`orders.ts`) when no other path of the list has it and it is no name that every folder has (`index.ts`). Upper and
 * lower case are the same. A longer path that only ends like one of these is another file.
 */
export function pathsNamedIn(text: string, paths: readonly string[]): Set<string> {
  const all = [...new Set(paths)]
  const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
  const sameName = new Map<string, number>()
  for (const path of all) sameName.set(nameOf(path).toLowerCase(), (sameName.get(nameOf(path).toLowerCase()) ?? 0) + 1)
  const words = text.toLowerCase()
  return new Set(
    all.filter((path) => {
      const name = nameOf(path)
      if (!words.includes(name.toLowerCase())) return false
      const folders = path.split('/')
      const ways = folders.map((_, i) => folders.slice(i).join('/'))
      if (folders.length > 1 && (sameName.get(name.toLowerCase())! > 1 || GENERAL.test(name) || !name.includes('.'))) ways.pop()
      return new RegExp(`(?<!${WORD}|${WORD}/)(?:${ways.map(escaped).join('|')})(?!${WORD}|\\.[\\p{L}\\p{N}]|/${WORD})`, 'iu').test(text)
    }),
  )
}
