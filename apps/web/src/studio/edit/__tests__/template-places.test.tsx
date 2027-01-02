/** Below the template of a step (FIL-4): what it needs, what fills it, and what a person can do about the rest. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { type PackageFiles, wordsOf } from '@nexgile/agent-spec/files'
import { writeText } from '@nexgile/agent-spec/file-templates'
import { filesForTemplates, type Json, type StepPath } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { templateName } from '../new-things'
import { TemplatePlaces } from '../TemplatePlaces'
import { example } from './examples'

setupI18n()
const FLOW = 'workflows/claim-delivery.yaml'
const LETTER: StepPath = ['steps', 3, 'steps', 1]
const claims = example('supplier-claims')
const titles = new Map([['compare', 'Compare <b>what</b> came']])
const change = (files: PackageFiles, ...commands: Command[]): PackageFiles => commands.reduce((now, command) => {
  const done = edit(now, command)
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}, files)
const set = (name: string, value?: Json): Command => ({ do: 'setField', file: FLOW, path: [...LETTER, ...name.split('.')], ...(value !== undefined && { value }) })
const word = (markdown: string): Command => {
  const written = writeText('docx', markdown, { timeZone: 'UTC' })
  if (!written.ok) throw new Error(written.message)
  return { do: 'setField', file: 'templates/claim.docx', path: [], value: wordsOf(written.bytes) }
}
const htmlOf = (files: PackageFiles, { path = LETTER, disabled = false }: { path?: StepPath; disabled?: boolean } = {}) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><TemplatePlaces files={files} file={FLOW} path={path} groupsOn={new Set()} titles={titles} disabled={disabled} onFill={() => {}} onReplace={() => {}} /></I18nextProvider>)
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('the places below a template', () => {
  test('that are all filled are one line with more than six of them, and can be opened', () => {
    const html = htmlOf(claims)
    expect(textOf(html)).toContain('8 values stand in it, and all are filled in.')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('data-place=')
    expect(html).toContain('data-download-file')
  })

  test('stand there open when one has nothing, with the values of the run to choose from', () => {
    const html = htmlOf(change(claims, set('with.total'), set('with.wish')))
    expect(textOf(html)).toContain('2 of 8 values are not filled in yet.')
    expect(html).toMatch(/data-place="total" data-place-state="missing"/)
    expect(html.match(/data-value-choice/g)).toHaveLength(2)
    expect(textOf(html)).toContain('Fill in 1 value with the same name “total” (Result of “Compare &lt;b&gt;what&lt;/b&gt; came”)')
  })

  test('a value of another shape says what it does not have, and another one can be chosen', () => {
    const html = htmlOf(change(claims, set('with.lines', '${input.lines}'), set('with.supplier', { name: 'Nordwind' })))
    expect(textOf(html)).toContain('2 of 8 values are not filled in yet.')
    expect(textOf(html)).toContain('does not fit An entry of the value that fills it has no missing and value. Choose another value.')
    expect(textOf(html)).toContain('does not fit The value that fills it has no street, city, and contact. Choose another value.')
    expect(html.match(/data-value-choice/g)).toHaveLength(2)
    expect(html).not.toContain('data-fill-same')
  })

  test('whoever may not change it now has no control for it', () => {
    const html = htmlOf(change(claims, set('with.total')), { disabled: true })
    expect(textOf(html)).toContain('1 of 8 values is not filled in yet.')
    for (const control of ['data-value-choice', 'data-fill-same', 'data-replace-file']) expect(html).not.toContain(control)
    expect(html).toContain('data-download-file')
  })

  test('of a text in the step itself are there without a file, and a step without either has nothing here', () => {
    const html = htmlOf(claims, { path: ['steps', 5] })
    expect(textOf(html)).toContain('5 values stand in it, and all are filled in.')
    expect(html).not.toContain('data-download-file')
    expect([htmlOf(claims, { path: ['steps', 0] }), htmlOf(change(claims, set('template', 'gone.docx')))]).toEqual(['', ''])
  })

  test('a file that is no template says why, and one without places how to write one', () => {
    expect(textOf(htmlOf(change(claims, word('{{#lines}} never ends'))))).toContain('No file can be written with it as it is:')
    expect(textOf(htmlOf(change(claims, word('Hello'))))).toContain('It has no places. Write {{order}} where a value belongs.')
    expect(textOf(htmlOf(change(claims, { do: 'setField', file: 'templates/claim.docx', path: [], value: 'a text' })))).toContain('This is no file of Word')
  })
})

test('the name of a template comes from the file, and never is one that is there', () => {
  expect(templateName('Claim letter.DOCX')).toBe('claim-letter.docx')
  // as Word, Excel and PowerPoint call what somebody saved as a template or as a show
  expect(['Claim letter.dotx', 'Sums.XLTX', 'Offer.potx', 'Offer.ppsx', 'Page.htm'].map((name) => templateName(name))).toEqual(['claim-letter.docx', 'sums.xlsx', 'offer.pptx', 'offer.pptx', 'page.html'])
  expect(templateName('claim.dotx', new Set(['claim.docx']))).toBe('claim-2.docx')
  expect(templateName('claim.docm')).toBe('claim.docm')
  expect([filesForTemplates(['docx']), filesForTemplates()]).toEqual(['.docx,.dotx', '.docx,.dotx,.xlsx,.xltx,.pptx,.potx,.ppsx,.html,.htm,.xml'])
  expect(templateName('claim.docx', new Set(['claim.docx', 'claim-2.docx', 'claim-3.xlsx']))).toBe('claim-3.docx')
  expect(templateName('claim.xlsx', new Set(['claim.docx']))).toBe('claim.xlsx')
  expect(templateName('Brief an Müller & Söhne.pptx')).toMatch(/^[a-z0-9-]+\.pptx$/)
  expect(templateName('請求書.docx')).toBe('template.docx')
})
