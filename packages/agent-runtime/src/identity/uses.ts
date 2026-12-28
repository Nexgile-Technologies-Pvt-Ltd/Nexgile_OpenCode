/**
 * What of an area works with one of its connections, for whoever wants to change it or take it away (CNX-3, #2011): the agents and workflows with
 * their reads and actions, and the workflows that begin when something happens there.
 */
import { type AgentPackage, needsApproval } from '@nexgile/agent-spec/schema'
import type { IdentityKey, IdentityRow } from '../store/index.ts'
import { toolUsesOf } from './needs.ts'

export interface Named {
  id: string
  title: string
}
export interface UsingCall extends Named {
  part: 'reads' | 'actions'
  /** What it calls in a ready connection, by the ids of the catalogue. Null: a connection of another kind. */
  calls: { action: string; version: string } | null
  /** Whether a person has to say yes before it. `sometimes`: the package has a condition. */
  asks: 'never' | 'sometimes' | 'always'
  /** Nobody calls it by itself: it is there to take back the action with this title. */
  undoes: string | null
}
export interface ConnectionUse {
  package: string
  title: string
  version: string
  /** False: only runs that began before another version was activated still work with it. */
  isActive: boolean
  /** `hasAccess: false`: they need the connection, and nobody has given it to them. */
  who: Array<Named & { kind: 'agent' | 'workflow'; hasAccess: boolean }>
  calls: UsingCall[]
  /** Of a ready connection: what starts a workflow. */
  starts: Array<Named & { workflow: string; start: string; version: string }>
}

export interface InUse {
  pkg: AgentPackage
  isActive: boolean
}

/** `open`: in an area for tests, whoever has no identity may use every connection by its name. */
export function usesOfConnection(packages: readonly InUse[], identities: ReadonlyArray<IdentityKey & Pick<IdentityRow, 'connections'>>, { connection, open }: { connection: string; open: boolean }): ConnectionUse[] {
  const accounts = new Map(identities.map(({ kind, package: name, id, connections }) => [JSON.stringify([kind, name, id]), connections]))
  return packages.flatMap(({ pkg, isActive }): ConnectionUse[] => {
    const { name, title, version } = pkg.manifest
    const calls = new Map<string, UsingCall>()
    const undos = new Map<string, UsingCall>()
    const who = toolUsesOf(pkg).flatMap(({ kind, id, title: named, uses }): ConnectionUse['who'] => {
      const own = accounts.get(JSON.stringify([kind, name, id]))
      const accountOf = (one: string): string | null => (own ? (Object.hasOwn(own, one) ? own[one]! : null) : open ? one : null)
      const here = uses.filter((use) => (accountOf(use.connection) ?? use.connection) === connection)
      for (const { tool, connection: called } of here) {
        if (!tool) continue
        add(calls, callOf(pkg, tool.part, tool.id))
        if (tool.part === 'reads') continue
        // the look at what became of an action is a call too, and so is the action with which a person takes it back
        const { check: { read: check }, undo, title: undone } = pkg.actions[tool.id]!
        if (check !== null && pkg.reads[check]?.connection === called) add(calls, callOf(pkg, 'reads', check))
        if (undo !== null && pkg.actions[undo]?.connection === called) add(undos, { ...callOf(pkg, 'actions', undo), undoes: undone })
      }
      return here.length === 0 ? [] : [{ kind, id, title: named, hasAccess: here.every((use) => accountOf(use.connection) !== null) }]
    })
    // no agent asks for what happens, so the account is always the one of the connection itself
    const starts = Object.values(pkg.workflows).flatMap(({ id: workflow, title: named, triggers }) =>
      triggers.flatMap((one): ConnectionUse['starts'] => (one.kind === 'app' && one.connection === connection ? [{ id: one.id, title: named, workflow, start: one.start, version: one.version }] : [])),
    )
    return who.length + starts.length === 0 ? [] : [{ package: name, title, version, isActive, who, calls: [...calls.values(), ...[...undos].flatMap(([key, one]) => (calls.has(key) ? [] : [one]))], starts }]
  })
}

/** The titles of the packages whose agents and workflows work with each connection, by its name: all of an area at once, for a list. Only what new runs take counts. */
export function usersOfConnections(packages: readonly InUse[], identities: ReadonlyArray<IdentityKey & Pick<IdentityRow, 'connections'>>): Map<string, string[]> {
  const accounts = new Map(identities.map(({ kind, package: name, id, connections }) => [JSON.stringify([kind, name, id]), connections]))
  const users = new Map<string, Set<string>>()
  for (const { pkg, isActive } of packages) {
    if (!isActive) continue
    const { name, title } = pkg.manifest
    const put = (connection: string): void => void users.set(connection, (users.get(connection) ?? new Set()).add(title))
    for (const { kind, id, uses } of toolUsesOf(pkg)) {
      const own = accounts.get(JSON.stringify([kind, name, id])) ?? {}
      for (const { connection } of uses) put(Object.hasOwn(own, connection) ? own[connection]! : connection)
    }
    for (const { triggers } of Object.values(pkg.workflows)) for (const one of triggers) if (one.kind === 'app') put(one.connection)
  }
  return new Map([...users].map(([connection, titles]) => [connection, [...titles].sort()]))
}

const add = (calls: Map<string, UsingCall>, call: UsingCall): void => void calls.set(`${call.part}/${call.id}`, call)

function callOf(pkg: AgentPackage, part: UsingCall['part'], id: string): UsingCall {
  const { title, call } = pkg[part][id]!
  const approval = part === 'actions' ? pkg.actions[id]!.approval : null
  const asks = approval === null || !needsApproval(approval) ? 'never' : approval.when === 'always' ? 'always' : 'sometimes'
  return { id, title, part, calls: 'action' in call ? { action: call.action, version: call.version } : null, asks, undoes: null }
}
