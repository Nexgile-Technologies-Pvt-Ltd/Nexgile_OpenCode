/**
 * Which releases need a connection of an area, for whoever wants to take it away or to make one of another kind of it (CNX-1, #2009). A release
 * that is active needs it, and so does one with open runs. One that is only installed does not: it is asked when somebody activates it.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type AreaTx, listIdentities, listReleasesInUse } from '../store/index.ts'

export interface ConnectionNeed {
  package: string
  version: string
  /** False: only runs that began before another version was activated still need it. */
  isActive: boolean
  /** Null: the package cannot be read now, so nobody knows it. */
  kind: string | null
}

export async function needsOfConnection(tx: AreaTx, connection: string, load: (digest: string) => Promise<AgentPackage | null>): Promise<ConnectionNeed[]> {
  const identities = await listIdentities(tx)
  const needs: ConnectionNeed[] = []
  for (const { package: name, version, digest, isActive, needsConnections } of await listReleasesInUse(tx)) {
    // an agent can work with an account of its own: then the package calls it by another name than the area
    const own = new Set(identities.filter((one) => one.package === name).flatMap(({ connections }) => Object.entries(connections).flatMap(([named, account]) => (account === connection ? [named] : []))))
    const named = needsConnections.filter((one) => one === connection || own.has(one))
    if (named.length === 0) continue
    const pkg = await load(digest)
    for (const kind of new Set(named.map((one) => pkg?.connections?.connections[one]?.kind ?? null))) needs.push({ package: name, version, isActive, kind })
  }
  return needs
}

const MOST_NAMED = 5

/** For whoever changes it. `kind`: what it would be then, null when it would be gone. Null as an answer: nobody needs what goes. */
export function sayNeeds(connection: string, needs: readonly ConnectionNeed[], kind: string | null): string | null {
  const unmet = kind === null ? needs : needs.filter((one) => one.kind !== null && one.kind !== kind)
  if (unmet.length === 0) return null
  const say = (one: ConnectionNeed): string => `${one.package} ${one.version}${one.isActive ? '' : ' (runs that are still open)'}${kind === null ? '' : ` as ${one.kind}`}`
  const names = [...new Set(unmet.map(say))]
  const more = names.length - MOST_NAMED
  const listed = more > 0 ? `${names.slice(0, MOST_NAMED).join(', ')} and ${more} more` : names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`
  const verb = names.length === 1 ? 'needs' : 'need'
  return kind === null
    ? `The connection "${connection}" is in use: ${listed} ${verb} it. First activate a version that works without it, or retire the release, and let its open runs come to their end.`
    : `The connection "${connection}" cannot be one of the kind ${kind}: ${listed} ${verb} it.`
}
