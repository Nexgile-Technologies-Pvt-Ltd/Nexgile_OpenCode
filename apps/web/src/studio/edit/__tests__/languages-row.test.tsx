/** "Writes only in the languages of your company" of an agent (END-5): what stands there, and what each press does to the file. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { languagesOf, LanguagesRow } from '../LanguagesRow'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const READER = 'agents/letter-reader.yaml'
const refund = example('refund')
const withLanguages = (value: Json): PackageFiles => {
  const done = edit(refund, { do: 'setField', file: READER, path: ['languages'], value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const textOf = (html: string) => html.replaceAll('&quot;', '"').replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const formOf = (files: PackageFiles, more: Partial<Editing> = {}) => {
  const { model } = readPackage(files).package
  const editing = { files, model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['saf']), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={READER} path={[]} title="Letter reader" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}

describe('the form of an agent', () => {
  test('has the switch below "Every sentence needs a source", off, and no second field of this name', () => {
    const html = formOf(refund)
    expect(html).toContain('data-languages="off"')
    expect(html.indexOf('data-languages')).toBeGreaterThan(html.indexOf('data-sources'))
    expect(textOf(html)).toContain('Writes only in the languages of your company Off: everybody is answered in the language in which they write')
    expect(html).not.toContain('data-more-field="languages"')
    expect(html).not.toContain('data-field="languages"')
  })

  test('says by their names in which languages it writes, and who gets which', () => {
    const said = (value: Json) => textOf(formOf(withLanguages(value)))
    expect(said({ only: ['en', 'de'] })).toContain('It writes in English and German. Whoever writes in another language gets English')
    expect(said({ only: ['en', 'de', 'uk'], others: 'de' })).toContain('It writes in English, German, and Ukrainian. Whoever writes in another language gets German')
    expect(said({ only: ['de'] })).toContain('It writes in German, whatever the person writes in')
  })

  test('without the group of this switch it is there only while the file says something', () => {
    expect(formOf(refund, { groupsOn: new Set() as Editing['groupsOn'] })).not.toContain('data-languages')
    expect(formOf(withLanguages({ only: ['en'] }), { groupsOn: new Set() as Editing['groupsOn'] })).toContain('data-languages="on"')
  })

  test('what somebody writes by hand and is none yet: the mistake stands beside the switch', () => {
    const html = textOf(formOf(withLanguages({ only: ['german'] })))
    expect(html).toContain('It does not say yet which languages these are')
    expect(html).toContain('"german" is no language that a program can tell here. Write its short name')
    expect(textOf(formOf(withLanguages({ only: ['en'], others: 'de' })))).toContain('"de" does not stand in "only"')
  })
})

test('what can be read of the field, also in the middle of writing it', () => {
  expect(languagesOf({ only: ['en', 'de'], others: 'de' })).toEqual({ only: ['en', 'de'], others: 'de' })
  expect(languagesOf({ only: ['en', 'de'] })).toEqual({ only: ['en', 'de'], others: 'en' })
  expect(languagesOf({ only: ['en', 'xx', 'en', 5], others: 'fr' })).toEqual({ only: ['en'], others: 'en' })
  for (const half of [undefined, null, 'de', ['de'], {}, { only: 'de' }]) expect(languagesOf(half as Json)).toEqual({ only: [], others: undefined })
})

test('closed, nobody can choose anything, and a file that cannot be changed offers no press', () => {
  const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><LanguagesRow value={{ only: ['en', 'de'] }} disabled problem={null} onSet={() => {}} /></I18nextProvider>)
  expect(html).not.toContain('<select')
  expect(html).toMatch(/role="switch"[^>]*disabled/)
})
