/** The telephones that a request reaches, in words: a row of digits says nothing to whoever decides, its country and who has said it do. */
import { countryIn } from '@nexgile/agent-spec/content'
import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Approval } from './words.ts'

type Phone = Approval['phones'][number]

/** One line for each telephone, and one for all those of which the same is to be said: two hundred numbers of one country are one line. */
export function phonesInWords({ t, language }: Pick<Texts, 't' | 'language'>, { phones, inputFields }: Pick<Approval, 'phones' | 'inputFields'>): string[] {
  const alike = new Map<string, [Phone, ...Phone[]]>()
  for (const phone of phones) {
    const { path: _, ...same } = phone
    const those = alike.get(JSON.stringify(same))
    if (those) those.push(phone)
    else alike.set(JSON.stringify(same), [phone])
  }
  return [...alike.values()].map((those) => {
    const [{ path, country, kind, isHome, from }] = those
    const count = those.length
    const place = [...(country === null ? (kind === null ? [t('inbox.phone.unknown')] : []) : [countryIn(language, country)]), ...(kind === null ? [] : [t(`inbox.phone.kind.${kind}`)])].join(', ')
    const source = from === null ? t('inbox.phone.from.nobody', { count }) : from.by === 'system' ? (from.title === null ? t('inbox.phone.from.someSystem', { count }) : t('inbox.phone.from.system', { count, title: visible(from.title) })) : t(`inbox.phone.from.${from.by}`, { count })
    return [count === 1 ? t('inbox.phone.one', { field: visible(nameOf(wayOf(path), inputFields)), place }) : t('inbox.phone.many', { count, place }), ...(isHome && country !== null ? [t('inbox.phone.home', { count })] : []), source].join(' ')
  })
}
