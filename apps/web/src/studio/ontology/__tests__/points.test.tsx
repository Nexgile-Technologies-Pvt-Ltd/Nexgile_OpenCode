/** What the programs write beside a draft, read in another language (without a browser). Each of their sentences: packages/shared/src/databases/__tests__/point-words.test.ts. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioMapPoint } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import de from '@nexgile/shared/i18n/locales/de.json'
import { Points } from '../EntryView'
import { withItsCode } from '../change-words'
import type { MapEntry } from '../map-entry'
import { needsPointCode, pointCode } from '../point-code'

setupI18n()
/** The app adds its languages while it runs (`app-strings.ts`). Here they are let in for these tests alone. */
const languages = i18n.services.languageUtils as unknown as { supportedLngs: unknown }
const before = languages.supportedLngs
beforeAll(async () => { languages.supportedLngs = false; i18n.addResourceBundle('de', 'translation', de); await i18n.changeLanguage('de') })
afterAll(async () => { await i18n.changeLanguage('en'); i18n.removeResourceBundle('de', 'translation'); languages.supportedLngs = before })
const words = de as Record<string, string>
const point = (over: Partial<StudioMapPoint>) => ({ kind: 'guess', code: 'guessed_number', field: 'formula', risk: 'high', text: 'Is this what your company means by "Umsatz"?', value: 'sum(amount)', reason: 'It was worked out, and not compared: nobody counts it anywhere yet.', ...over }) as StudioMapPoint
const html = (points: StudioMapPoint[]) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><Points points={points} entry={{ kind: 'number' }} /></I18nextProvider>)
const entry = (open: StudioMapPoint[]) => ({ kind: 'number', id: 'umsatz', approved: null, proposals: [], open }) as unknown as MapEntry

test('what knows the sentences comes with an entry that has some of them, and only for whoever does not read English', async () => {
  expect([needsPointCode(entry([point({})])), needsPointCode(entry([]))]).toEqual([true, false])
  await i18n.changeLanguage('en')
  expect(needsPointCode(entry([point({})]))).toBe(false)
  await i18n.changeLanguage('de')
  await withItsCode(async () => entry([point({})]))({ kind: 'number', id: 'umsatz' })
  expect(pointCode.now).not.toBeNull()
})

test('a question and its reason are read in the language of the app, and what somebody wrote as it is', async () => {
  await pointCode.ask()
  const shown = html([point({}), point({ kind: 'question', text: 'Zählt ein Storno hier mit?', reason: undefined, value: undefined })])
  expect(shown).toContain(words['studio.map.says.meansThis']!.replace('{{title}}', 'Umsatz'))
  expect(shown).toContain(words['studio.map.says.notCompared']!)
  expect(shown).toContain('Zählt ein Storno hier mit?')
  expect(shown).not.toContain('your company')
})
