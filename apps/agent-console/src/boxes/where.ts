/** What the page says about where code and browsers of an area run now, from the answer of the Runtime (APP-4, docs/agents/outside-places.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import type { PillTone } from '../ui/Pill.tsx'

export type Where = Answer<'outside_places.get'>
export type Place = Where['places'][number]
export type Own = NonNullable<Where['code']>
export type Runs = Place['runs']

/** What a place does for this area now. `forbidden`: nobody can connect it. `broken`: it is there and takes nothing, and somebody says why. */
export type Does = 'used' | 'first' | 'stepsIn' | 'off' | 'forbidden' | 'broken' | 'silent' | 'none'
export const TONES: Readonly<Record<Does, PillTone>> = { used: 'good', first: 'good', stepsIn: 'info', off: 'none', forbidden: 'none', broken: 'bad', silent: 'bad', none: 'none' }

/** The place outside that takes work for this area now. One that is forbidden since takes none, whatever its setting says. */
export const inUse = (places: readonly Place[]): Place | null => places.find(({ now, forbiddenBy }) => now !== null && forbiddenBy === null) ?? null

export function ownDoes({ is }: Own, places: readonly Place[]): Does {
  if (is !== 'works') return is === 'off' ? 'broken' : is
  const there = inUse(places)
  return there === null ? 'used' : there.now!.uses === 'first' ? 'stepsIn' : 'first'
}
export function placeDoes({ now, forbiddenBy }: Place, own: Own | null): Does {
  if (forbiddenBy !== null) return 'forbidden'
  if (now === null) return 'off'
  if (now.state?.works === false) return 'broken'
  // without an own service nothing else is there to step in for
  return own === null || own.is === 'none' ? 'used' : now.uses === 'first' ? 'first' : 'stepsIn'
}

export const DOES: Readonly<Record<Does, TextKey>> = {
  used: 'places.does.used', first: 'places.does.first', stepsIn: 'places.does.stepsIn', off: 'places.does.off', forbidden: 'places.does.forbidden', broken: 'places.does.broken', silent: 'places.does.silent', none: 'places.does.none',
}
export const LEAVES: Readonly<Record<Place['leaves'], TextKey>> = { code_and_files: 'places.leaves.code_and_files', pages_and_pictures: 'places.leaves.pages_and_pictures' }
