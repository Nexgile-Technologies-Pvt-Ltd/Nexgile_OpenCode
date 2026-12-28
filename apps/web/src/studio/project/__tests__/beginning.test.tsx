/** What a new project begins with (TMS-2), without a browser. In the browser: apps/web/e2e/studio/templates.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { NO_APPS } from '@nexgile/agent-spec/apps'
import { TEMPLATE_IDS, TEMPLATES } from '@nexgile/agent-spec/templates'
import { StudioProjectCreate } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { BEGINNINGS, filesOf, type Beginning } from '../beginning'
import { BeginningChoice } from '../NewProjectDialog'
import { checkFiles } from '../check'

setupI18n()

const asMap = (files: readonly { path: string; content: string }[]) => new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))
const headOf = async (beginning: Beginning, title: string) => {
  const files = await filesOf(beginning, title)
  const { read, findings } = checkFiles(asMap(files), NO_APPS)
  const head = read.ok ? read.package.model.manifest : undefined
  return { files, findings, name: head?.name, title: head?.title }
}

test('nothing, and then the templates with the words and in the order of the command and of the guide', () => {
  expect(Object.keys(BEGINNINGS)).toEqual(['empty', ...TEMPLATE_IDS])
  for (const { id, title, description, when, whenNot } of TEMPLATES) {
    const words = BEGINNINGS[id]
    expect([words.title, words.text, words.when!, words.whenNot!].map((key) => i18n.t(key))).toEqual([title, description, when, whenNot])
  }
})

test('one choice of six, each with its own words, and none while the project is being made', () => {
  const render = (chosen: Beginning, disabled = false) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><BeginningChoice chosen={chosen} disabled={disabled} onChoose={() => {}} /></I18nextProvider>)
  const html = render('handover')
  expect(html.match(/type="radio"/g)).toHaveLength(6)
  expect(html.match(/checked=""/g)).toHaveLength(1)
  expect(html).toMatch(/value="handover"[^>]*checked=""|checked=""[^>]*value="handover"/)
  // An empty project has no "when"
  expect(html.match(/Take it when:/g)).toHaveLength(5)
  expect(html).not.toMatch(/<fieldset[^>]* disabled/)
  expect(render('empty', true)).toMatch(/<fieldset[^>]* disabled/)
})

describe('the files of version 1', () => {
  test('an empty project has none', async () => {
    expect(await filesOf('empty', 'Refund a customer')).toEqual([])
  })
  test.each([...TEMPLATE_IDS])('%s: a package without a finding, called as the project is, that the service takes', async (id) => {
    const { files, findings, ...head } = await headOf(id, 'Refund a customer')
    expect(findings).toEqual([])
    expect(head).toEqual({ name: 'refund-a-customer', title: 'Refund a customer' })
    expect(StudioProjectCreate.safeParse({ title: 'Refund a customer', files }).success).toBe(true)
    expect(files.filter(({ path }) => path.startsWith('tests/')).length).toBeGreaterThanOrEqual(10)
  })
  // What a person may type as the name of a project, and what a package can be called
  test.each([
    ['Prüfe: die "Rechnung" # 7', 'prufe-die-rechnung-7'],
    ['返金の確認', 'maker-reviewer'],
    ['true', 'true'],
    ['- 12', '12'],
    ['null: {a}', 'null-a'],
    ['x'.repeat(200), 'x'.repeat(40)],
    ['🙂 ${secrets.key}', 'secrets-key'],
  ])('the name %p', async (title, name) => {
    const { findings, ...head } = await headOf('maker-reviewer', title)
    expect({ name: head.name, title: head.title }).toEqual({ name, title })
    expect(findings).toEqual([])
  })
})
