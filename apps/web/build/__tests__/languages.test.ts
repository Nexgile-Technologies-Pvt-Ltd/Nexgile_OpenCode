/** EVR-5: the texts of the other languages in the web build (build/languages.ts): in the same parts as the English ones, and only what is good. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, type Rollup } from 'vite'
import { TRANSLATED_LANGUAGES } from '@nexgile/shared/i18n/app-languages'
import { shownTexts } from '@nexgile/shared/i18n/translation-check'
import { hashOf, itemsOf } from '@nexgile/shared/i18n/translation-items'
import { bundleReport } from '../guards'
import { languageChunk, languageModule, languagesCode, languagesState, LANGUAGES_IMPORT, LANGUAGE_PARTS, partOf, partOfModule, readTexts } from '../languages'
import { localeSplitChunk, webLocaleSplit } from '../locale-split'

const ENGLISH = {
  'app.send': 'Send {{name}}',
  'specs.home.title': 'Specs home',
  'web.files_one': '{{count}} file',
  'web.files_other': '{{count}} files',
  'web.org.name': 'The name of the organisation',
  'web.org.name_personalSpace': 'The name of your space',
  'web.security.title': 'Security',
  'web.settings.title': 'Settings',
  'web.title': 'The shell',
}
const FRENCH = {
  'app.send': 'Envoyer {{name}}',
  'specs.home.title': 'Accueil des Specs',
  'web.files_many': '{{count}} de fichiers',
  'web.files_one': '{{count}} fichier',
  'web.files_other': '{{count}} fichiers',
  'web.org.name': "Le nom de l'organisation",
  'web.settings.title': '<img src=x>Paramètres',
  'web.title': 'La coque',
}

describe('what a page may show', () => {
  test('is what passes the check; a wording for a personal space that is missing is English, not the wording for an organisation', () => {
    const texts = shownTexts(ENGLISH, FRENCH, 'fr')
    expect(texts['web.title']).toBe('La coque')
    expect('web.settings.title' in texts).toBe(false)
    expect(texts['web.org.name_personalSpace']).toBe('The name of your space')
    expect(shownTexts(ENGLISH, {}, 'fr')).toEqual({})
  })
  test('goes where its English text is, with the forms that English does not have', () => {
    const texts = shownTexts(ENGLISH, FRENCH, 'fr')
    expect(Object.keys(partOf(texts, ENGLISH, { 'web.files_one': '', 'web.files_other': '' })).sort()).toEqual(['web.files_many', 'web.files_one', 'web.files_other'])
    expect(partOf(texts, ENGLISH, { 'app.send': '' })).toEqual({ 'app.send': 'Envoyer {{name}}' })
  })
  test('is nothing for a language without a file', () => { expect(readTexts('ko', ENGLISH, '/nowhere')).toEqual({}) })
})

describe('the modules and chunks of a language', () => {
  test('have names that say the language and the part', () => {
    const id = languageModule(`${LANGUAGES_IMPORT}/pt-BR/settings`)!
    expect(partOfModule(id)).toEqual({ language: 'pt-BR', part: 'settings' })
    expect(languageChunk(id)).toBe('locale-lang-pt-br-settings')
    expect(localeSplitChunk(id)).toBe('locale-lang-pt-br-settings')
    expect([languageModule('./en.json'), partOfModule('\0other'), languageChunk('/a/b.ts')]).toEqual([null, null, undefined])
  })
  test('are loaded one by one: the list itself has no text', () => {
    const code = languagesCode()
    for (const language of TRANSLATED_LANGUAGES) for (const part of LANGUAGE_PARTS) expect(code).toContain(`import("${LANGUAGES_IMPORT}/${language}/${part}")`)
    expect(code.length).toBeLessThan(4000)
  })
})

describe('in a real build', () => {
  let folder: string
  let output: Rollup.RollupOutput
  let state: ReturnType<typeof languagesState>
  const chunk = (name: string) => output.output.find((item): item is Rollup.OutputChunk => item.type === 'chunk' && item.fileName.includes(`${name}-`))
  const textsIn = (name: string): Record<string, string> => {
    const [, literal] = /JSON\.parse\(("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*')\)/.exec(chunk(name)!.code)!
    return JSON.parse(new Function(`return ${literal}`)() as string) as Record<string, string>
  }
  beforeAll(async () => {
    // The build asks where its files really are: on a Mac the folder for temporary files stands behind a link
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'languages-')))
    mkdirSync(join(folder, 'locales'))
    const write = (path: string, text: string) => writeFileSync(join(folder, path), text)
    write('locales/en.json', JSON.stringify(ENGLISH))
    write('locales/fr.json', JSON.stringify(FRENCH))
    // the text of the shell's title was another one when it was translated
    write('made-from.json', JSON.stringify(Object.fromEntries(itemsOf(ENGLISH, Object.keys(ENGLISH)).filter(({ key }) => !key.startsWith('specs.') && key !== 'web.security.title').map((item) => [item.key, item.key === 'web.title' ? '00000000' : hashOf(item)]))))
    write('shell.js', `import en from './locales/en.json'; import languages from '${LANGUAGES_IMPORT}'; console.log(en['web.title'], 'web.files', 'web.org.name', languages); import('./app.js'); import('./specs.js'); import('./security.js'); import('./settings.js')`)
    write('app.js', `import app from 'virtual:nexgile-locale-en-app'; console.log(app, 'app.send')`)
    write('specs.js', `import specs from 'virtual:nexgile-locale-en-specs'; console.log(specs, 'specs.home.title')`)
    write('security.js', `import cowork from 'virtual:nexgile-locale-en-cowork'; console.log(cowork, 'web.security.title')`)
    write('settings.js', `import settings from 'virtual:nexgile-locale-en-settings'; import state from 'virtual:nexgile-locales-state'; console.log(settings, state, 'web.settings.title')`)
    const answer = await build({
      root: folder,
      configFile: false,
      logLevel: 'silent',
      resolve: { alias: { '@nexgile/shared/i18n/date-locales': join(import.meta.dir, '../../../../packages/shared/src/i18n/date-locales.ts') } },
      plugins: [webLocaleSplit({ localeFile: join(folder, 'locales/en.json'), boundaries: ['/app.js'], specsBoundaries: ['/specs.js'], studioBoundaries: ['/studio.js'], coworkBoundaries: ['/security.js'], settingsBoundaries: ['/settings.js'] })],
      build: { write: false, minify: true, rollupOptions: { input: join(folder, 'shell.js'), output: { manualChunks: (id: string) => localeSplitChunk(id) } } },
    })
    output = (Array.isArray(answer) ? answer[0] : answer) as Rollup.RollupOutput
    state = languagesState(ENGLISH, null, join(folder, 'locales'))
  }, 60_000)
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  test('each part has the texts of its English part, and Specs has none', () => {
    expect(textsIn('locale-lang-fr-shell')).toEqual({
      'web.files_many': '{{count}} de fichiers',
      'web.files_one': '{{count}} fichier',
      'web.files_other': '{{count}} fichiers',
      'web.org.name': "Le nom de l'organisation",
      'web.org.name_personalSpace': 'The name of your space',
      'web.title': 'La coque',
    })
    expect(textsIn('locale-lang-fr-app')).toEqual({ 'app.send': 'Envoyer {{name}}' })
    expect(textsIn('locale-lang-fr-settings')).toEqual({})
    expect(output.output.some((item) => item.fileName.includes('locale-lang-fr-specs'))).toBe(false)
    expect(textsIn('locale-lang-de-shell')).toEqual({})
  })
  test('no page loads one at the start, and the English texts are what they were', () => {
    const entry = output.output.find((item): item is Rollup.OutputChunk => item.type === 'chunk' && item.isEntry)!
    expect(entry.imports.filter((name) => name.includes('locale-lang'))).toEqual([])
    expect(textsIn('locale-en')).toMatchObject({ 'web.title': 'The shell', 'web.files_one': '{{count}} file' })
    const report = bundleReport(Object.fromEntries(output.output.map((item) => [item.fileName, item])) as never)
    expect(Object.keys(report.languages).sort()).toEqual(TRANSLATED_LANGUAGES.map((language) => language.toLowerCase()).sort())
    expect(report.languages.fr!.bytes).toBeGreaterThan(0)
  })
  test('the page of the languages knows how much there is', () => {
    expect(state.languages.fr).toEqual({ texts: 6, translated: 4, changed: 1, refused: 1 })
    expect(state.languages.de).toEqual({ texts: 6, translated: 0, changed: 0, refused: 0 })
    expect(state.stay).toContain('pull request')
  })
  test('a text that somebody wrote by hand is translated, and is not named as one whose English changed', () => {
    const own = mkdtempSync(join(tmpdir(), 'by-hand-'))
    try {
      mkdirSync(join(own, 'locales'))
      writeFileSync(join(own, 'locales/de.json'), JSON.stringify({ 'web.title': 'Die Hülle' }))
      writeFileSync(join(own, 'made-from.json'), '{}')
      expect(languagesState({ 'web.title': 'The shell' }, new Set(['web.title']), join(own, 'locales')).languages.de).toEqual({ texts: 1, translated: 1, changed: 0, refused: 0 })
    } finally {
      rmSync(own, { recursive: true, force: true })
    }
  })
})
