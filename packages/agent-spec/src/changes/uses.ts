import type { PackageModel } from '../files/read.ts'
import { PACKAGE_PARTS, PART_NAMES, filePath, type PartName } from '../schema/package.ts'
import type { Json } from '../schema/values.ts'
import { referencesOf } from './references.ts'
import type { ValuePath } from './types.ts'

/** A file of the package, or one connection or model in the file that holds them all. */
export interface Named {
  part: PartName
  id: string
  title?: string
}

export interface Use extends Named {
  file: string
  /** Each place in this file that names it, or that names the last one of `through`. A policy only says that it does. */
  places: { path: ValuePath; step?: { id: string; title: string } }[]
  /** What stands between: the rule is used by an agent, and the agent by this workflow. Empty for a direct use. */
  through: Named[]
}

/**
 * Everything that uses a rule, an action, an object or any other thing of a package: first what names it, then what names that. Each one
 * is there once, with the shortest way to it.
 */
export function usesOf(model: PackageModel, of: { part: PartName; id: string }): Use[] {
  const users = usersIn(model)
  const uses: Use[] = []
  const seen = new Set([nameOf(of)])
  let round: { name: string; through: Named[] }[] = [{ name: nameOf(of), through: [] }]
  while (round.length > 0) {
    const next: typeof round = []
    for (const { name, through } of round) {
      for (const [user, places] of users.get(name) ?? []) {
        const key = nameOf(user)
        if (seen.has(key)) continue
        seen.add(key)
        uses.push({ ...user, file: filePath(user.part, user.id), places, through })
        next.push({ name: key, through: [...through, user] })
      }
    }
    round = next
  }
  return uses
}

const nameOf = ({ part, id }: { part: PartName; id: string }) => `${part}/${id}`

/** For each thing that is named somewhere, who names it and where. */
function usersIn(model: PackageModel): Map<string, Map<Named, Use['places']>> {
  const users = new Map<string, Map<Named, Use['places']>>()
  const add = (user: Named, value: Json) => {
    for (const { part, id, path, step } of referencesOf(user.part, value)) {
      const key = nameOf({ part, id })
      const all = users.get(key) ?? new Map<Named, Use['places']>()
      users.set(key, all)
      const places = all.get(user) ?? []
      all.set(user, places)
      if (path.length > 0) places.push({ path, ...(step && { step }) })
    }
  }
  for (const part of PART_NAMES) {
    if (PACKAGE_PARTS[part].after === undefined) continue
    for (const [id, value] of Object.entries(model[part] as Record<string, Json>)) {
      const title = typeof value === 'object' && value !== null && !Array.isArray(value) ? value.title : undefined
      add({ part, id, ...(typeof title === 'string' && { title }) }, value)
    }
  }
  // a model names its reserve
  for (const [id, one] of Object.entries(model.models?.models ?? {})) add({ part: 'models', id }, { models: { [id]: one } } as unknown as Json)
  return users
}
