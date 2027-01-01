/** EVR-5: dates, numbers and the order of lists in the language of the page. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18n from 'i18next'
import { shownCollator, shownDay, shownLocale } from '../shown-locale'

const ROOT = resolve(import.meta.dir, '../../../../..')
let before: string | undefined
const show = async (language: string) => void (i18n.isInitialized ? await i18n.changeLanguage(language) : await i18n.init({ lng: language, resources: {}, supportedLngs: false }))
/** Another test file of the same run may have set the app up with English only. */
let only: unknown
const languages = () => i18n.services.languageUtils as unknown as { supportedLngs: unknown }
beforeAll(async () => {
  before = i18n.isInitialized ? i18n.language : undefined
  if (before === undefined) await show('en')
  only = languages().supportedLngs
  languages().supportedLngs = false
})
afterAll(async () => {
  languages().supportedLngs = only
  if (before !== undefined) await show(before)
})
// `resolvedLanguage` is the language that has texts, so each one gets one.
const texts = (language: string) => i18n.addResourceBundle(language, 'translation', { a: 'a' }, true, true)

describe('the locale of a date or a number that names no language', () => {
  const day = new Date(2026, 11, 31, 16, 5)

  it('is what the code asked for while the page is English, so nothing changes there', async () => {
    await show('en')
    texts('en')
    await show('en')
    expect(shownLocale()).toBeUndefined()
    expect(shownLocale('en-US')).toBe('en-US')
    expect(day.toLocaleString(shownLocale())).toBe(day.toLocaleString())
    expect(shownDay(day, 'Dec 31', { month: 'short', day: 'numeric' })).toBe('Dec 31')
  })

  it('is the language of the page in every other language', async () => {
    texts('de')
    texts('ja')
    await show('de')
    expect(shownLocale()).toBe('de')
    expect(shownLocale('en-US')).toBe('de')
    expect((1234567.5).toLocaleString(shownLocale())).toBe('1.234.567,5')
    expect(shownDay(day, 'Dec 31', { month: 'short', day: 'numeric' })).toBe('31. Dez.')
    await show('ja')
    expect(shownDay(day, 'Dec 31', { month: 'short', day: 'numeric' })).toBe('12月31日')
  })

  it('orders names in that language, and by the same collator each time', async () => {
    await show('de')
    const order = shownCollator({ sensitivity: 'base', numeric: true })
    expect(['Zebra 10', 'Zebra 2', 'Österreich', 'Ofen', 'apfel'].sort(order.compare)).toEqual(['apfel', 'Ofen', 'Österreich', 'Zebra 2', 'Zebra 10'])
    expect(shownCollator({ sensitivity: 'base', numeric: true })).toBe(order)
    await show('en')
    expect(shownCollator({ sensitivity: 'base', numeric: true })).not.toBe(order)
  })
})

/**
 * A date without a language is written in the locale of the browser: "31.12.2026" in a Japanese page of a person with a German browser, and "12/31/2026" on a German page in an
 * American one. The pages of Specs and Studio are English as a whole; the files of an agent's own app run in a frame of their own.
 */
describe('no date and no number is written without the language of the page', () => {
  const FORMS = /\.toLocale(?:Date|Time)?String\(\s*(?:\)|undefined\b|\[\]|'default'|["']en(?:-[A-Z]{2})?["'])|new Intl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|ListFormat|Collator)\(\s*(?:\)|undefined\b|\[\]|["']en(?:-[A-Z]{2})?["'])/
  const FOLDERS: Record<string, RegExp> = {
    'packages/app-ui/src/renderer': /__tests__|\.test\.|^crafty\/|(^|\/)playground\//,
    'packages/ui/src': /__tests__|\.test\.|^artifact-app-ui\//,
    'apps/web/src': /__tests__|\.test\.|^(specs|studio|guest)\//,
  }
  /** What shows nothing: the figures ask here how many digits a currency has. */
  const KEEPS = new Set(['packages/ui/src/components/figures/answer.ts'])

  it('in the screens of Cowork, the chat, the account and the settings', () => {
    const found: string[] = []
    for (const [folder, not] of Object.entries(FOLDERS)) {
      for (const path of new Glob('**/*.{ts,tsx}').scanSync({ cwd: resolve(ROOT, folder) })) {
        const file = path.replaceAll('\\', '/')
        if (not.test(file)) continue
        readFileSync(resolve(ROOT, folder, file), 'utf-8').split('\n').forEach((line, at) => {
          if (FORMS.test(line) && !KEEPS.has(`${folder}/${file}`)) found.push(`${folder}/${file}:${at + 1}: ${line.trim().slice(0, 120)}`)
        })
      }
    }
    expect(found, 'give it shownLocale() of @nexgile/shared/i18n/shown-locale, or the language of useTranslation()').toEqual([])
  })
})
