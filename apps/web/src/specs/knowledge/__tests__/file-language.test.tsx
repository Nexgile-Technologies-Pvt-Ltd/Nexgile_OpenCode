/**
 * LNG-2: the language line under a file on the Knowledge page (found, chosen, not recognized), who gets **Change**, the
 * form's choices with the names of the languages in the app's language, and the sentence of a failed save.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_LANGUAGES, type KnowledgeFile } from '@nexgile/platform-client'
import { formatLanguageName } from '../../../format'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FileLanguage, FileLanguageForm, type FileLanguageFormProps } from '../FileLanguage'

type File = Pick<KnowledgeFile, 'name' | 'languages' | 'language'>
const file = (overrides: Partial<File> = {}): File => ({ name: 'handbuch.md', languages: ['de'], language: null, ...overrides })
const none = () => undefined
const line = (f: File, props: { locale?: string; busy?: boolean; canChange?: boolean } = {}) =>
  render(<FileLanguage file={f} locale={props.locale ?? 'en'} busy={props.busy ?? false} {...(props.canChange === false ? {} : { onChange: async () => null })} />)
const form = (f: File, props: Partial<FileLanguageFormProps> = {}) => render(<FileLanguageForm file={f} locale="en" busy={false} error={null} onSave={none} onCancel={none} {...props} />)

describe("a file's language", () => {
  test('the languages found, the one chosen instead, and none recognized', () => {
    expect(textOf(line(file()))).toContain('Language: German')
    expect(textOf(line(file({ languages: ['en', 'de'] })))).toContain('Language: English and German')
    expect(textOf(line(file({ languages: ['en', 'de', 'ja'] })))).toContain('Language: English, German, and Japanese')
    const chosen = line(file({ languages: ['nl'], language: 'de' }))
    expect(textOf(chosen)).toContain('Language: German (chosen)')
    expect(textOf(chosen)).not.toContain('Dutch')
    expect(chosen).toContain('data-knowledge-language="de"')
    expect(textOf(line(file({ languages: [] })))).toContain('Language: not recognized')
  })

  test('Change is there for people who may change files alone, with the name of the file, and waits while the row is busy', () => {
    const own = line(file())
    expect(own).toMatch(/<button[^>]*aria-label="Change the language of handbuch\.md"/)
    expect(own).not.toContain('data-knowledge-language-form')
    expect(line(file(), { canChange: false })).not.toContain('<button')
    expect(line(file(), { busy: true })).toMatch(/<button[^>]*disabled=""/)
    expect(line(file({ name: '<b>x</b>.md' }))).not.toContain('<b>x</b>')
  })

  test('the form offers every language and the languages found, the choice made being selected', () => {
    const found = form(file())
    expect(found.match(/<option/g)).toHaveLength(KNOWLEDGE_LANGUAGES.length + 1)
    expect(found).toContain('<option value="" selected="">As found: German</option>')
    expect(textOf(found)).toContain('Japanese')
    expect(form(file({ language: 'fr' }))).toContain('<option value="fr" selected="">French</option>')
    expect(form(file({ languages: [] }))).toContain('<option value="" selected="">As found</option>')
    const [, id] = found.match(/<label for="([^"]+)"/) ?? []
    expect(found).toContain(`<select id="${id}"`)
    expect(found).not.toContain('role="alert"')
  })

  test('a save under way and a save that failed say so', () => {
    const saving = form(file(), { busy: true })
    expect(textOf(saving)).toContain('Saving…')
    expect(saving.match(/<button[^>]*disabled=""/g)).toHaveLength(2)
    const failed = form(file(), { error: 'Try again later.' })
    const [, alert] = failed.match(/<p id="([^"]+)" role="alert"/) ?? []
    expect(alert).toBeDefined()
    expect(failed).toMatch(new RegExp(`<select[^>]*aria-describedby="[^"]*${alert}"`))
    expect(failed).toMatch(/<select[^>]*aria-invalid="true"/)
  })

  test("the names are the browser's, in the language of the app; a code it does not know stays as it is", () => {
    expect(formatLanguageName('de', { locale: 'de' })).toBe('Deutsch')
    expect(formatLanguageName('ja', { locale: 'fr' })).toBe('japonais')
    expect(formatLanguageName('not a language', { locale: 'en' })).toBe('not a language')
    expect(formatLanguageName('de', { locale: 'not a language!' })).toBe('German')
    for (const l of KNOWLEDGE_LANGUAGES) expect(formatLanguageName(l, { locale: 'en' })).not.toBe(l)
    for (const key of ['announce.language', 'announce.languageFound', 'language.hint', 'language.label']) expect(en(`specs.knowledge.${key}`)).not.toBe(`specs.knowledge.${key}`)
  })
})
