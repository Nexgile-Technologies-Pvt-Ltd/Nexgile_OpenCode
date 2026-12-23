/**
 * RPO-6: the folders of a repository that are indexed first. Only names, so platform-api uses it too.
 */

/** For each path the place of the first of `areas` that holds it; `areas.length` where none does. */
export function areaFinder(areas: readonly string[]): (path: string) => number {
  if (areas.length === 0) return () => 0
  const at = new Map<string, number>()
  areas.forEach((area, i) => {
    if (!at.has(area)) at.set(area, i)
  })
  const known = new Map<string, number>()
  const ofFolder = (folder: string): number => {
    let found = known.get(folder)
    if (found === undefined) {
      const cut = folder.lastIndexOf('/')
      found = Math.min(at.get(folder) ?? areas.length, cut < 0 ? areas.length : ofFolder(folder.slice(0, cut)))
      known.set(folder, found)
    }
    return found
  }
  return path => {
    const cut = path.lastIndexOf('/')
    // a file can be named as an area too
    return Math.min(at.get(path) ?? areas.length, cut < 0 ? areas.length : ofFolder(path.slice(0, cut)))
  }
}

/** `paths` with those of the first area first, then those of the second …, then the others; the order inside each stays. */
export function byArea(paths: readonly string[], areas: readonly string[]): string[] {
  const find = areaFinder(areas)
  const groups: string[][] = Array.from({ length: areas.length + 1 }, () => [])
  for (const path of paths) groups[find(path)]!.push(path)
  return groups.flat()
}
