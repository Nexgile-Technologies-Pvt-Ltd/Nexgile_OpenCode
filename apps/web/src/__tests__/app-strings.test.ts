/**
 * The shared app's and the Specs area's strings, which the web build keeps out of the shell's locale chunk (WEB-12,
 * build/locale-split.ts): loaded once before the app mounts or with the area's page, and loaded by a key the shell asks for and does not have.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import i18next, { type i18n as I18n } from 'i18next'
import { appStringsOptions, loadAppStrings, loadCoworkStrings, loadSettingsStrings, loadSpecsStrings, loadStudioStrings, resetAppStrings, withCoworkStrings, withSettingsStrings, withSpecsStrings, type AppStringsSource } from '../app-strings'

const SHELL = { 'web.title': 'The shell' }
const SPECS = { 'specs.home.title': 'Specs' }
const STUDIO = { 'studio.home.title': 'Studio' }
const SECURITY = { 'web.security.title': 'Security' }
const SETTINGS = { 'web.settings.title': 'Settings' }
const APP = { 'chat.send': 'Send', 'chat.files_one': '{{count}} file', 'chat.files_other': '{{count}} files' }

function counted(messages: Record<string, string>): { source: AppStringsSource; calls: () => number } {
  let calls = 0
  return {
    source: () => {
      calls++
      return Promise.resolve({ default: messages })
    },
    calls: () => calls,
  }
}

async function shellI18n(options: Parameters<I18n['init']>[0] = {}): Promise<I18n> {
  const instance = i18next.createInstance()
  // A copy: i18next adds strings into the object it is given
  await instance.init({ resources: { en: { translation: { ...SHELL } } }, lng: 'en', fallbackLng: 'en', ...options })
  return instance
}

afterEach(() => resetAppStrings())

describe('loadAppStrings', () => {
  test('adds the app\'s strings to the shell\'s, once', async () => {
    const i18n = await shellI18n()
    const { source, calls } = counted(APP)
    expect(i18n.t('chat.send')).toBe('chat.send')
    await Promise.all([loadAppStrings(i18n, source), loadAppStrings(i18n, source)])
    await loadAppStrings(i18n, source)
    expect(calls()).toBe(1)
    expect(i18n.t('chat.send')).toBe('Send')
    expect(i18n.t('chat.files', { count: 2 })).toBe('2 files')
    expect(i18n.t('web.title')).toBe('The shell')
  })

  test('a failed load is tried again on the next call', async () => {
    const i18n = await shellI18n()
    let fail = true
    const source: AppStringsSource = () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve({ default: APP }))
    expect(await loadAppStrings(i18n, source).then(() => 'loaded', () => 'failed')).toBe('failed')
    fail = false
    await loadAppStrings(i18n, source)
    expect(i18n.t('chat.send')).toBe('Send')
  })

  test('the Specs area\'s strings are a set of their own, and what the shell has stays', async () => {
    const i18n = await shellI18n()
    const specs = counted({ ...SPECS, 'web.title': 'Another' })
    await Promise.all([loadSpecsStrings(i18n, specs.source), loadSpecsStrings(i18n, specs.source)])
    expect(specs.calls()).toBe(1)
    expect([i18n.t('specs.home.title'), i18n.t('web.title'), i18n.t('chat.send')]).toEqual(['Specs', 'The shell', 'chat.send'])
    await loadAppStrings(i18n, counted(APP).source)
    expect(i18n.t('chat.send')).toBe('Send')
  })

  test('a page of the area at another address waits for the strings, and is not there without them or without its code', async () => {
    const i18n = await shellI18n()
    let answer = () => {}
    const slow: AppStringsSource = () => new Promise(resolve => { answer = () => resolve({ default: SPECS }) })
    const strings = loadSpecsStrings(i18n, slow)
    const seen: string[] = []
    const page = withSpecsStrings(i18n, () => Promise.resolve({ default: 'the page' }))().then((module) => {
      seen.push(module.default, i18n.t('specs.home.title'))
    })
    await Promise.resolve()
    expect(seen).toEqual([])
    answer()
    await Promise.all([strings, page])
    expect(seen).toEqual(['the page', 'Specs'])
    expect(await withSpecsStrings(i18n, () => Promise.reject(new Error('no code')))().catch((error: Error) => error.message)).toBe('no code')
    resetAppStrings()
    const failing = loadSpecsStrings(i18n, () => Promise.reject(new Error('offline'))).catch(() => undefined)
    expect(await withSpecsStrings(i18n, () => Promise.resolve('page'))().catch((error: Error) => error.message)).toBe('offline')
    await failing
  })

  test('the Studio area\'s strings are a set of their own too (STU-1)', async () => {
    const i18n = await shellI18n()
    const studio = counted(STUDIO)
    await Promise.all([loadStudioStrings(i18n, studio.source), loadStudioStrings(i18n, studio.source)])
    expect([studio.calls(), i18n.t('studio.home.title'), i18n.t('specs.home.title')]).toEqual([1, 'Studio', 'specs.home.title'])
  })

  test('the page Security waits for its own strings, which are a set of their own (SCN-1)', async () => {
    const i18n = await shellI18n()
    const security = counted(SECURITY)
    await Promise.all([loadCoworkStrings(i18n, security.source), loadCoworkStrings(i18n, security.source)])
    expect(await withCoworkStrings(i18n, () => Promise.resolve('the page'))()).toBe('the page')
    expect([security.calls(), i18n.t('web.security.title'), i18n.t('specs.home.title')]).toEqual([1, 'Security', 'specs.home.title'])
  })

  test('the settings and the account wait for theirs', async () => {
    const i18n = await shellI18n()
    const settings = counted(SETTINGS)
    await Promise.all([loadSettingsStrings(i18n, settings.source), loadSettingsStrings(i18n, settings.source)])
    expect(await withSettingsStrings(i18n, () => Promise.resolve('the page'))()).toBe('the page')
    expect([settings.calls(), i18n.t('web.settings.title'), i18n.t('specs.home.title')]).toEqual([1, 'Settings', 'specs.home.title'])
  })

  test('strings that nobody waits for come in silence: a page that is being written in is not drawn anew', async () => {
    const i18n = await shellI18n()
    let added = 0
    i18n.store.on('added', () => added++)
    await loadSpecsStrings(i18n, counted(SPECS).source)
    await loadAppStrings(i18n, counted(APP).source)
    expect(added).toBe(0)
    expect([i18n.t('specs.home.title'), i18n.t('chat.send')]).toEqual(['Specs', 'Send'])
  })

  test('the development server\'s empty set adds nothing', async () => {
    const i18n = await shellI18n()
    let added = 0
    i18n.store.on('added', () => added++)
    await loadAppStrings(i18n, () => Promise.resolve({ default: {} }))
    expect(added).toBe(0)
  })
})

describe('appStringsOptions', () => {
  test('a key the shell does not have is reported once and loads the other strings, which then answer it', async () => {
    const reports: string[] = []
    const { source, calls } = counted(APP)
    const specs = counted(SPECS)
    const studio = counted(STUDIO)
    const security = counted(SECURITY)
    const settings = counted(SETTINGS)
    const map = counted({ 'companyMap.title': 'Company map' })
    let instance: I18n | undefined
    const i18n = await shellI18n(appStringsOptions(() => instance!, message => reports.push(message), source, specs.source, studio.source, security.source, settings.source, map.source))
    instance = i18n
    let added = 0
    i18n.store.on('added', () => added++)
    expect(i18n.t('chat.send')).toBe('chat.send')
    expect(i18n.t('chat.send')).toBe('chat.send')
    await Promise.resolve()
    await Promise.resolve()
    expect(reports).toEqual(['[i18n] "chat.send" is not in the shell\'s strings: loading the others (build/locale-split.ts)'])
    expect([calls(), specs.calls(), studio.calls(), security.calls(), settings.calls(), map.calls()]).toEqual([1, 1, 1, 1, 1, 1])
    expect(added).toBe(6)
    expect([i18n.t('chat.send'), i18n.t('specs.home.title'), i18n.t('studio.home.title')]).toEqual(['Send', 'Specs', 'Studio'])
  })

  test('strings on their way when a key is missed draw the page again when they arrive', async () => {
    let bring = (): void => undefined
    const source: AppStringsSource = () => new Promise(done => { bring = () => done({ default: APP }) })
    let instance: I18n | undefined
    const i18n = await shellI18n(appStringsOptions(() => instance!, () => undefined, source, counted({}).source, counted({}).source, counted({}).source))
    instance = i18n
    let added = 0
    i18n.store.on('added', () => added++)
    const ahead = loadAppStrings(i18n, source)
    expect(i18n.t('chat.send')).toBe('chat.send')
    bring()
    await ahead
    expect([added, i18n.t('chat.send')]).toEqual([1, 'Send'])
  })

  test('a key the shell has asks for nothing, and the page is drawn again when strings are added', async () => {
    const reports: string[] = []
    const options = appStringsOptions(() => i18next, message => reports.push(message), counted(APP).source, counted(SPECS).source, counted(STUDIO).source, counted(SECURITY).source)
    const i18n = await shellI18n(options)
    expect(i18n.t('web.title')).toBe('The shell')
    expect(reports).toEqual([])
    expect(options.react).toEqual({ bindI18nStore: 'added' })
  })
})
