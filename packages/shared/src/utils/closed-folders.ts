/** Folders of a project that take no files of a person's computer (SHW-8): Git's own, and the settings that agents follow. */
const CLOSED: ReadonlySet<string> = new Set(['.git', '.nexgile'])

export const isClosedFolderName = (name: string): boolean => CLOSED.has(name.toLowerCase())

const SEPARATORS = /[\\/]/

/** Whether a folder is such a one, or in one. */
export const isInClosedFolder = (path: string): boolean => path.split(SEPARATORS).some(isClosedFolderName)

/** The nearest folder around a path below `root` that takes files: of `/shop/web/.nexgile/steering` it is `/shop/web`. What is above `root` does not count. */
export function openFolderAround(root: string, path: string): string {
  let end = root.length
  for (const part of path.startsWith(root) ? path.slice(root.length).split(SEPARATORS) : []) {
    if (isClosedFolderName(part)) return end > root.length ? path.slice(0, end - 1) : root
    end += part.length + 1
  }
  return path
}
