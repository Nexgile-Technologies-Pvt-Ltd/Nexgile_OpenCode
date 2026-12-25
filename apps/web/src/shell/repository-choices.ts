/** The repositories of an organisation as a list to choose from offers them (SPC-16): the settings of a project of Specs, and Studio (STU-11). */
import type { Repository } from '@nexgile/platform-client'

const worth = (r: Pick<Repository, 'provider' | 'canPush'>) => (r.provider === 'generic' ? 0 : 2) + (r.canPush ? 1 : 0)
/** One place at one host, whichever connection lists it. */
export const placeOf = (r: Pick<Repository, 'host' | 'fullName'>) => `${r.host}/${r.fullName}`.toLowerCase()

/**
 * What can be connected: each repository once, though several connections of the organisation list it (one for the
 * workspace, one for the repository), and none that the project has through another connection. Of several, one that
 * Specs can read before one of a Git server without an interface for it, then one that may push. `name` says the host too where two hosts have a repository of this name.
 */
export function repositoryChoices<R extends Pick<Repository, 'id' | 'provider' | 'host' | 'fullName' | 'canPush'>>(repositories: readonly R[], connected: ReadonlySet<string>): (R & { name: string })[] {
  const taken = new Set(repositories.filter(r => connected.has(r.id)).map(placeOf))
  const byPlace = new Map<string, R>()
  for (const r of repositories) {
    const before = byPlace.get(placeOf(r))
    if (!taken.has(placeOf(r)) && (!before || worth(r) > worth(before))) byPlace.set(placeOf(r), r)
  }
  const hosts = new Map<string, number>()
  for (const r of byPlace.values()) hosts.set(r.fullName.toLowerCase(), (hosts.get(r.fullName.toLowerCase()) ?? 0) + 1)
  return [...byPlace.values()].map(r => ({ ...r, name: hosts.get(r.fullName.toLowerCase())! > 1 ? `${r.fullName} (${r.host})` : r.fullName }))
}
