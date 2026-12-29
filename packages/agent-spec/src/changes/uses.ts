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
  return usesIn(model)(of)
}
/** The same for many things of one package, which is gone through once. */
export function usesIn(model: PackageModel): (of: { part: PartName; id: string }) => Use[] {
  const users = usersIn(model)
  return (of) => usesAmong(users, of)
}

/** The opposite: what this one names, each once. A name that nothing has is left out. */
export function namedBy(model: PackageModel, { part, id }: { part: PartName; id: string }): Named[] {
  const value = (model[part] as Record<string, Json> | undefined)?.[id]
  if (value === undefined) return []
  const names = new Map<string, Named>()
  for (const { part: kind, id } of referencesOf(part, value)) {
    const found = (kind === 'connections' || kind === 'models' ? (model[kind] as Record<string, Record<string, Json>> | undefined)?.[kind] : (model[kind] as Record<string, Json>))?.[id]
    if (found !== undefined) names.set(nameOf({ part: kind, id }), { part: kind, id, ...titleOf(found) })
  }
  return [...names.values()]
}

function usesAmong(users: ReturnType<typeof usersIn>, of: { part: PartName; id: string }): Use[] {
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

function titleOf(value: Json): { title?: string } {
  const title = typeof value === 'object' && value !== null && !Array.isArray(value) ? value.title : undefined
  return typeof title === 'string' ? { title } : {}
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
    // a note is about a workflow and does not use it, and what stands in a file of a skill is no name of a thing
    if (PACKAGE_PARTS[part].after === undefined || part === 'notes' || part === 'skillFiles' || part === 'templates' || part === 'tables') continue
    for (const [id, value] of Object.entries(model[part] as Record<string, Json>)) {
      add({ part, id, ...titleOf(value) }, value)
    }
  }
  // a model names its reserve
  for (const [id, one] of Object.entries(model.models?.models ?? {})) add({ part: 'models', id }, { models: { [id]: one } } as unknown as Json)
  return users
}
