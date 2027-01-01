/**
 * The roles that the packages of an area ask for, such as `role:finance-lead`, and those that alone may choose one of its connections (TOL-2, #2151), with
 * what each one is asked for: whom a form for roles offers, and where nobody is there who could decide.
 */
import { choicesOf } from '@nexgile/agent-runtime/connection-choices'
import { choicesNow } from '../area-settings/connection-choices.ts'
import type { Runtime } from '../runtime.ts'
import { packagesForTitles } from '../runs/workflow-titles.ts'

export interface AskingPackage {
  package: string
  title: string
  /** The titles of the actions, steps and starts that ask for the role, and `Supplier: West` for a choice. */
  steps: string[]
}

/** So many titles say enough, and a package with a thousand steps stays a short answer. */
const MOST_STEPS = 20
const MOST_PACKAGES = 20
const ROLE = /^role:([a-z0-9][a-z0-9-]{0,63})$/

/** Every role below `value`, with the title of the nearest thing around it. */
function* rolesBelow(value: unknown, title: string): Generator<[role: string, title: string]> {
  if (typeof value === 'string') {
    const role = ROLE.exec(value)?.[1]
    if (role !== undefined) yield [role, title]
  } else if (Array.isArray(value)) for (const one of value) yield* rolesBelow(one, title)
  else if (typeof value === 'object' && value !== null) {
    const own = 'title' in value && typeof value.title === 'string' ? value.title : title
    for (const one of Object.values(value)) yield* rolesBelow(one, own)
  }
}

/** Every role that alone may choose something, with what that is. */
function* rolesOfChoices(choices: ReturnType<typeof choicesOf>): Generator<[role: string, title: string]> {
  for (const [name, { title = name, choices: those }] of choices)
    for (const [key, one] of Object.entries(those)) for (const role of one.for?.roles ?? []) yield [role, `${title}: ${one.title ?? key}`]
}

export async function namedRoles(runtime: Pick<Runtime, 'releases' | 'log' | 'settings' | 'areaSettings'>, area: string): Promise<Map<string, AskingPackage[]>> {
  const found = new Map<string, Map<string, AskingPackage>>()
  const choices = choicesNow(runtime.settings, runtime.areaSettings)(area)
  for (const { manifest: { name, title }, actions, reads, workflows, agents } of await packagesForTitles(runtime, area))
    for (const [role, step] of [...rolesBelow([Object.values(actions), Object.values(reads), Object.values(workflows), Object.values(agents)], title), ...rolesOfChoices(choicesOf(choices, name))]) {
      const packages = found.get(role) ?? new Map<string, AskingPackage>()
      const one = packages.get(name) ?? { package: name, title, steps: [] }
      if (!one.steps.includes(step) && one.steps.length < MOST_STEPS) one.steps.push(step)
      if (packages.has(name) || packages.size < MOST_PACKAGES) packages.set(name, one)
      found.set(role, packages)
    }
  return new Map([...found].map(([role, packages]) => [role, [...packages.values()].sort((a, b) => (a.package < b.package ? -1 : 1))]))
}
