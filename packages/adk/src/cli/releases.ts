/** The releases of a Runtime, as `install`, `activate` and `releases` show them. A newer Runtime can say more. */
import { CommandError, EXIT, wrongUse } from './exit.ts'
import type { Runtime } from './runtime.ts'
import { count } from './text.ts'

export interface Release {
  id: string
  package: string
  version: string
  digest: string
  /** The names of the trusted keys that signed it. */
  signer: string
  state: string
  stateReason: string | null
  installedAt: string
  isActive: boolean
}
export interface ListedRelease extends Release {
  openRuns: number
}

const AT_ONCE = '200'
/** So many are named when the one that was asked for is not there. */
const NAMED = 10
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export const nameOf = (release: Release): string => `${release.package}@${release.version}`
export const listed = (names: readonly string[], word: string): string => `the ${word}${names.length === 1 ? '' : 's'} ${names.join(', ')}`
/** Roles of models that only stand in for others, and that nobody has set up. */
export const reserveNote = (roles: readonly string[], area: string): string[] => (roles.length === 0 ? [] : [`The settings of the Runtime name no model for ${listed(roles, 'role')} in ${area}. It only stands in when another model is away, so everything works without it.`])
export const stateOf = ({ isActive, state }: Release): string => (isActive ? 'active' : state)

async function everyRelease(runtime: Runtime, name: string): Promise<ListedRelease[]> {
  const found: ListedRelease[] = []
  for (let before: string | undefined; ; ) {
    const { releases, next } = await runtime.call<{ releases: ListedRelease[]; next: string | null }>('/api/v1/areas/:area/releases', { query: { package: name, limit: AT_ONCE, before } })
    found.push(...releases)
    if (next === null || releases.length === 0) return found
    before = next
  }
}

/** The release that `refund@1.2.0` or an id means, and the active one of its package. */
export async function findRelease(runtime: Runtime, word: string): Promise<{ release: ListedRelease; active: ListedRelease | undefined }> {
  const at = word.lastIndexOf('@')
  const isId = UUID.test(word)
  if (!isId && (at < 1 || at === word.length - 1)) throw wrongUse('Say which release with its version, such as refund@1.2.0, or with the id that "nexgile-agents install" printed.')
  const name = isId ? (await runtime.call<Release>('/api/v1/areas/:area/releases/:release', { params: { release: word.toLowerCase() } })).package : word.slice(0, at)
  const all = await everyRelease(runtime, name)
  const release = all.find((one) => (isId ? one.id === word.toLowerCase() : one.version === word.slice(at + 1)))
  if (release) return { release, active: all.find((one) => one.isActive) }
  const there = all.slice(0, NAMED).map((one) => `${one.version}${one.isActive ? ' (active)' : ''}`)
  const more = all.length > NAMED ? `, and ${count(all.length - NAMED, 'older one')}` : ''
  throw new CommandError(EXIT.problem, 'not_found', `There is no ${word} in ${runtime.area.name}. ${there.length === 0 ? `No version of ${name} is installed there.` : `Installed there: ${there.join(', ')}${more}.`}`)
}
