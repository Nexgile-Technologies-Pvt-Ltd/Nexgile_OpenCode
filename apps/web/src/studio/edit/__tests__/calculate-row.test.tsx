/** "Calculate with code" among the tools of an agent (SBX-3): what stands there, and what a press does to the file. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { CalculateRow } from '../CalculateRow'
import { SwitchRow, type SwitchRowProps } from '../SwitchRow'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const READER = 'agents/letter-reader.yaml'
const refund = example('refund')
const withCalculate = (value: Json): PackageFiles => {
  const done = edit(refund, { do: 'setField', file: READER, path: ['calculate'], value })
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

describe('the row', () => {
  test('stands among the tools, off, and says what it is; the generic form offers no second one', () => {
    const html = formOf(refund)
    expect(html).toContain('data-calculate="off"')
    expect(html).toMatch(/role="switch" aria-checked="false"/)
    const tools = html.slice(html.indexOf('data-field="tools"'))
    expect(tools.indexOf('data-calculate')).toBeGreaterThan(0)
    expect(textOf(html)).toContain('Calculate with code Python in a sealed box, may draw charts')
    expect(html).not.toContain('data-more-field="calculate"')
    expect(html).not.toContain('data-field="seconds"')
  })

  test('that is on says how long a program may take, and keeps the limits folded in', () => {
    const html = formOf(withCalculate({ seconds: 60 }))
    expect(html).toMatch(/role="switch" aria-checked="true"/)
    expect(html).toMatch(/aria-expanded="false"[^>]*aria-label="60 s: what a program may take"[^>]*>60 s</)
    expect(html).not.toContain('data-field="seconds"')
  })

  test('without a time it says that it is missing, and nothing is filled in', () => {
    const html = formOf(withCalculate({}))
    expect(html).toContain('data-field="seconds"')
    expect(html).toContain('data-field="memory_mb"')
    expect(textOf(html)).toMatch(/Longest time, in seconds Missing/)
    expect(html).not.toContain('what a program may take')
  })

  test('is offered only where the group is on, and what the package has shows in any case', () => {
    expect(formOf(refund, { groupsOn: new Set() })).not.toContain('data-calculate')
    expect(formOf(refund, { groupsOn: new Set() })).not.toContain('data-more-field="calculate"')
    expect(formOf(withCalculate({ seconds: 60 }), { groupsOn: new Set() })).toContain('data-calculate="on"')
  })

  test('says what the check says about it, and is shut off while nothing can be changed', () => {
    const html = formOf(withCalculate('yes'), { isLocked: true })
    expect(html).toMatch(/role="switch" aria-checked="true"[^>]*disabled=""/)
    expect(textOf(html)).toMatch(/may draw charts Here stands the text &quot;yes&quot;, but it has to be a group of fields\./)
  })

  test('stands in no other form', () => {
    expect(formOf(refund, {}, 'workflows/refund.yaml')).not.toContain('data-calculate')
  })
})

test('a press puts nothing but the switch into the file, and the next one takes it out with its limits', () => {
  const pressed: Array<Json | undefined> = []
  const press = (value: Json | undefined) => {
    // the button is found in what the part gives back: there is no browser here
    const find = (node: unknown): { props: { role?: string; onClick(event: { detail: number }): void } } | null => {
      if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null
      if (typeof node !== 'object' || node === null || !('props' in node)) return null
      const one = node as { props: { role?: string; onClick(event: { detail: number }): void; children?: unknown } }
      return one.props.role === 'switch' ? one : find(one.props.children)
    }
    let button: ReturnType<typeof find> = null
    const Probe = () => {
      const made = CalculateRow({ value, disabled: false, problem: null, onSet: (next) => pressed.push(next), children: null })
      return SwitchRowProbe(made.props as SwitchRowProps)
    }
    const SwitchRowProbe = (props: SwitchRowProps) => {
      const made = SwitchRow(props)
      button = find(made)
      return made
    }
    renderToStaticMarkup(<I18nextProvider i18n={i18n}><Probe /></I18nextProvider>)
    for (const detail of [1, 2]) button!.props.onClick({ detail })
  }
  press(undefined)
  press({ seconds: 60, memory_mb: 256 })
  expect(pressed).toEqual([{}, undefined])
})
