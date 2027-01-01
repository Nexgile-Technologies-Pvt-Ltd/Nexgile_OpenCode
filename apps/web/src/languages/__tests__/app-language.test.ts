/** EVR-5: in which language a page is (`app-language.ts`), and that a language is shown only with its texts (`showLanguage`). */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import i18next, { type i18n as I18n } from 'i18next'
import type { AppLanguage } from '@nexgile/shared/i18n/app-languages'
import { loadSettingsStrings, resetAppStrings, showLanguage, type LanguagesSource } from '../../app-strings'
import { ENGLISH_PAGES, orgSettingsRegistry } from '../../settings/registry'
import '../../settings/pages'
import { isInEnglish } from '../AppLanguage'
import { asksForOffer, languageFor, type Reader } from '../app-language'
import { shareTranslated } from '../share-translated'

const languages = (mine: AppLanguage | null, orgs: Record<string, AppLanguage | null> = { a: null }) => ({ mine, browser: null, orgs })
const reader = (over: Partial<Reader> = {}): Reader => ({ person: { languages: languages(null), currentOrgId: 'a' }, orgId: 'a', english: false, offered: false, ...over })

describe('the language of a page', () => {
  test('is what the person chose, then the standard of the organisation, then the browser\'s, then English', () => {
    const page = (mine: AppLanguage | null, standard: AppLanguage | null, browser: AppLanguage | null) => languageFor(reader({ person: { languages: languages(mine, { a: standard }), currentOrgId: 'a' } }), browser, null)
    expect(page('ja', 'de', 'fr')).toEqual({ page: 'ja', kept: 'ja' })
    expect(page('en', 'de', 'fr')).toEqual({ page: 'en', kept: 'en' })
    expect(page(null, 'de', 'fr')).toEqual({ page: 'de', kept: 'de' })
    expect(page(null, 'en', 'fr')).toEqual({ page: 'en', kept: 'en' })
    expect(page(null, null, 'fr')).toEqual({ page: 'fr', kept: 'fr' })
    expect(page(null, null, null)).toEqual({ page: 'en', kept: 'en' })
  })
  test('is English while the switch is off for them, whatever the browser says and whatever was kept', () => {
    expect(languageFor(reader({ person: { currentOrgId: 'a' } }), 'de', 'de')).toEqual({ page: 'en', kept: 'en' })
    // on for one organisation, not for the one whose page it is
    expect(languageFor(reader({ person: { languages: languages('de', { b: null }), currentOrgId: 'b' } }), 'de', 'de')).toEqual({ page: 'en', kept: 'en' })
  })
  test('of an organisation has the standard of that one, and the account has that of the current one', () => {
    const person = { languages: languages(null, { a: 'de', b: 'fr' }), currentOrgId: 'a' }
    expect(languageFor(reader({ person, orgId: 'b' }), null, null)?.page).toBe('fr')
    expect(languageFor(reader({ person, orgId: undefined }), null, null)?.page).toBe('de')
    expect(languageFor(reader({ person: { ...person, currentOrgId: null }, orgId: undefined }), 'it', null)?.page).toBe('it')
  })
  test('of Specs and Studio is English, and the next page is in the person\'s language again', () => {
    expect(languageFor(reader({ person: { languages: languages('de'), currentOrgId: 'a' }, english: true }), null, null)).toEqual({ page: 'en', kept: 'de' })
  })
  test('is left alone until the platform has answered', () => { expect(languageFor(reader({ person: undefined }), 'de', 'de')).toBeNull() })
  test('before the sign-in is that of the last page here, else the browser\'s only where the platform offers it', () => {
    expect(languageFor(reader({ person: null }), 'fr', 'de')).toEqual({ page: 'de' })
    expect(languageFor(reader({ person: null }), 'fr', null)).toEqual({ page: 'en' })
    expect(languageFor(reader({ person: null, offered: true }), 'fr', null)).toEqual({ page: 'fr' })
  })

  test('asks what is offered on a page that somebody opens from a link before any sign-in, and never for English', () => {
    const out = { isOut: true, offered: false, route: 'invite' }
    expect(asksForOffer(out, 'de', null)).toBe(true)
    expect(asksForOffer(out, 'en', null)).toBe(false)
    expect(asksForOffer(out, null, null)).toBe(false)
    // the last page in this browser said it, the sign-in asks by itself, and it is asked once
    expect(asksForOffer(out, 'de', 'fr')).toBe(false)
    expect(asksForOffer({ ...out, route: 'signIn' }, 'de', null)).toBe(false)
    expect(asksForOffer({ ...out, offered: true }, 'de', null)).toBe(false)
    expect(asksForOffer({ ...out, isOut: false }, 'de', null)).toBe(false)
  })
})

describe('the pages of Specs and Studio', () => {
  test('are in English as a whole, with the settings that are made of their parts', () => {
    const page = (name: string, params: Record<string, string> = {}) => ({ name, params }) as never
    expect(isInEnglish(page('specs'), 'specs')).toBe(true)
    expect(isInEnglish(page('studio'), 'studio')).toBe(true)
    expect(isInEnglish(page('home'), undefined)).toBe(false)
    // known before the pages are loaded: the language of the page that somebody opens from a link is chosen earlier
    expect(ENGLISH_PAGES.size).toBeGreaterThan(0)
    for (const id of ENGLISH_PAGES) {
      expect(orgSettingsRegistry.page(id)?.id).toBe(id)
      expect(isInEnglish(page('orgSettings', { page: id }), undefined), id).toBe(true)
    }
    expect(readFileSync(join(import.meta.dir, '../AppLanguage.tsx'), 'utf8')).not.toContain('orgSettingsRegistry')
    // the build gives the parts of Specs and Studio no other language, so a page that is made of them may not ask for one
    const made = readFileSync(join(import.meta.dir, '../../settings/pages/index.ts'), 'utf8').split('\n').filter((line) => /load: with(?:Specs|Studio)Strings\(/.test(line)).map((line) => /id: '([^']+)'/.exec(line)![1]!)
    expect([...ENGLISH_PAGES].sort()).toEqual(made.sort())
    for (const id of ['languages', 'general', 'members', 'audit', 'gone']) expect(isInEnglish(page('orgSettings', { page: id }), undefined), id).toBe(false)
  })
})

describe('showing a language', () => {
  afterEach(() => resetAppStrings())
  const app = async (): Promise<I18n> => {
    const instance = i18next.createInstance()
    await instance.init({ resources: { en: { translation: { title: 'Title', only: 'Only English' } } }, lng: 'en', fallbackLng: 'en', supportedLngs: false, load: 'currentOnly' })
    return instance
  }
  function source(texts: Record<string, Record<string, Record<string, string>>>, fails: () => boolean = () => false) {
    const asked: string[] = []
    const make: LanguagesSource = () => Promise.resolve({
      default: Object.fromEntries(Object.entries(texts).map(([code, parts]) => [code, Object.fromEntries(['shell', 'app', 'cowork', 'map', 'settings', 'dates'].map((part) => [part, () => {
        asked.push(`${code}/${part}`)
        return fails() ? Promise.reject(new Error('offline')) : Promise.resolve(part === 'dates' ? undefined : { default: parts[part] ?? {} })
      }]))])),
    })
    return { asked, make }
  }

  test('loads its texts once, shows them, and English where one is missing', async () => {
    const i18n = await app()
    const { asked, make } = source({ de: { shell: { title: 'Titel' } } })
    expect(await showLanguage(i18n, 'de', make)).toBe(true)
    expect([i18n.t('title'), i18n.t('only'), i18n.resolvedLanguage]).toEqual(['Titel', 'Only English', 'de'])
    expect(await showLanguage(i18n, 'en', make)).toBe(true)
    expect(i18n.t('title')).toBe('Title')
    expect(await showLanguage(i18n, 'de', make)).toBe(true)
    expect(asked).toEqual(['de/shell', 'de/dates'])
  })
  test('that does not load changes nothing, and works the next time', async () => {
    const i18n = await app()
    let isOffline = true
    const { make } = source({ de: { shell: { title: 'Titel' } } }, () => isOffline)
    expect(await showLanguage(i18n, 'de', make)).toBe(false)
    expect([i18n.language, i18n.t('title')]).toEqual(['en', 'Title'])
    isOffline = false
    expect(await showLanguage(i18n, 'de', make)).toBe(true)
    expect(i18n.t('title')).toBe('Titel')
  })
  test('is the last one that was asked for, also when the first one comes later', async () => {
    const i18n = await app()
    let come = () => {}
    const slow = new Promise<void>((resolve) => { come = resolve })
    const make: LanguagesSource = () => Promise.resolve({ default: { de: { shell: async () => { await slow; return { default: { title: 'Titel' } } } }, fr: { shell: () => Promise.resolve({ default: { title: 'Titre' } }) } } })
    const first = showLanguage(i18n, 'de', make)
    expect(await showLanguage(i18n, 'fr', make)).toBe(true)
    come()
    expect(await first).toBe(false)
    expect([i18n.language, i18n.t('title')]).toEqual(['fr', 'Titre'])
  })
  test('gives a page that opens later its texts with the English ones, and one that is open already with the change', async () => {
    const i18n = await app()
    const { asked, make } = source({ de: { shell: {}, settings: { 'settings.title': 'Einstellungen' } }, fr: { shell: {}, settings: { 'settings.title': 'Réglages' } } })
    await showLanguage(i18n, 'de', make)
    await loadSettingsStrings(i18n, () => Promise.resolve({ default: { 'settings.title': 'Settings' } }))
    expect(i18n.t('settings.title')).toBe('Einstellungen')
    await showLanguage(i18n, 'fr', make)
    expect(i18n.t('settings.title')).toBe('Réglages')
    expect(asked).toContain('fr/settings')
  })
  test('opens a page in English when its part of the language does not load', async () => {
    const i18n = await app()
    const { make } = source({ de: { shell: {} } })
    await showLanguage(i18n, 'de', make)
    const broken: LanguagesSource = () => Promise.resolve({ default: { de: { shell: () => Promise.resolve({ default: {} }), settings: () => Promise.reject(new Error('offline')) } } })
    await showLanguage(i18n, 'de', broken)
    await loadSettingsStrings(i18n, () => Promise.resolve({ default: { 'settings.title': 'Settings' } }))
    expect(i18n.t('settings.title')).toBe('Settings')
  })
})

test('a share is never 100% while a text is missing', () => {
  expect(shareTranslated({ texts: 24953, translated: 24952 }, 'en')).toBe('99.9%')
  expect(shareTranslated({ texts: 10, translated: 10 }, 'en')).toBe('100%')
  expect(shareTranslated({ texts: 0, translated: 0 }, 'en')).toBe('0%')
  expect(shareTranslated({ texts: 8, translated: 7 }, 'de')).toBe('87,5\u00a0%')
})
