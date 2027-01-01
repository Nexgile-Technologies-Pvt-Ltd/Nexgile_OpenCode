/**
 * Which connections stand behind one name of a package, as settings `connectionChoices.<package>_<connection>` (TOL-2, #2151). It gives no agent a new
 * right: the agent still needs the name in its identity. But it says whose account a run works with, so a choice that leads elsewhere than before, or that
 * more people and programs may use, needs a second administrator, as a connection does.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { CHOICES_KEY, type Choice, choicesOf, type ChoicesOfConnection, choicesSchema, type ConnectionChoices, placeOfChoices } from '@nexgile/agent-runtime/connection-choices'
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { ConnectionSettings } from '../connectors-part.ts'
import { type AreaFeature, WITH_CHOICES } from '../features.ts'
import { readValue, type Settings } from '../settings.ts'
import type { ActiveReleases } from './model-users.ts'

export interface AroundChoices {
  activeReleases?: ActiveReleases
  /** The access keys of the area that are not taken back. */
  keys?(areaId: string): Promise<ReadonlySet<string>>
}

/** What comes with the package or belongs to the area as a whole: there is no account to choose. */
export const NOTHING_TO_CHOOSE: ReadonlySet<string> = new Set(['documents', 'tables', 'knowledge'])

const isWider = (from: Choice['for'], to: Choice['for']): boolean =>
  from !== undefined && (to === undefined || (to.roles ?? []).some((role) => !(from.roles ?? []).includes(role)) || (to.keys ?? []).some((key) => !(from.keys ?? []).includes(key)))

const hasChoices = (area: { features: readonly AreaFeature[] } | undefined): boolean => WITH_CHOICES.some((name) => area?.features.includes(name))
/** The same one each time. */
const NONE: ConnectionChoices = {}

/** What the starts of an area choose from at this moment: nothing where the part is off, whatever the settings file says. */
export const choicesNow = ({ areas }: Pick<Settings, 'areas'>, now: { of(areaId: string, name: 'connectionChoices'): ConnectionChoices }) => (areaId: string): ConnectionChoices =>
  (hasChoices(areas.find(({ id }) => id === areaId)) ? now.of(areaId, 'connectionChoices') : NONE)

/** What the area calls a choice at this moment. Null: it has no words for it, or nobody can choose it any more. */
export function titlesOfChoice(all: ConnectionChoices, { package: name, connection, key }: { package: string; connection: string; key: string }): { nameTitle: string | null; title: string | null } {
  const those = choicesOf(all, name).get(connection)
  return { nameTitle: those?.title ?? null, title: (those && Object.hasOwn(those.choices, key) && those.choices[key]!.title) || null }
}

function allowsMore(from: ChoicesOfConnection, to: ChoicesOfConnection): SettingProblem[] {
  const before = Object.entries(from.choices)
  return Object.entries(to.choices).flatMap(([key, { connection, for: who }]) => {
    const was = Object.hasOwn(from.choices, key) ? from.choices[key]! : undefined
    if (was && was.connection !== connection) return [{ path: ['choices', key, 'connection'], message: `leads to "${connection}", and not to "${was.connection}" any more` }]
    // the same account under a new key is no way around what the old one asks for
    const narrower = was ? isWider(was.for, who) : before.some(([, one]) => one.connection === connection && isWider(one.for, who))
    return narrower ? [{ path: ['choices', key, 'for'], message: 'lets more people or programs choose it' }] : []
  })
}

export function connectionChoicesKind({ areas }: Pick<Settings, 'areas'>, { activeReleases, keys }: AroundChoices = {}): KeyedKind<ChoicesOfConnection> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  return keyedKind<ChoicesOfConnection>({
    key: CHOICES_KEY,
    isThere: (id) => hasChoices(byId.get(id)),
    console: { how: 'free' },
    second: 'looser',
    looser: allowsMore,
    remembers: true,
    // what a run has chosen stands in the run: a change is for those that begin after it
    forRuns: 'kept',
    ofFile: (id) => byId.get(id)?.connectionChoices ?? NONE,
    read: (_id, value) => readValue<ChoicesOfConnection>(choicesSchema, value),
    write: (value) => value as unknown as Json,
    needs(_id, would, now, key) {
      const own = Object.hasOwn(would, key) ? would[key] : undefined
      if (!own) return []
      const there = now('connections') as Readonly<Record<string, ConnectionSettings>>
      const kinds = new Set<string>()
      return Object.entries(own.choices).flatMap(([choice, { connection }]) => {
        const at = ['choices', choice, 'connection']
        const kind = Object.hasOwn(there, connection) ? there[connection]!.kind : undefined
        if (kind === undefined) return [{ path: at, message: 'is no connection of this area. Set it up first' }]
        if (NOTHING_TO_CHOOSE.has(kind)) return [{ path: at, message: `is of the kind ${kind}, and only a connection to a system can be chosen` }]
        const [first] = kinds.add(kind)
        return first === kind ? [] : [{ path: at, message: `is of the kind ${kind}, and the ones before it are ${first}. A package works with one kind under one name` }]
      })
    },
    async look(areaId, value, key) {
      const { package: name, connection } = placeOfChoices(key!)
      const pkg = (await activeReleases?.(areaId))?.find((release) => release.pkg.manifest.name === name)?.pkg
      const kind = pkg?.connections?.connections[connection]?.kind
      const found: SettingProblem[] = []
      if (pkg && kind === undefined) found.push({ path: [], message: `is about nothing: the active release of "${name}" has no connection "${connection}"` })
      if (kind !== undefined && NOTHING_TO_CHOOSE.has(kind)) found.push({ path: [], message: `is about nothing: "${connection}" is of the kind ${kind}, and comes with the package or belongs to the whole area` })
      const known = keys && Object.values(value.choices).some((one) => one.for?.keys) ? await keys(areaId) : null
      if (known) for (const [choice, one] of Object.entries(value.choices)) for (const [at, id] of (one.for?.keys ?? []).entries()) if (!known.has(id)) found.push({ path: ['choices', choice, 'for', 'keys', at], message: 'is no access key of this area that still counts' })
      return found
    },
  })
}

/** Why a connection cannot go or become one of another kind: the choices that lead to it. */
export function choicesThatNeed(all: ConnectionChoices, name: string): string[] {
  return Object.entries(all).flatMap(([key, { choices }]) => Object.entries(choices).flatMap(([choice, one]) => (one.connection === name ? [`"${choice}" of "${placeOfChoices(key).connection}" in the package "${placeOfChoices(key).package}"`] : [])))
}
