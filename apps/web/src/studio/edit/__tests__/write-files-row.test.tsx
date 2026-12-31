/** "Write a file" among the tools of an agent (FIL-4): what stands there, and what a press does to the file. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { SwitchRowProps } from '../SwitchRow'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { WriteFilesRow } from '../WriteFilesRow'
import { example } from './examples'

setupI18n()
const READER = 'agents/letter-reader.yaml'
const refund = example('refund')
const withFiles = (value: Json): PackageFiles => {
  const done = edit(refund, { do: 'setField', file: READER, path: ['write_files'], value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const formOf = (files: PackageFiles, more: Partial<Editing> = {}, file = READER) => {
  const { model } = readPackage(files).package
  const editing = { files, model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['fil', 'sbx']), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={file} path={[]} title="Letter reader" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}

describe('the row', () => {
  test('stands among the tools below "Calculate with code", off, and names what it would write; the generic form offers no second one', () => {
    const html = formOf(refund)
    expect(html).toContain('data-writes="off"')
    expect(html.indexOf('data-writes')).toBeGreaterThan(html.indexOf('data-calculate'))
    expect(html.indexOf('data-calculate')).toBeGreaterThan(html.indexOf('data-field="tools"'))
    expect(textOf(html)).toContain('Write a file Word, PDF, Excel, PowerPoint, HTML, JSON for programs, and pictures')
    expect(html).not.toContain('data-more-field="write_files"')
    expect(html).not.toContain('aria-label="Which ones')
  })

  test('that is on names what is chosen, with the templates, and keeps the fields folded in', () => {
    const html = formOf(withFiles({ kinds: ['csv'], templates: [{ template: 'claim.docx', name: 'Claim' }] }))
    expect(html).toContain('data-writes="on"')
    expect(textOf(html)).toContain('Write a file CSV and the template claim.docx Which ones')
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-label="Which ones: the files that it writes"/)
    expect(html).not.toContain('data-field="kinds"')
  })

  test('that is on names the pages and the files for programs too', () => {
    const shape = { type: 'object', properties: { total: { type: 'integer' } }, required: ['total'] }
    const html = formOf(withFiles({ kinds: ['html'], data: [{ id: 'turnover', name: 'Turnover', shape }, { id: 'lines', name: 'Lines', shape: { type: 'array', items: shape }, as: 'jsonl' }] }))
    expect(textOf(html)).toContain('Write a file HTML, the JSON file turnover, and the file lines with an entry of JSON in each line Which ones')
  })

  test('with nothing in it, or with half of it, says so and breaks nothing', () => {
    for (const value of [{}, { kinds: [] }, { templates: [{}, null, 'x'] }, { data: [{}, null, 'x'] }, 'yes', null] as Json[]) expect(textOf(formOf(withFiles(value)))).toContain('Write a file Nothing is chosen')
  })

  test('is offered only where the group is on, and what the package has shows in any case', () => {
    expect(formOf(refund, { groupsOn: new Set(['sbx']) })).not.toContain('data-writes')
    expect(formOf(refund, { groupsOn: new Set(['sbx']) })).not.toContain('data-more-field="write_files"')
    expect(formOf(withFiles({ kinds: ['pdf'] }), { groupsOn: new Set(['sbx']) })).toContain('data-writes="on"')
    expect(formOf(refund, {}, 'workflows/refund.yaml')).not.toContain('data-writes')
  })

  test('says what the check says about it, and is shut off while nothing can be changed', () => {
    const html = formOf(withFiles('yes'), { isLocked: true })
    expect(html).toMatch(/data-writes="on"[\s\S]*role="switch" aria-checked="true"[^>]*disabled=""/)
    expect(textOf(html)).toMatch(/Nothing is chosen Which ones Here stands the text &quot;yes&quot;, but it has to be a group of fields\./)
  })
})

test('switched on, it writes the kinds that the row names, a picture among them, and the package has no mistake; switched off, nothing of it is left', () => {
  const set: Array<Json | undefined> = []
  const turn = (value: Json | undefined) => {
    const Probe = () => {
      const made = WriteFilesRow({ value, disabled: false, problem: null, onSet: (next) => set.push(next), children: null })
      ;(made.props as SwitchRowProps).onTurn()
      return made
    }
    renderToStaticMarkup(<I18nextProvider i18n={i18n}><Probe /></I18nextProvider>)
  }
  turn(undefined)
  turn({ kinds: ['md'] })
  expect(set).toEqual([{ kinds: ['docx', 'pdf', 'xlsx', 'pptx', 'picture'] }, undefined])
  expect(checkPackage(withFiles(set[0]!)).findings.filter(({ file }) => file === READER)).toEqual(checkPackage(refund).findings.filter(({ file }) => file === READER))
})
