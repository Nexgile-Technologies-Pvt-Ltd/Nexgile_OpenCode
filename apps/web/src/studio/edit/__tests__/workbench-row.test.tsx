/** "A workbench with a shell" among the tools of an agent (TOL-4): what stands there, and what a press does to the file. */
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
import { WorkbenchRow } from '../WorkbenchRow'
import { example } from './examples'

setupI18n()
const READER = 'agents/letter-reader.yaml'
const refund = example('refund')
const having = (value: Json): PackageFiles => {
  const done = edit(refund, { do: 'setField', file: READER, path: ['workbench'], value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const formOf = (files: PackageFiles, more: Partial<Editing> = {}, file = READER) => {
  const { model } = readPackage(files).package
  const findings = checkPackage(files).findings
  const editing = { files, model, findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['sbx']), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={file} path={[]} title="Letter reader" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}
const OWN = 'data-own-workbench'

describe('the row', () => {
  test('stands among the tools, off, and says what it is; the generic form offers no second one', () => {
    const html = formOf(refund)
    expect(html).toContain(`${OWN}="off"`)
    expect(html.slice(html.indexOf('data-field="tools"')).indexOf(OWN)).toBeGreaterThan(0)
    expect(textOf(html)).toContain('A workbench with a shell Commands, files and programs in a sealed box of its own')
    expect(html).not.toContain('data-more-field="workbench"')
    expect(html).not.toContain('data-field="image"')
  })

  test('that is on says what is installed and how long the folder stays, and keeps the rest folded in', () => {
    const html = formOf(having({ image: 'python', keep: '14d' }))
    expect(html).toContain(`${OWN}="on"`)
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-label="Python, 14 days: what is on the workbench, what it reaches, and how long its folder stays"[^>]*>Python, 14 days</)
    expect(html).not.toContain('data-field="keep"')
  })

  test('without the two that have to be there it asks for them, and nothing is filled in', () => {
    const unready: Array<Record<string, string>> = [{}, { image: 'python' }, { keep: '14d' }, { image: 'cobol', keep: '14d' }]
    for (const value of unready) {
      const html = formOf(having(value))
      for (const field of ['image', 'keep']) expect(html).toContain(`data-field="${field}"`)
      expect(html).not.toContain('what is on the workbench')
    }
    const said = textOf(formOf(having({})))
    expect(said).toMatch(/What is installed on it Missing/)
    expect(said).toMatch(/How long its folder stays with the case Missing/)
  })

  test('is offered only where the group is on, and what the package has shows in any case', () => {
    expect(formOf(refund, { groupsOn: new Set() })).not.toContain(OWN)
    expect(formOf(refund, { groupsOn: new Set() })).not.toContain('data-more-field="workbench"')
    expect(formOf(having({ image: 'node', keep: '1d' }), { groupsOn: new Set() })).toContain(`${OWN}="on"`)
  })

  test('says what the check says about it, and is shut off while nothing can be changed', () => {
    const html = formOf(having('yes'), { isLocked: true })
    expect(html.slice(html.indexOf(`${OWN}="on"`))).toMatch(/role="switch" aria-checked="true"[^>]*disabled=""/)
    expect(textOf(html)).toMatch(/of its own Here stands the text &quot;yes&quot;, but it has to be a group of fields\./)
  })
})

test('a press puts nothing but the switch into the file, and the next one takes it out with all of it', () => {
  const pressed: Array<Json | undefined> = []
  const press = (value: Json | undefined) => {
    let row: SwitchRowProps | undefined
    const Probe = () => {
      row = WorkbenchRow({ value, disabled: false, problem: null, onSet: (next) => pressed.push(next), children: null }).props as SwitchRowProps
      return null
    }
    renderToStaticMarkup(<I18nextProvider i18n={i18n}><Probe /></I18nextProvider>)
    row!.onTurn()
  }
  press(undefined)
  press({ image: 'python', keep: '14d', commands: 20 })
  expect(pressed).toEqual([{}, undefined])
})
