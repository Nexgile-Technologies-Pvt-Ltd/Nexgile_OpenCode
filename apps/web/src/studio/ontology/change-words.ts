import { lateCode } from '../../shell/late-code'
import type { MapEntry, MapKey } from './map-entry'
import { needsPointCode, pointCode } from './point-code'

/** What says how two contents of an entry differ. It reads both as the files of a package, and brings all that a package can hold with it. Most entries that somebody opens count as they are. */
export const changeWords = lateCode(() => import('./entry-changes'))

/** The table of a variant, which reads its rule as a file of a package. */
export const variantCode = lateCode(() => import('./VariantTable'))

/** Whether the page of this entry says how it differs from what counts today. */
export const hasChanges = ({ approved, proposals }: Pick<MapEntry, 'approved' | 'proposals'>): boolean => (approved?.changes.length ?? 0) > 0 || proposals.length > 0

/** An entry is there together with what it needs of both: nobody decides about a change that the page does not say yet. */
export const withItsCode = <Entry extends MapEntry>(get: (key: MapKey) => Promise<Entry>) => async (key: MapKey): Promise<Entry> => {
  const [entry] = await Promise.all([get(key), key.kind === 'variant' && variantCode.ask()])
  await Promise.all([hasChanges(entry) && changeWords.ask(), needsPointCode(entry) && pointCode.ask()])
  return entry
}
