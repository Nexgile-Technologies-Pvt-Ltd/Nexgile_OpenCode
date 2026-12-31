/** What the pages of the ready connections say about them (CNX-3): how one stands, how a system with several stands, and what is in the catalogue. */
import type { AppSummary } from '@nexgile/agent-connectors/late'
import { CatalogueSearch, type Found } from '@nexgile/agent-connectors/search'
import type { Group } from '@nexgile/agent-connectors/schema'
import type { Answer } from '../api/client.ts'
import type { Language } from '../i18n/index.ts'
import type { PillTone } from '../ui/Pill.tsx'

type Listed = Answer<'connections.list'>['connections'][number]
export type Ready = NonNullable<Listed['ready']>
/** A connection of the area to a system of the catalogue. */
export interface Connected extends Omit<Listed, 'ready'> {
  ready: Ready
}
export type PackageUse = Answer<'connections.uses'>['packages'][number]

/** Those of the area that lead to a system of the catalogue. */
export const connectedIn = (all: readonly Listed[]): Connected[] => all.filter((one): one is Connected => one.ready !== undefined)

/**
 * `people`: each person signs in there. `waits`: nobody has connected an account, or given the key. `untested`: nobody has asked the system yet.
 * `over`, `taken_back`, `problem` and `lacks` need somebody.
 */
export type State = 'ready' | 'people' | 'waits' | 'untested' | 'paused' | 'over' | 'taken_back' | 'problem' | 'lacks'

export function stateOf({ pausedAt, ready: { way, account, look, lacks } }: Pick<Connected, 'pausedAt' | 'ready'>): State {
  if (pausedAt !== null) return 'paused'
  if (way === 'person') return 'people'
  if (account !== null && account.state !== 'ready') return account.state === 'none' ? 'waits' : account.state
  const code = look?.problem?.code
  if (code !== undefined) return code === 'no_secret' ? 'waits' : code === 'sign_in_needed' ? 'over' : 'problem'
  if (lacks !== null) return 'lacks'
  return look === null && account === null ? 'untested' : 'ready'
}

/** Of a system with several connections, the one that somebody has to know about first. `off`: the area has none. */
export type SystemState = 'off' | 'bad' | 'ready' | 'people' | 'untested' | 'waits' | 'paused'
const IN_ORDER = ['bad', 'ready', 'people', 'untested', 'waits', 'paused'] as const

export function systemState(connections: readonly Connected[]): SystemState {
  const states = new Set(connections.map((one): SystemState => {
    const state = stateOf(one)
    return state === 'over' || state === 'taken_back' || state === 'problem' || state === 'lacks' ? 'bad' : state
  }))
  return IN_ORDER.find((one) => states.has(one)) ?? 'off'
}

/** Everybody gets the same answers from it: there is no account, and no key. */
export const isFree = ({ signIn }: Pick<AppSummary, 'signIn'>): boolean => signIn.includes('none')

export const TONES: Readonly<Record<State | SystemState, PillTone>> = {
  ready: 'good', people: 'info', waits: 'info', untested: 'info', paused: 'none', off: 'none', over: 'bad', taken_back: 'bad', problem: 'bad', lacks: 'bad', bad: 'bad',
}

export interface Card {
  app: AppSummary
  /** The actions and starts that do what somebody looks for, the best one first. */
  found: Array<Found & { kind: 'action' | 'start'; id: string }>
}
const MOST_FOUND = 3

export class Catalogue {
  private readonly search: CatalogueSearch
  private readonly byId: ReadonlyMap<string, AppSummary>
  constructor(readonly apps: readonly AppSummary[]) {
    this.search = new CatalogueSearch(apps)
    this.byId = new Map(apps.map((app) => [app.id, app]))
  }

  /** Without a text every system: first those that the area uses, then the others by their names. With one, the best first. */
  find({ text, group, inUse }: { text: string; group: Group | null; inUse: ReadonlySet<string> }): Card[] {
    if (text.trim() === '') {
      const rank = ({ id }: AppSummary): number => (inUse.has(id) ? 0 : 1)
      return this.apps.filter((app) => group === null || app.group === group).toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en')).map((app) => ({ app, found: [] }))
    }
    const cards = new Map<string, Card>()
    for (const one of this.search.find(text, { ...(group && { group }), most: Infinity })) {
      const card = cards.get(one.app) ?? { app: this.byId.get(one.app)!, found: [] }
      cards.set(one.app, card)
      if (one.kind !== 'app' && one.id !== null && card.found.length < MOST_FOUND) card.found.push({ ...one, kind: one.kind, id: one.id })
    }
    return [...cards.values()]
  }

  /** The title of an action or a start. */
  titleOf(app: string, { kind, id }: Pick<Card['found'][number], 'kind' | 'id'>, language: Language): string {
    const one = this.byId.get(app)
    return (kind === 'action' ? one?.actions : one?.starts)?.find((it) => it.id === id)?.title[language] ?? id
  }
}

/** Whether a person says yes before an action, over all packages in use that call it. Null: none does. One that only takes another one back is pressed by a person. */
export function askedBefore(uses: readonly PackageUse[], action: string): 'never' | 'sometimes' | 'always' | null {
  const asks = new Set(uses.filter(({ isActive }) => isActive).flatMap(({ calls }) => calls.filter((one) => one.part === 'actions' && one.calls?.action === action && (one.undoes === null || one.asks !== 'never')).map((one) => one.asks)))
  if (asks.size === 0) return null
  return asks.size === 1 ? [...asks][0]! : 'sometimes'
}

export const isAllowed = (allowed: readonly string[] | null, id: string): boolean => allowed === null || allowed.includes(id)
