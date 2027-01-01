/** What an administrator writes to connect a place outside of the network: the setting `outsidePlaces.<place>` (docs/agents/outside-places.md). */
import type { KeyDraft } from '../files/reader/WhereKey.tsx'
import type { TextKey } from '../i18n/index.ts'
import type { Place } from './where.ts'

type Uses = NonNullable<Place['now']>['uses']
export const USES = ['first', 'steps_in'] as const satisfies readonly Uses[]
/** As many as the Runtime takes when nobody says a number, and the most that it takes at all. */
const AT_ONCE: Readonly<Record<Place['id'], string>> = { e2b: '8', browserbase: '3' }
export const MOST_AT_ONCE = 100

export interface PlaceDraft extends KeyDraft {
  template: string
  project: string
  region: string
  uses: Uses
  atOnce: string
  /** Empty: the public one. */
  address: string
  isAgreed: boolean
}
export type PlaceField = 'key' | 'template' | 'region' | 'atOnce' | 'agreed'

export const placeDraft = ({ id, address, now }: Place): PlaceDraft => ({
  keyIn: now?.key.in ?? null, keyAt: now?.key.at ?? '', template: now?.template ?? '', project: now?.project ?? '', region: now?.region ?? '',
  uses: now?.uses ?? (id === 'e2b' ? 'first' : 'steps_in'), atOnce: now ? String(now.atOnce) : AT_ONCE[id], address: now && now.address !== address ? now.address : '', isAgreed: false,
})

/** What has to be there before anything is sent. What the Runtime does not take of the rest, it says itself. */
export function missingIn({ id, regions }: Place, { keyIn, keyAt, template, region, atOnce, isAgreed }: PlaceDraft): Map<PlaceField, TextKey> {
  const missing = new Map<PlaceField, TextKey>()
  if (keyIn === null || keyAt.trim() === '') missing.set('key', keyIn === null || keyIn === 'named' ? 'reads.key.missing' : 'reads.key.place.missing')
  if (id === 'e2b' && template.trim() === '') missing.set('template', 'places.template.missing')
  if (regions.length > 0 && region === '') missing.set('region', 'places.region.missing')
  if (!/^\d{1,3}$/.test(atOnce.trim()) || Number(atOnce) < 1 || Number(atOnce) > MOST_AT_ONCE) missing.set('atOnce', 'places.atOnce.wrong')
  if (!isAgreed) missing.set('agreed', 'places.yes.missing')
  return missing
}

/** As the setting has it. */
export const placeValue = ({ id }: Pick<Place, 'id'>, { keyIn, keyAt, template, project, region, uses, atOnce, address }: PlaceDraft): Record<string, unknown> => ({
  ...(address.trim() !== '' && { address: address.trim() }),
  key: { [keyIn!]: keyAt.trim() },
  ...(id === 'e2b' ? { template: template.trim() } : { ...(project.trim() !== '' && { project: project.trim() }), region }),
  uses,
  atOnce: Number(atOnce),
  leavesTheNetwork: true,
})
