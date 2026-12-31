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
/** Keys of the area with which its steps encrypt or sign (docs/agents/protect.md). A Runtime of an older version does not say it. */
export const keyNote = (keys: readonly string[] = [], area: string): string[] => (keys.length === 0 ? [] : [`${area} does not have ${listed(keys, 'key')}, so the steps that encrypt or sign with ${keys.length === 1 ? 'it' : 'them'} fail. An administrator makes ${keys.length === 1 ? 'it' : 'them'} in the Console, on the page "Secrets".`])
/** Agents and workflows of a release that may not use a system yet, as the Runtime names them. */
export interface MissingAccess { kind: 'agent' | 'workflow'; id: string; title: string; connections: string[] }
/** A Runtime of an older version does not say it. */
export const accessNote = (missing: readonly MissingAccess[] = [], area: string): string[] =>
  missing.length === 0
    ? []
    : [`Nobody has given these the access to their systems in ${area} yet. An administrator does it in the Console, under "People and keys", when the release is active:`, ...missing.map(({ kind, id, title, connections }) => `  the ${kind} ${id} (${title}): ${connections.join(', ')}`)]
/** An account at a business system that somebody has to connect first, or that lacks rights, as the Runtime names it. */
export interface MissingAccount { connection: string; system: string; state: 'ready' | 'none' | 'over' | 'taken_back'; rights: Array<{ right: string; title: { en: string } }>; page: string; /** These two are not there in a Runtime of an older version. */ notAllowed?: Array<{ title: { en: string } }>; madeFor?: string }
const ACCOUNT_IS: Record<Exclude<MissingAccount['state'], 'ready'>, string> = { none: 'no account is connected yet', over: 'the access has ended', taken_back: 'the account was taken back' }
export const accountNote = (missing: readonly MissingAccount[] = [], area: string): string[] =>
  missing.length === 0
    ? []
    : [
        `Its steps with these systems fail in ${area} until somebody has done this:`,
        ...missing.flatMap(({ connection, system, state, rights, page, notAllowed = [], madeFor }) => [
          ...(madeFor === undefined ? [] : [`  ${connection}: it leads to ${system}, and the release was made for ${madeFor}. An administrator of the area makes a connection to ${madeFor}.`]),
          ...(state === 'ready' ? [] : [`  ${connection}: ${ACCOUNT_IS[state]}. An administrator of the area connects one of ${system}.`]),
          ...(rights.length === 0 ? [] : [`  ${connection}: its account lacks ${rights.map(({ right, title }) => `"${title.en}" (${right})`).join(', ')}. An administrator of ${system} gives that here: ${page}`]),
          ...(notAllowed.length === 0 ? [] : [`  ${connection}: its settings do not allow ${notAllowed.map(({ title }) => `"${title.en}"`).join(', ')}. An administrator of the area ticks that on the page of the connection.`]),
        ]),
      ]

/** A knowledge base of the area in which a release searches or to which it brings documents, and that it cannot use as it needs. */
export interface MissingBase {
  base: string
  connections: string[]
  /** Only the first three stop an activation. With `no_label`, `base` is the label. */
  why: 'not_there' | 'not_open' | 'no_label' | 'not_approved' | 'takes_nothing' | 'not_for_them' | 'not_in_all'
  /** With the last two: the people who may not search there. */
  roles?: string[]
}
const BASE_IS: Readonly<Record<MissingBase['why'], (base: string, name: string, roles: readonly string[]) => string>> = {
  not_there: (base) => `"${base}" is not there. An administrator or a builder of the area makes it.`,
  not_open: (base, name) => `"${base}" is not open to the package "${name}". Whoever owns the base puts the package on its list.`,
  no_label: (label, name) => `No knowledge base with the label "${label}" is open to the package "${name}". Whoever owns a base gives it the label and puts the package on its list.`,
  not_approved: (base) => `"${base}" is not approved for decisions. Its owner approves the version that is there.`,
  takes_nothing: (base, name) => `"${base}" takes no documents from workflows of the package "${name}", so the steps that bring one end with a problem. Whoever owns the base allows it on the page of the knowledge base in the Console, under "Who may", at "Packages whose workflows bring documents".`,
  not_for_them: (base, name, roles) => `People with the role ${roles.join(' or ')} may use "${name}" and may not search in "${base}", so it finds nothing there for them. Whoever owns the base can let them.`,
  not_in_all: (base, name, roles) => `People with the role ${roles.join(' or ')} may use "${name}" and may not search in "${base}", so it answers them from its other knowledge bases alone. That is right when they shall not read "${base}".`,
}
const sayBase = (name: string) => ({ base, why, roles = [] }: MissingBase): string => `  ${BASE_IS[why](base, name, roles)}`
/** Knowledge bases that stop an activation. */
export const closedBases = (missing: readonly MissingBase[] = [], name: string, area: string): string[] => {
  const closed = missing.filter(({ why }) => why === 'not_there' || why === 'not_open' || why === 'no_label')
  return closed.length === 0 ? [] : [`Before it can be activated, somebody has to see to ${closed.length === 1 ? 'a knowledge base' : 'the knowledge bases'} of ${area}:`, ...closed.map(sayBase(name))]
}
/** Those that stop nothing: the release works, and not everything of it does what it could. */
export const baseNote = (missing: readonly MissingBase[] = [], name: string, area: string): string[] => {
  const [waiting, others] = [missing.filter(({ why }) => why === 'not_approved'), missing.filter(({ why }) => why === 'takes_nothing' || why === 'not_for_them')]
  const partly = missing.filter(({ why }) => why === 'not_in_all')
  return [
    ...(waiting.length === 0 ? [] : [`Its agents decide nothing by ${waiting.length === 1 ? 'this knowledge base' : 'these knowledge bases'} of ${area} yet:`, ...waiting.map(sayBase(name))]),
    ...(others.length === 0 ? [] : [`Not everything of it works with ${others.length === 1 ? 'this knowledge base' : 'these knowledge bases'} of ${area} yet:`, ...others.map(sayBase(name))]),
    ...(partly.length === 0 ? [] : ['Some people find less than others:', ...partly.map(sayBase(name))]),
  ]
}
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
