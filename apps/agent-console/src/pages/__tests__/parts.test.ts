import { expect, test } from 'bun:test'
import { AREA_PARTS } from '@nexgile/agent-spec/parts'
import de from '../../i18n/locales/de.json'
import en from '../../i18n/locales/en.json'
import { isInNavigation, PAGES } from '../index.ts'

/** The texts of the Console and the words of the parts are in two places, and a person reads both on one page. */
test('whoever switches a part on reads the name of the page that comes with it', () => {
  // a page behind several parts belongs to none of them alone
  const pages = PAGES.flatMap(({ title, feature, isByLink }) => (typeof feature === 'string' && !isByLink ? [{ title, feature }] : []))
  expect(pages.length).toBeGreaterThan(8)
  for (const [language, texts] of Object.entries({ en, de }) as ReadonlyArray<['en' | 'de', Readonly<Record<string, string>>]>) {
    const silent = pages.filter(({ title, feature }) => !`${AREA_PARTS[feature].title[language]} ${AREA_PARTS[feature].does[language]}`.toLowerCase().includes(texts[title]!.toLowerCase()))
    expect(silent.map(({ title, feature }) => `${feature}: ${texts[title]!}`)).toEqual([])
  }
})

test('a page that only links lead to is not in the navigation, and names a page that is', () => {
  const administrator = { roles: ['administrator'], sees: [], features: PAGES.flatMap(({ feature }) => feature ?? []) } as unknown as Parameters<typeof isInNavigation>[1]
  const byLink = PAGES.filter(({ isByLink }) => isByLink)
  expect(byLink.length).toBeGreaterThan(1)
  expect(byLink.filter((page) => isInNavigation(page, administrator)).map(({ path }) => path)).toEqual([])
  const from = byLink.flatMap(({ isByLink }) => (typeof isByLink === 'string' ? [isByLink] : []))
  expect(from.filter((path) => !PAGES.some((page) => page.path === path && isInNavigation(page, administrator)))).toEqual([])
})
