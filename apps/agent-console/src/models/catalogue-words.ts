/** What the catalogue of models says, in the words of the reader. */
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { dayIn } from '../ui/time.ts'
import type { Can, Catalogue, ModelOfCatalogue, ShownPrice } from './catalogue.ts'
import { amountsOf, dollarsIn, namesIn } from './words.ts'

/** `98 %`. Whoever had one wrong answer never reads 100 %. */
export const rightIn = (language: Texts['language'], { right, tests }: { right: number; tests: number }): string =>
  new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'percent' }).format(tests === 0 ? 0 : Math.floor((right * 100) / tests) / 100)

/** `3.00 / 15.00`. */
export function pairOf(texts: Texts, price: ShownPrice['price']): string {
  if (!price) return texts.t('models.choose.noPrice')
  const { input, output } = amountsOf(texts, price)
  return `${input} / ${output}`
}
export const perPictureText = (texts: Texts, price: string): string => texts.t('models.choose.perPicture', { price: dollarsIn(texts.language, price) })

export const pricesText = (texts: Texts, prices: readonly ShownPrice[]): string[] =>
  prices.map(({ price, roles }) => (roles.length === 0 ? pairOf(texts, price) : texts.t('models.choose.price.in', { price: pairOf(texts, price), roles: namesIn(texts, roles) })))

type Known = NonNullable<ModelOfCatalogue[Can]>
/** When somebody has read what the list says of it. */
export const listDayOf = ({ source }: Pick<ModelOfCatalogue, 'source'>, { list }: Pick<Catalogue, 'list'>): string => source?.day ?? list.day
/** `Yes (your last test)`. `day`: when somebody has read the list. */
export function knownText({ t, language }: Texts, known: Known | null, day: string): string {
  if (!known) return t('models.choose.notKnown')
  return `${t(known.yes ? 'models.choose.yes' : 'models.choose.no')} (${known.from === 'list' ? t('models.choose.from.list', { day: dayIn(language, day) }) : t(`models.choose.from.${known.from}`)})`
}

/** `Ends on 14 Jan 2027`. */
export const endText = ({ t, language }: Texts, { day, isFixed, state }: NonNullable<ModelOfCatalogue['ends']>): string =>
  t(!isFixed ? 'models.choose.ends.atLeast' : `models.choose.ends.${state}`, { day: dayIn(language, day) })

/** Every place that it has in a role: `main`, `small, steps in`. */
export const rolesText = ({ t, language }: Texts, usedIn: ModelOfCatalogue['usedIn']): string =>
  new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE').format(usedIn.map(({ role, as }) => t(`models.choose.as.${as}`, { role: visible(role) })))

export const labelsIn = (texts: Texts, labels: readonly string[]): string => (labels.length === 0 ? texts.t('models.choose.of.labels.none') : namesIn(texts, labels))

/** The roles that it has now. Without one, those that it had before. */
export function worksIn(texts: Texts, { usedIn, before }: Pick<ModelOfCatalogue, 'usedIn' | 'before'>): string {
  if (usedIn.length > 0) return rolesText(texts, usedIn)
  return before ? texts.t('models.choose.of.roles.before', { roles: namesIn(texts, before.roles) }) : texts.t('models.choose.of.roles.none')
}
