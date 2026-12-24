/**
 * How a typed query finds files by name (the chat's `@` menu, the page's file chooser). The runner that walks the
 * folder and the menu that narrows its answer while the person types rank with the same rule, so a file does not
 * vanish between the two.
 */

/** The most files one search gives; an answer with fewer holds every file that matches. */
export const FILE_SEARCH_LIMIT = 50

/** A file's name as compared: one form of accented letters (macOS keeps them apart), any case. */
const folded = (text: string): string => text.normalize('NFC').toLowerCase()

/** Whether the letters of `query` stand in `target` in this order, with others between them. */
function inOrder(target: string, query: string): boolean {
  let at = 0
  for (const letter of target) if (at < query.length && query.startsWith(letter, at)) at += letter.length
  return at === query.length
}

/**
 * How well a file fits the query, 0 when it does not: the name itself (with or without its extension) before a name
 * that starts with it, then a name that holds it (`OrderController` finds `OmsPortalOrderController.java`), a folder
 * on its path, and last the letters in their order (`omspoc`, `portal/oms`).
 */
export function fileMatchRank(file: { name: string; relativePath: string }, query: string): number {
  const wanted = folded(query).trimEnd()
  if (!wanted) return 0
  const name = folded(file.name)
  if (name === wanted || name.replace(/\.[^.]*$/, '') === wanted) return 5
  if (name.startsWith(wanted)) return 4
  if (name.includes(wanted)) return 3
  const path = folded(file.relativePath)
  if (path.includes(wanted)) return 2
  return inOrder(wanted.includes('/') ? path : name, wanted) ? 1 : 0
}

/** The files that fit the query, best first; among equals folders, then the shorter name, then the path. */
export function rankFileMatches<T extends { name: string; relativePath: string; type: 'file' | 'directory' }>(files: readonly T[], query: string): T[] {
  return files
    .map((file) => ({ file, rank: fileMatchRank(file, query) }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) =>
      b.rank - a.rank
      || Number(b.file.type === 'directory') - Number(a.file.type === 'directory')
      || a.file.name.length - b.file.name.length
      || (a.file.relativePath < b.file.relativePath ? -1 : a.file.relativePath > b.file.relativePath ? 1 : 0))
    .map(({ file }) => file)
}
