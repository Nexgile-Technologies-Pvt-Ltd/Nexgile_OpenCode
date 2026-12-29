import { expect, test } from 'bun:test'
import de from '../../i18n/locales/de.json'
import en from '../../i18n/locales/en.json'
import { PAGES } from '../index.ts'

/** What the overview of an area says about a part that is switched on: `part.sealedBox` and `part.sealedBox.does`. */
const wordsOf = (texts: Readonly<Record<string, string>>, part: string): string => {
  const key = `part.${part.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())}`
  return `${texts[key]!} ${texts[`${key}.does`]!}`
}

test('whoever switches a part on reads the name of the page that comes with it', () => {
  // a page behind several parts belongs to none of them alone
  const pages = PAGES.flatMap(({ title, feature, isByLink }) => (typeof feature === 'string' && !isByLink ? [{ title, feature }] : []))
  expect(pages.length).toBeGreaterThan(8)
  for (const texts of [en, de] as ReadonlyArray<Readonly<Record<string, string>>>) {
    const silent = pages.filter(({ title, feature }) => !wordsOf(texts, feature).toLowerCase().includes(texts[title]!.toLowerCase()))
    expect(silent.map(({ title, feature }) => `${feature}: ${texts[title]!}`)).toEqual([])
  }
})
