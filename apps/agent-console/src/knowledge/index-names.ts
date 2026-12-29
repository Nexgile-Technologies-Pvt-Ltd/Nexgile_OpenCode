/** What the pages call the stores of a company and an index in one of them (KBS-7). The form has its own words (`index-form.ts`), and comes only when somebody opens it. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'

export type IndexNow = Answer<'knowledge_bases.index'>
export type Store = IndexNow['stores'][number]

/** `Key or managed identity`: how somebody can sign in to a store, below its name. */
export function signInText({ t, language }: Pick<Texts, 't' | 'language'>, { store, signIn }: Store): string {
  const ways = signIn.filter(({ way }) => way !== 'none').map(({ way }) => t(`bases.index.short.${way as 'key'}`))
  const all = new Intl.ListFormat(language, { type: 'disjunction' }).format(ways)
  const said = `${all.charAt(0).toLocaleUpperCase(language)}${all.slice(1)}`
  return store === 'neptune' || store === 'neptune-analytics' ? t('bases.index.forFacts', { ways: said }) : said
}
