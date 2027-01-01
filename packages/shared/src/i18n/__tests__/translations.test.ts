/** EVR-5: the languages of the app, and what a program holds each translation to (docs/translations.md). */
import { describe, expect, it } from 'bun:test'
import { AppLanguageSchema } from '../../../../platform-client/src/schemas/languages'
import en from '../locales/en.json'
import madeFrom from '../made-from.json'
import terms from '../terms.json'
import { APP_LANGUAGE_CODES, APP_LANGUAGES, bestLanguage, isAppLanguage, TRANSLATED_LANGUAGES } from '../app-languages'
import { getDateLocale } from '../date-locale'
import { loadDateLocale } from '../date-locales'
import { englishOf, goodTranslations, pluralForms, problemsOf, shownTexts } from '../translation-check'
import { formsOf, hashOf, itemsOf, keyOf, MadeFrom } from '../translation-items'

const problems = (english: string, text: unknown, more: Partial<Parameters<typeof problemsOf>[0]> = {}) => problemsOf({ key: 'a.b', english, text, language: 'de', ...more })

describe('the languages of the app', () => {
  it('are the same for the pages, the platform and the terms', () => {
    expect([...AppLanguageSchema.options].sort()).toEqual([...APP_LANGUAGE_CODES].sort())
    expect(Object.keys(terms.languages).sort()).toEqual([...TRANSLATED_LANGUAGES].sort())
    expect(isAppLanguage('de')).toBe(true)
    for (const other of ['fr-CA', 'DE', 'constructor', '', null, 3]) expect(isAppLanguage(other)).toBe(false)
  })

  it('give every language the terms that the pages are built of, each with a word (German has more)', () => {
    const wanted = Object.keys(terms.languages.fr.terms).filter((term) => term !== 'token')
    expect(wanted.length).toBeGreaterThan(35)
    for (const language of TRANSLATED_LANGUAGES) {
      const has = Object.keys(terms.languages[language].terms)
      expect(wanted.filter((term) => !has.includes(term)), language).toEqual([])
      expect(Object.values(terms.languages[language].terms).filter((word) => word.trim() === ''), language).toEqual([])
      expect(terms.languages[language].speaks.length, language).toBeGreaterThan(20)
    }
  })

  it.each([
    [['de-AT', 'en'], 'de'], [['de'], 'de'], [['pt'], 'pt-BR'], [['pt-PT'], 'pt-BR'], [['PT_br'], 'pt-BR'], [['zh-CN'], 'zh-Hans'], [['zh'], 'zh-Hans'], [['zh-Hans-HK'], 'zh-Hans'],
    [['zh-TW', 'ja'], 'ja'], [['zh-Hant'], null], [['zh-HK', 'en-GB'], 'en'], [['nl', 'fr-CA'], 'fr'], [['nl'], null], [['dev'], null], [[''], null], [[], null],
  ] as Array<[string[], string | null]>)('a browser that says %p gets %p', (said, language) => {
    expect(bestLanguage(said)).toBe(language as never)
  })

  it('have their own dates once they are loaded, and English until then', async () => {
    expect(getDateLocale('nl').code).toBe('en-US')
    for (const language of TRANSLATED_LANGUAGES) {
      await loadDateLocale(language)
      expect(getDateLocale(language).code?.toLowerCase().slice(0, 2), language).toBe(language.slice(0, 2).toLowerCase())
    }
  })
})

describe('a translation that is good', () => {
  it.each([
    ['Save', 'Sichern'],
    ['{{count}} of {{total}} files', '{{count}} von {{total}} Dateien'],
    ['Open <b>{{name}}</b>.', '<b>{{name}}</b> öffnen.'],
    ['Type `git push` or /memory.', 'Gib `git push` oder /memory ein.'],
    ['It takes 1,000 lines.', 'Es fasst 1.000 Zeilen.'],
    ['Loading...', 'Wird geladen…'],
    ['{{count}} hours', '{{count}} Std.'],
    ['One of 3', '1 von 3'],
    ['Connected to Slack', 'Connected to Slack'.replace('Connected to', 'Verbunden mit')],
    ['Google Drive', 'Google Drive'],
    ['The branch is in the pull request.', 'Der Branch ist im Pull-Request.'],
    ['See https://example.com/a?b=c for more.', 'Mehr unter https://example.com/a?b=c.'],
    ['Name:', 'Name:'],
    ['a\nb', 'a\nb'],
  ])('%p as %p', (english, text) => { expect(problems(english, text)).toEqual([]) })

  it('with the punctuation of its own script', () => {
    expect(problems('Do you want to stop?', '停止しますか？', { language: 'ja' })).toEqual([])
    expect(problems('The workspace is ready.', '「workspace」已就绪。', { language: 'zh-Hans' })).toEqual([])
    expect(problems('Name:', '이름:', { language: 'ko' })).toEqual([])
  })

  it('with its own letters right after an address, but no other address', () => {
    expect(problems('Enter https://gitlab.com.', 'https://gitlab.com을 입력하세요.', { language: 'ko' })).toEqual([])
    expect(problems('See https://example.com/a.', 'https://example.com/aをご覧ください。', { language: 'ja' })).toEqual([])
    expect(problems('See https://example.com/a.', 'https://example.org/aをご覧ください。', { language: 'ja' }).join()).toContain('addresses')
  })
})

describe('a translation that is refused', () => {
  it.each([
    ['nothing', 'Save', '', 'no text'],
    ['nothing at all', 'Save', undefined, 'no text'],
    ['a list', 'Save', ['Sichern'], 'no text'],
    ['a lost variable', 'Hello {{name}}', 'Hallo', 'variables'],
    ['a translated variable', 'Hello {{name}}', 'Hallo {{Name}}', 'variables'],
    ['a variable twice', 'Hello {{name}}', '{{name}}, hallo {{name}}', 'variables'],
    ['a lost format', '{{at, datetime}}', '{{at}}', 'variables'],
    ['a new tag', 'Open it', 'Öffne es <img src=x onerror=alert(1)>', 'tags'],
    ['another tag', '<b>Open</b> it', '<i>Öffne</i> es', 'tags'],
    ['an attribute in a tag', '<b>Open</b> it', '<b onclick="x()">Öffne</b> es', 'tags'],
    ['a translated brace', 'Read {file} first', 'Lies zuerst {datei}', 'braces'],
    ['another address', 'See https://example.com/a', 'Siehe https://example.org/a', 'addresses'],
    ['a new address', 'See the page', 'Siehe https://example.com', 'addresses'],
    ['a new address without a scheme', 'See the page', 'Siehe evil.com', 'addresses'],
    ['translated code', 'Type `git push`', 'Gib `git schieben` ein', 'code'],
    ['a translated command', 'Type /memory to see it', 'Gib /speicher ein', 'commands'],
    ['another number', 'At most 50 files', 'Höchstens 500 Dateien', 'numbers'],
    ['a lost number', 'At most 50 files', 'Höchstens einige Dateien', 'numbers'],
    ['a sign that turns the line', 'Save', 'Sich\u202eern', 'nobody sees'],
    ['a sign without a width', 'Save', 'Sich\u200bern', 'nobody sees'],
    ['a lost line', 'a\nb', 'a b', 'lines'],
    ['a lost space', 'by ', 'von', 'space'],
    ['a new full stop', 'Save the file', 'Datei sichern.', 'end as'],
    ['a lost question', 'Delete it?', 'Löschen', 'end as'],
    ['a translated name', 'Open Cowork', 'Zusammenarbeit öffnen', 'Cowork'],
    ['a translated term', 'Make a branch', 'Einen Zweig anlegen', 'branch'],
    ['English', 'This is not the one', 'This is not the one', 'still English'],
  ] as Array<[string, string, unknown, string]>)('%s', (_, english, text, reason) => { expect(problems(english, text).join(' ')).toContain(reason) })

  it('Latin letters in a language that has its own', () => {
    for (const language of ['ja', 'ko', 'zh-Hans'] as const) expect(problems('Choose one more file here', 'Eine weitere Datei hier', { language }).join(' ')).toContain('not written in this language')
    // names of tags are no words: this one has none to write in another language
    expect(problems('<name>{{name}}</name>, {{time}}: “<said>{{said}}</said>”', '<name>{{name}}</name>, {{time}}: “<said>{{said}}</said>”', { language: 'ko' })).toEqual([])
  })

  it('says another role than the one that somebody has, or shows the note of the list of terms', () => {
    const role = (text: string, english = 'Viewer') => problemsOf({ key: 'web.guests.role.viewer', english, text, language: 'es' }).join()
    expect(role('Editor')).toContain('role')
    expect(role('Viewer')).toBe('')
    expect(role('Puede leer', 'Can read')).toBe('')
    expect(problems('Skill', 'Skill (der)').join()).toContain('note for translators')
    expect(problems('Write it (now)', 'Schreib es (die)')).toEqual([])
  })
})

describe('plurals', () => {
  const english = { 'a.files_one': 'One file', 'a.files_other': '{{count}} files', 'a.files_zero': 'No files', 'b.too_many': 'Too many', 'c.one': 'One' }
  it('get the forms that the language has', () => {
    expect(pluralForms('de')).toEqual(['one', 'other'])
    expect(pluralForms('fr')).toEqual(['one', 'many', 'other'])
    expect(pluralForms('ja')).toEqual(['other'])
    const [files, tooMany, one] = itemsOf(english, Object.keys(english))
    expect(formsOf(files!, 'fr')).toEqual(['zero', 'one', 'many', 'other'])
    expect(formsOf(files!, 'ja')).toEqual(['zero', 'other'])
    // these only look like a form
    expect([tooMany, one].map((item) => [item!.key, item!.isPlural])).toEqual([['b.too_many', false], ['c.one', false]])
  })
  it('may write the number, or not, as one of the English forms does', () => {
    const forms = ['One file', '{{count}} files']
    expect(problems('One file', '{{count}} Datei', { key: 'a.files_one', forms })).toEqual([])
    expect(problems('One file', '{{count}} Datei')).not.toEqual([])
    expect(problems('{{count}} files', '{{total}} Dateien', { key: 'a.files_other', forms })).not.toEqual([])
  })
  it('stand for the English form that is there', () => {
    expect(englishOf(english, 'a.files_many')?.english).toBe('{{count}} files')
    expect(englishOf(english, 'a.files_zero')?.english).toBe('No files')
    expect(englishOf(english, 'b.too_many')?.english).toBe('Too many')
    expect(englishOf(english, 'b.gone')).toBeNull()
  })
})

describe('what the builds take', () => {
  it('is only what is good: never a text with a wrong variable, and never one without an English text', () => {
    const english = { a: 'Save', b: 'Hello {{name}}', c: 'Open' }
    const { good, problems: found } = goodTranslations(english, { a: 'Sichern', b: 'Hallo {{x}}', gone: 'Weg' }, 'de')
    expect(good).toEqual({ a: 'Sichern' })
    expect(found.map(({ key }) => key)).toEqual(['b', 'gone'])
  })

  it('is English where a sentence has another wording for some place and the language lacks it: its first wording says something else there', () => {
    const english = { 'a.org': 'All of the organisation', 'a.org_personalSpace': 'All of your space', 'a.b': 'Save', 'a.b_personalSpace': 'Keep' }
    expect(shownTexts(english, { 'a.org': 'Alles der Organisation' }, 'de')).toEqual({ 'a.org': 'Alles der Organisation', 'a.org_personalSpace': 'All of your space' })
  })
})

describe('from which English text a translation was made', () => {
  const [item] = itemsOf({ a: 'Save' }, ['a'])
  it('changes with the text', () => {
    expect(hashOf(item!)).toMatch(/^[0-9a-f]{8}$/)
    expect(hashOf(itemsOf({ a: 'Save it' }, ['a'])[0]!)).not.toBe(hashOf(item!))
  })
  it('is written once for all languages, with the ones that differ', () => {
    const made = new MadeFrom({})
    for (const language of TRANSLATED_LANGUAGES) made.set(language, 'a', '11111111')
    expect(made.toFile()).toEqual({ a: '11111111' })
    made.set('de', 'a', '22222222')
    expect(made.toFile()).toEqual({ a: '11111111 de:22222222' })
    made.set('ja', 'b', '33333333')
    const again = new MadeFrom(made.toFile())
    expect(again.toFile()).toEqual(made.toFile())
    expect([again.get('de', 'a'), again.get('fr', 'a'), again.get('ja', 'b'), again.get('de', 'b'), again.get('de', 'c')]).toEqual(['22222222', '11111111', '33333333', null, null])
    again.keep(new Set(['b']))
    expect(again.keys()).toEqual(['b'])
  })
})

describe('English', () => {
  it('is no copy: every key of a plural that is translated has both of its forms', () => {
    const keys = Object.keys(en).filter((key) => key.startsWith('web.languages.'))
    expect(keys.length).toBeGreaterThan(20)
    for (const item of itemsOf(en, keys)) if (item.isPlural) expect(Object.keys(item.english)).toContain('one')
  })
})

describe('what a text says in quotes', () => {
  /** Words that another program shows in English, or that a person types. */
  const NOT_OURS = new Set([
    'settings.editor.import.notFound', 'web.settings.connections.notion.nothingShared', 'web.settings.connections.notion.tokenHint', 'web.settings.git.signing.help',
    'web.settings.git.signing.new.accountHelp', 'workflows.runCommandDesc', 'cloud.newWorkspace.timeZone.hint', 'web.settings.connections.form.clientIdHint', 'web.settings.connections.form.tenantHint',
    'web.settings.git.azure.clientIdHint',
  ])
  const english = en as Record<string, string>

  it.each(TRANSLATED_LANGUAGES)('%s: a button that a sentence names is called as on the button', async (language) => {
    const messages = (await import(`../locales/${language}.json`)).default as Record<string, string>
    const made = new MadeFrom(madeFrom)
    // A text whose English changed since is not looked at: the next run of the tool makes it again.
    const current = itemsOf(english, Object.keys(messages).filter((key) => english[key] !== undefined))
      .filter((item) => made.get(language, item.key) === hashOf(item))
      .flatMap((item) => Object.keys(item.english).map((form) => keyOf(item, form)))
      .filter((key) => messages[key] !== undefined)
    const names = new Map<string, string[]>()
    for (const key of current) names.set(english[key]!, [...(names.get(english[key]!) ?? []), messages[key]!.toLowerCase()])
    const wrong: string[] = []
    for (const key of current) {
      if (NOT_OURS.has(key)) continue
      const text = messages[key]!
      for (const [, name] of english[key]!.matchAll(/[“"]([^”"{}]{2,60})[”"]/g)) {
        const called = names.get(name!)
        if (called && /\p{L}/u.test(name!) && !called.some((one) => text.toLowerCase().includes(one))) wrong.push(`${key}: “${name}” is called ${[...new Set(called)].join(' or ')}`)
      }
    }
    expect(wrong).toEqual([])
    expect(current.length).toBeGreaterThan(1000)
  })
})
