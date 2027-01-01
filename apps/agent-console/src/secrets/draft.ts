/** What somebody has written about a secret in a form, and what is wrong with it. */
import type { CallInput } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { purposesOf, type Use, useOf } from './keys.ts'
import { isShortName, shortNameOf } from './short-name.ts'
import type { OneSecret, PlaceKind } from './words.ts'

export interface Draft {
  title: string
  /** Null: the one that is made out of the title. */
  name: string | null
  about: string
  owner: string
  place: PlaceKind
  /** What it is called there. */
  reference: string
  renewBy: string
  /** What a key is for. Empty: a place signs in with it. */
  use: Use
}
export const EMPTY: Draft = { title: '', name: null, about: '', owner: '', place: 'stored', reference: '', renewBy: '', use: '' }

export const draftOf = ({ title, name, about, owner, place, renewBy, purposes }: Pick<OneSecret, 'title' | 'name' | 'about' | 'owner' | 'place' | 'renewBy' | 'purposes'>): Draft => ({
  title: title ?? '', name, about: about ?? '', owner: owner ?? '', place: place?.kind ?? 'stored', reference: place?.reference ?? '', renewBy: renewBy ?? '',
  use: useOf(purposes),
})

export const nameOfDraft = ({ name, title }: Draft): string => name?.trim() ?? shortNameOf(title)

/** By the field. `today`: of the area. `before`: a day that stands there already may be over. */
export function problemsOf(t: Texts['t'], draft: Draft, { today, before = '', isNew }: { today: string; before?: string; isNew: boolean }): Map<string, string> {
  const problems = new Map<string, string>()
  if (isNew && draft.title.trim() === '') problems.set('title', t('secrets.name.missing'))
  else if (isNew && !isShortName(nameOfDraft(draft))) problems.set('name', t(nameOfDraft(draft) === '' ? 'secrets.shortName.none' : 'secrets.shortName.wrong'))
  if (draft.place !== 'stored' && draft.reference.trim() === '') problems.set('reference', t('secrets.reference.missing'))
  if (draft.renewBy !== '' && draft.renewBy !== before && draft.renewBy <= today) problems.set('renewBy', t('secrets.day.past'))
  return problems
}

type Body = Omit<CallInput<'secrets.make'>['body'], 'name' | 'value' | 'newKey' | 'reason'>
export const aboutOf = ({ title, about, owner, place, reference, renewBy, use }: Draft): Body => ({
  ...(title.trim() !== '' && { title: title.trim() }),
  ...(about.trim() !== '' && { about: about.trim() }),
  ...(owner !== '' && { owner }),
  ...(renewBy !== '' && { renewBy }),
  ...(use !== '' && { purposes: purposesOf(use)! }),
  place: (place === 'stored' ? 'stored' : { [place]: reference.trim() }) as Body['place'] & {},
})
