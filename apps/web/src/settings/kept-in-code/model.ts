/**
 * CLI-10: the settings that somebody keeps in code (docs/cloud/settings-api.md, "Kept in code"), as the pages say it: which token wrote them and when. What a
 * person said about them ("Change anyway") holds until the page is loaded anew or the token writes the setting again.
 */
import type { ManagedSetting, SettingsKind } from '@nexgile/platform-client'
import { builtInOn } from '@nexgile/shared/i18n/built-in'
import { statusOf } from '../../shell/errors'
import { spaceWording } from '../../shell/space-wording'

export const SETTINGS_API_FLAG = 'cloud.settings_api'
/** So often a page asks again: a token writes while the page is open. */
export const KEPT_REFRESH_MS = 60_000
/** So many kinds of settings are listed before "Show all". */
export const KINDS_SHOWN = 4
/** So many names of one kind are listed before "and 12 more". */
export const NAMES_SHOWN = 3

/** The settings of one kind, which a page names with one line. */
export interface KeptKind {
  kind: string
  title: string
  names: string[]
  items: ManagedSetting[]
}

/** What one token keeps, with the time at which it last wrote any of it. */
export interface KeptGroup {
  token: { id: string; name: string }
  at: string
  mayChange: boolean
  kinds: KeptKind[]
}

/** The titles and reasons come from the platform in English. A page shows them in its language, and in a personal space, which is no organisation, in their wording for one (ADR 0014). */
export const titleIn = (title: string, personal: boolean, i18n: Parameters<typeof builtInOn>[0]): string => builtInOn(i18n, title, spaceWording({ personal }))

/** What the card of a page is about: all of it, or, where the page shows its settings in several places, only these kinds. */
export const onlyOf = (items: readonly ManagedSetting[], kinds: readonly SettingsKind[] | undefined): readonly ManagedSetting[] => (kinds ? items.filter(({ kind }) => kinds.includes(kind)) : items)

/**
 * Takes the mark of each away, one after the other. `gone` holds those that went, also when a later one is refused: of hundreds the platform may take only the
 * first at once, and the next press goes on with the others.
 */
export async function forgetEach(items: readonly ManagedSetting[], gone: Set<ManagedSetting>, unmark: (item: ManagedSetting) => Promise<unknown>): Promise<void> {
  for (const item of items) {
    if (gone.has(item)) continue
    try {
      await unmark(item)
    } catch (error) {
      // somebody else, or the code itself, was first
      if (statusOf(error) !== 404) throw error
    }
    gone.add(item)
  }
}

/** One group for each token, the one that wrote last first; in it the kinds in the order of the platform, and the names in the order of a person's language. */
export function groupsOf(items: readonly ManagedSetting[], locale: string): KeptGroup[] {
  const groups = new Map<string, KeptGroup>()
  for (const item of items) {
    const { token, at } = item.mark
    const group = groups.get(token.id) ?? { token, at, mayChange: false, kinds: [] }
    groups.set(token.id, group)
    if (at > group.at) group.at = at
    if (item.mayChange) group.mayChange = true
    let kind = group.kinds.find((k) => k.kind === item.kind)
    if (!kind) group.kinds.push((kind = { kind: item.kind, title: item.title, names: [], items: [] }))
    kind.items.push(item)
    if (item.name !== null) kind.names.push(item.name)
  }
  for (const { kinds } of groups.values()) for (const { names } of kinds) names.sort((a, b) => a.localeCompare(b, locale, { numeric: true }))
  return [...groups.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
}

/** What a person said they change anyway. The time is part of it: what the token wrote since is asked about again. */
const agreed = new Set<string>()
const listeners = new Set<() => void>()
let version = 0
const keyOf = (orgId: string, { kind, id, mark }: ManagedSetting) => `${orgId}/${kind}/${id}/${mark.at}`

export const isAgreed = (orgId: string, item: ManagedSetting): boolean => agreed.has(keyOf(orgId, item))
export function agree(orgId: string, items: readonly ManagedSetting[]): void {
  for (const item of items) agreed.add(keyOf(orgId, item))
  version += 1
  for (const listener of listeners) listener()
}
/** For `useSyncExternalStore`: another number after each `agree`. */
export const agreements = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  version: () => version,
}
