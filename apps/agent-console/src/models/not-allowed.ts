/** What the rules of the organisation say against a model or a connection (SAF-1, BLD-1): each reason in a sentence. */
import type { Texts } from '../i18n/index.ts'
import type { ModelOfCatalogue } from './catalogue.ts'
import { makersIn, placesIn } from './goes-to.ts'
import { namesIn } from './words.ts'

type NotAllowed = NonNullable<ModelOfCatalogue['notAllowed']>

/** `role`: it has one, and no agent gets an answer. `choose`: somebody looks for one. */
export function notAllowedText(texts: Texts, { labels, makers, places }: NotAllowed, where: 'role' | 'choose'): string {
  const { t } = texts
  const said = [
    ...(makers.length > 0 ? [t('models.notAllowed.makers', { names: makersIn(texts, makers) })] : []),
    ...(places.length > 0 ? [t('models.notAllowed.places', { places: placesIn(texts, places) })] : []),
  ]
  if (labels.length > 0) said.push(where === 'role' ? t('models.notAllowed.labels', { labels: namesIn(texts, labels), count: labels.length }) : t('models.notAllowed.choose.labels', { labels: namesIn(texts, labels) }))
  else if (said.length === 0) said.push(t(where === 'role' ? 'models.notAllowed' : 'models.notAllowed.choose.why'))
  else said.push(t(where === 'role' ? 'models.notAllowed.nobody' : 'models.notAllowed.choose.nobody'))
  return said.join(' ')
}
