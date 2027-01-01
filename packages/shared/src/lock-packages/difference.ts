/** What two lists of packages differ in: the words of "14 against 13: vite 6.0.1 → 6.0.3, 12 packages more" (MCH-4). Pure. */
import type { LockedPackage, PackageEcosystem } from './types.ts'

/** One package of a list, wherever it came from. */
export interface ListedPackage extends Pick<LockedPackage, 'name' | 'version'> {
  ecosystem: PackageEcosystem
  isDirect: boolean
}

export interface ChangedPackage {
  ecosystem: PackageEcosystem
  name: string
  /** The versions of before, and of now: several where one list holds several. */
  from: string[]
  to: string[]
  isDirect: boolean
}

export interface PackagesDifference {
  changed: ChangedPackage[]
  added: ChangedPackage[]
  removed: ChangedPackage[]
}

const byImportance = (a: ChangedPackage, b: ChangedPackage): number => Number(b.isDirect) - Number(a.isDirect) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/** What the project itself asks for stands first. */
export function differenceOf(before: readonly ListedPackage[], now: readonly ListedPackage[]): PackagesDifference {
  const versions = (list: readonly ListedPackage[]) => {
    const out = new Map<string, { package: ListedPackage; versions: Set<string>; isDirect: boolean }>()
    for (const p of list) {
      const key = `${p.ecosystem} ${p.name}`
      const there = out.get(key)
      if (there) {
        there.versions.add(p.version)
        there.isDirect ||= p.isDirect
      } else out.set(key, { package: p, versions: new Set([p.version]), isDirect: p.isDirect })
    }
    return out
  }
  const [old, next] = [versions(before), versions(now)]
  const difference: PackagesDifference = { changed: [], added: [], removed: [] }
  for (const [key, one] of next) {
    const was = old.get(key)
    const { ecosystem, name } = one.package
    const from = was ? [...was.versions].filter((v) => !one.versions.has(v)).sort() : []
    const to = [...one.versions].filter((v) => !was?.versions.has(v)).sort()
    const entry = { ecosystem, name, from, to, isDirect: one.isDirect || (was?.isDirect ?? false) }
    if (!was) difference.added.push(entry)
    else if (from.length + to.length > 0) difference.changed.push(entry)
  }
  for (const [key, was] of old) if (!next.has(key)) difference.removed.push({ ecosystem: was.package.ecosystem, name: was.package.name, from: [...was.versions].sort(), to: [], isDirect: was.isDirect })
  for (const list of [difference.changed, difference.added, difference.removed]) list.sort(byImportance)
  return difference
}
