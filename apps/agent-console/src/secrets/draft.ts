/** What somebody has written about a secret in a form, and what is wrong with it. */
import type { CallInput } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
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
}
export const EMPTY: Draft = { title: '', name: null, about: '', owner: '', place: 'stored', reference: '', renewBy: '' }

export const draftOf = ({ title, name, about, owner, place, renewBy }: Pick<OneSecret, 'title' | 'name' | 'about' | 'owner' | 'place' | 'renewBy'>): Draft => ({
  title: title ?? '', name, about: about ?? '', owner: owner ?? '', place: place?.kind ?? 'stored', reference: place?.reference ?? '', renewBy: renewBy ?? '',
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

type Body = Omit<CallInput<'secrets.make'>['body'], 'name' | 'value' | 'reason'>
export const aboutOf = ({ title, about, owner, place, reference, renewBy }: Draft): Body => ({
  ...(title.trim() !== '' && { title: title.trim() }),
  ...(about.trim() !== '' && { about: about.trim() }),
  ...(owner !== '' && { owner }),
  ...(renewBy !== '' && { renewBy }),
  place: (place === 'stored' ? 'stored' : { [place]: reference.trim() }) as Body['place'] & {},
})
