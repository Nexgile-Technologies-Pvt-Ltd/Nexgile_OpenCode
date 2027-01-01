/** EVR-5: an error that an agent's workspace puts together from sentences is read in the language of the page, each sentence on its own. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import i18n from 'i18next'
import { ERROR_SENTENCES } from '../../agent/error-sentences'
import { agentProcessEndedError, cloudConnectionError, createAgentError, ERROR_DEFINITIONS, parseError, sharedConnectionError } from '../../agent/errors'
import { BUILT_IN, builtIn, BUILT_IN_AREAS, builtInKey, builtInLine, builtInOn } from '../built-in'
import { PERSONAL_SPACE_CONTEXT } from '../contexts'
import de from '../locales/de.json'
import en from '../locales/en.json'
import ja from '../locales/ja.json'

let before: string | undefined
/** Another test file of the same run may have set the app up with English only. */
let only: unknown
const languages = () => i18n.services.languageUtils as unknown as { supportedLngs: unknown }
const builtInOf = (texts: Record<string, string>) => Object.fromEntries(Object.entries(texts).filter(([key]) => key.startsWith(BUILT_IN)))
beforeAll(async () => {
  before = i18n.isInitialized ? i18n.language : undefined
  if (before === undefined) await i18n.init({ lng: 'en', resources: {}, keySeparator: false, interpolation: { escapeValue: false }, supportedLngs: false })
  only = languages().supportedLngs
  languages().supportedLngs = false
  for (const [language, texts] of Object.entries({ en, de, ja })) i18n.addResourceBundle(language, 'translation', builtInOf(texts), true, true)
})
afterAll(async () => {
  languages().supportedLngs = only
  if (before !== undefined) await i18n.changeLanguage(before)
})

/** As a page of an organisation shows it; with the context of a personal space: one of somebody's personal space. */
const shownAs = (text: string, context?: string) => builtInLine(text, (key, values) => i18n.t(key, { ...values, context }))
const line = ({ title, message }: { title: string; message: string }) => `${title}: ${message}`
/** What the agent's process, a shared connection and the way to the AI service can say. */
const ERRORS = {
  ended: agentProcessEndedError({ code: 127, signal: null, inCloud: true }),
  noMemory: agentProcessEndedError({ code: null, signal: 'SIGKILL', inCloud: true }),
  noMemoryHere: agentProcessEndedError({ code: null, signal: 'SIGKILL', inCloud: false }),
  network: cloudConnectionError(createAgentError('network_error')),
  noTools: parseError(new Error('404 No endpoints found that support tool use. model: acme/small-1 does not support tools')),
  page: parseError(new Error('502 <!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>cloudflare</body></html>')),
  ...Object.fromEntries((Object.keys(ERROR_DEFINITIONS) as (keyof typeof ERROR_DEFINITIONS)[]).map((code) => [`shared ${code}`, sharedConnectionError(createAgentError(code))])),
}

describe('a line that is put together', () => {
  it('has no English sentence left in German and in Japanese, whatever went wrong', async () => {
    for (const language of ['de', 'ja']) {
      await i18n.changeLanguage(language)
      const sentences = [...Object.values(ERROR_SENTENCES), ...Object.values(ERROR_DEFINITIONS).map(({ message }) => message)].map((text) => text.split('{{')[0]!).filter((text) => text.length > 12)
      for (const [what, error] of Object.entries(ERRORS)) {
        const shown = shownAs(line(error))
        expect([what, language, sentences.filter((text) => shown.includes(text))]).toEqual([what, language, []])
      }
    }
  })

  it('keeps what changes in a sentence', async () => {
    await i18n.changeLanguage('de')
    expect(shownAs(line(ERRORS.ended))).toContain('(code 127)')
    expect(shownAs(line(ERRORS.noTools))).toContain('acme/small-1')
    expect(shownAs(line(ERRORS.page))).toContain('(HTTP 502, Cloudflare)')
  })

  it('leaves what a provider or a person said, also between sentences that are known', async () => {
    await i18n.changeLanguage('de')
    const { message } = ERRORS['shared invalid_api_key' as keyof typeof ERRORS]
    const own = 'Acme AI: key 4711 was revoked. Ask Jo.'
    expect(shownAs(own)).toBe(own)
    const last = message.slice(message.indexOf(' Your organisation') + 1)
    expect(shownAs(`Key 4711 was revoked. ${last}`)).toBe(`Key 4711 was revoked. ${(de as Record<string, string>)[builtInKey(last)]}`)
    expect(shownAs('')).toBe('')
  })

  it('is as it was in English', async () => {
    await i18n.changeLanguage('en')
    for (const error of Object.values(ERRORS)) expect(shownAs(line(error))).toBe(line(error))
  })

  it('names no organisation and no admin in a personal space', async () => {
    for (const [language, others] of [['en', /organi[sz]ation|admin/i], ['de', /Organisation|Admin/i], ['ja', /組織|管理者/]] as const) {
      await i18n.changeLanguage(language)
      for (const error of Object.values(ERRORS)) expect(shownAs(line(error), PERSONAL_SPACE_CONTEXT)).not.toMatch(others)
      expect(shownAs(line(ERRORS.network))).toMatch(others)
    }
  })
})

describe('a text that stands on pages without the shared app', () => {
  const PLAN = 'Default'

  it('has its area in its key, and is found in each of them', async () => {
    expect(BUILT_IN_AREAS.filter((area) => builtInKey(PLAN, area) in en)).toEqual(['settings.'])
    await i18n.changeLanguage('de')
    expect(builtIn(PLAN)).toBe((de as Record<string, string>)[builtInKey(PLAN, 'settings.')]!)
    expect(shownAs(PLAN)).toBe(builtIn(PLAN))
    for (const area of BUILT_IN_AREAS) {
      const text = `Only in ${area || 'the app'}`
      i18n.addResourceBundle('de', 'translation', { [builtInKey(text, area)]: `Nur dort: ${area}` }, true, true)
      expect(builtIn(text)).toBe(`Nur dort: ${area}`)
    }
  })

  it('reads otherwise in a personal space, in English too, and an unknown one is shown as it is', async () => {
    const text = 'Whether the organisation uses AI at all'
    await i18n.changeLanguage('en')
    expect(builtInOn(i18n, text)).toBe(text)
    expect(builtInOn(i18n, text, { context: PERSONAL_SPACE_CONTEXT })).toBe('Whether your personal space uses AI at all')
    expect(builtInOn(i18n, 'Something new', { context: PERSONAL_SPACE_CONTEXT })).toBe('Something new')
  })
})
