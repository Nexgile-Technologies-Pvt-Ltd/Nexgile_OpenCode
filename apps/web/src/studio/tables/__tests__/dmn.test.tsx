/** What the page says about a DMN file, and the table that it opens (#1768). In the browser: apps/web/e2e/studio/dmn.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readDmn, writeDmn, type DmnRead } from '@nexgile/agent-spec/dmn'
import { readDraft } from '@nexgile/agent-spec/tables'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { begunWith, DmnFound } from '../DmnDialog'
import { withTable } from '../rule-file'
import { FILE as RULE, madeUp, PATH } from './made-up'

setupI18n()
const words = (found: DmnRead) => {
  const plain = renderToStaticMarkup(<I18nextProvider i18n={i18n}><DmnFound found={found} onOpen={() => {}} /></I18nextProvider>).replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll(/\s+/g, ' ').trim()
  expect(plain).not.toMatch(/\{\{|studio\.|undefined|\[object/)
  return plain
}
const FILE = `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" name="x" namespace="y">
  <decision id="a" name="Discount"><informationRequirement><requiredDecision href="#b"/></informationRequirement><decisionTable hitPolicy="ANY">
    <input label="Amount"><inputExpression typeRef="number"><text>a + b</text></inputExpression></input><input label="Since"><inputExpression typeRef="time"><text>since</text></inputExpression></input>
    <output name="percent" typeRef="number"><outputValues><text>one, two</text></outputValues><defaultOutputEntry><text>x</text></defaultOutputEntry></output><output name="why" typeRef="string"/>
    ${'<rule><inputEntry><text>> limit</text></inputEntry><inputEntry><text>-</text></inputEntry><outputEntry><text>5</text></outputEntry><outputEntry><text/></outputEntry></rule>'.repeat(22)}
  </decisionTable></decision>
  <decision id="b" name="Customer kind"><literalExpression><text>1</text></literalExpression></decision>
  <decision id="c" name="Points"><decisionTable hitPolicy="COLLECT" aggregation="SUM"><output/></decisionTable></decision>
  <businessKnowledgeModel id="d" name="Instalment"/>
</definitions>`

describe('what the page says about a DMN file', () => {
  test('each thing that is not the same here is said before the table opens', () => {
    const page = words(readDmn(FILE, { oneRow: true }))
    for (const sentence of [
      'The file has one table that can be opened.', 'Discount 22 rows, 4 columns', 'In the file, several rows may fit', 'It needs the decision Customer kind. A workflow has to ask for it first', 'The file calculates Amount (a + b).',
      'Since has a type that no column here has (time).', 'The values that percent can have were not understood (one, two).', 'why is empty in 22 rows. The result is optional here.', 'The result of percent in all other cases was not understood (x).',
      '22 cells were not understood.', 'Row 1, Amount: > limit', '2 more cells were not understood.', 'Not taken over', 'Customer kind : This is calculated in the file', 'Points : The table joins its rows in a way that no table here can (COLLECT SUM).', 'Instalment : This is a function',
    ]) expect(page).toContain(sentence)
  })

  test('every reason to refuse a file has a sentence', () => {
    for (const why of ['too_large', 'letters', 'doctype', 'not_xml', 'no_dmn', 'no_decision'] as const) expect(words({ ok: false, why, line: 7 }).length).toBeGreaterThan(20)
    for (const why of ['policy', 'no_table', 'no_rows', 'no_results', 'uneven', 'too_many_rows', 'too_many_columns'] as const) expect(words({ ok: true, tables: [], left: [{ title: 'X', why, text: '1001' }] })).toContain('No decision of this file can be taken over.')
  })
})

test('a table of this page goes into a file and comes back as a new one that somebody has begun', () => {
  const { rule } = madeUp()
  const files = new Map([[PATH, new TextEncoder().encode(RULE)]])
  const found = readDmn(writeDmn(rule).text)
  if (!found.ok) throw new Error(found.why)
  expect(words(found)).toContain('All of it is taken over.')
  const { file, begun } = begunWith(found.tables[0]!, { name: 'who approves.dmn', files, version: 4, day: '2027-01-02' })
  // the project has a rule with this name already
  expect([file.rule.id, file.text, begun.base, file.rule.state, file.rule.source]).toEqual([`${rule.id}-2`, '', 4, 'draft', { kind: 'document', ref: 'who approves.dmn' }])
  const { draft, head } = begun.table!
  const { table } = readDraft(head!, draft)
  expect(table?.rows).toEqual(rule.table.rows)
  expect(withTable(file, table!, { input: rule.input, output: rule.output }).text).toContain('ref: who approves.dmn')
})
