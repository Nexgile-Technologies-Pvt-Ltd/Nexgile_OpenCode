/** The scripted model as the agent that puts the turnover beside the chat (infra/dev/made-up-turnover.ts). */
import { describe, expect, test } from 'bun:test'
import { tellSheets } from '../../../packages/agent-runtime/src/agent-step/sheet-step.ts'
import { playMadeUpAgents } from '../made-up-agents.ts'
import { monthsIn } from '../made-up-turnover.ts'

const tools = ['list-turnover', 'show-sheet', 'read-sheet'].map((name) => ({ type: 'function', function: { name } }))
const LINES = [{ month: '2026-01', product: 'Lamps', amount: '42100.00' }, { month: '2026-01', product: 'Bulbs', amount: '-310.25' }, { month: '2026-02', product: 'Lamps', amount: '0.30' }]
const read = (lines: object = LINES) => `[source 1]\n<data-00ff source="List the turnover">\n${JSON.stringify(lines)}\n</data-00ff>`
const MADE = 'Sheet 1 stands beside the chat now, in version 1.'
const CHART = tellSheets({ there: [{ sheet: 1, title: 'Turnover', kind: 'chart', form: 'columns', version: 2, by: 'agent', lines: 3 }] as never, open: { sheet: 1, version: 2, about: '' } as never })
/** What the model says to a message, with the sheets that are there, after what its tools have answered. */
const says = (message: string, { sheets = '', answers = [] as string[] } = {}) => {
  const turn = playMadeUpAgents({ messages: [{ role: 'user', content: 'Good morning' }, { role: 'assistant', content: 'Hello' }, { role: 'user', content: [message, sheets, '[Sent on Monday, 4 January 2027, 09:02]'].filter(Boolean).join('\n\n') }, ...answers.map((content) => ({ role: 'tool', content }))], tools })
  return turn?.toolCalls ? { name: turn.toolCalls[0]!.name, ...(turn.toolCalls[0]!.arguments as Record<string, any>) } : turn?.content
}

test('it finds the time that somebody means', () => {
  for (const [text, first, last] of [
    ['the turnover by month', '2026-01', '2026-12'], ['in 2025', '2025-01', '2025-12'], ['2025 against 2026', '2025-01', '2026-12'], ['from March to June 2026', '2026-03', '2026-06'],
    ['von Januar bis März 2026', '2026-01', '2026-03'], ['June to March 2026', '2026-03', '2026-06'], ['2026-02 to 2026-04', '2026-02', '2026-04'], ['October 2025 to February 2026', '2025-10', '2026-02'], ['im Mai', '2026-05', '2026-05'],
  ] as const) expect([text, monthsIn(text)]).toEqual([text, { first, last }])
})

describe('a chart of the turnover', () => {
  test('it reads first, takes the numbers from the source, and says the sum to the cent', () => {
    const asked = 'Make me a chart of the turnover from January to February 2026.'
    expect(says(asked)).toEqual({ name: 'list-turnover', first: '2026-01', last: '2026-02' })
    expect(says(asked, { answers: [read()] })).toEqual({
      name: 'show-sheet', kind: 'chart', title: 'Turnover, 2026-01 to 2026-02', chart: { form: 'columns' },
      data: [{ source: 1, columns: [{ title: 'Month', field: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' }],
    })
    expect(says(asked, { answers: [read(), MADE] })).toBe('Beside the chat stands the turnover from 2026-01 to 2026-02. Together it is 41,790.05 EUR [source 1].')
  })

  test('in German too, and as a pie of the goods', () => {
    expect(says('Mach mir bitte eine Torte vom Umsatz 2026', { answers: [read()] })).toMatchObject({ kind: 'chart', title: 'Umsatz, 2026-01 bis 2026-02', chart: { form: 'pie' }, data: [{ columns: [{ title: 'Produkt', field: 'product' }, { title: 'Umsatz' }] }] })
  })

  test('nothing was sold, and a tool that refuses: it says so, and claims no chart', () => {
    expect(says('chart of the turnover of 2020', { answers: [read([])] })).toBe('The finance system has no turnover for this time.')
    expect(says('chart of the turnover', { answers: [read(), 'Nothing was put beside the chat. A pie cannot show a number below zero.'] })).toBe('I could not show it. A pie cannot show a number below zero.')
  })
})

describe('with a chart that is there', () => {
  test('the look of it changes without reading again', () => {
    expect(says('Make the lamps blue, please', { sheets: CHART })).toEqual({ name: 'show-sheet', sheet: 1, chart: { colours: { Lamps: 'blue' } } })
    expect(says('Now as a line', { sheets: CHART })).toEqual({ name: 'show-sheet', sheet: 1, chart: { form: 'line' } })
    expect(says('Now as a line', { sheets: CHART, answers: [MADE] })).toBe('I have changed how the chart looks. The numbers are the same.')
  })

  test('one more month is read and added, with the goods that are there and the colour that somebody wants with it', () => {
    const asked = 'Make the bars blue and add April.'
    expect(says(asked, { sheets: CHART })).toEqual({ name: 'list-turnover', first: '2026-04', last: '2026-04' })
    expect(says(asked, { sheets: CHART.replace('"Turnover"', '"Turnover: Lamps, Bulbs, 2026-01 to 2026-03"'), answers: [read()] })).toEqual({ name: 'show-sheet', sheet: 1, add: true, title: 'Turnover: Lamps, Bulbs, 2026-01 to 2026-04', data: [{ source: 1, columns: expect.any(Array), split: 'product', only: [{ field: 'product', is: ['Lamps', 'Bulbs'] }] }], chart: { colours: { Lamps: 'blue', Bulbs: 'blue' } } })
    expect(says('Und jetzt bitte Mai dazu', { sheets: CHART, answers: [read(), MADE] })).toBe('Erledigt. 2026-05 steht jetzt auch im Diagramm [source 1].')
    expect(says('Add December', { sheets: CHART, answers: [read([])] })).toBe('The finance system has no turnover for this time.')
  })

  test('only some of the goods is a new version of it, and another chart is a new sheet', () => {
    expect(says('Show only the lamps', { sheets: CHART, answers: [read()] })).toMatchObject({ name: 'show-sheet', sheet: 1, title: 'Turnover: Lamps, 2026-01 to 2026-02', data: [{ only: [{ field: 'product', is: ['Lamps'] }] }] })
    expect(says('Draw another chart of the turnover', { sheets: CHART, answers: [read()] })).toMatchObject({ kind: 'chart' })
  })

  test('the words that the Runtime adds are not taken for those of the person', () => expect(says('Hello', { sheets: CHART })).toStartWith('I can show you the turnover'))
})

test('a table, a report, a page and a drawing', () => {
  expect(says('the turnover as a table', { answers: [read()] })).toMatchObject({ kind: 'table' })
  expect(says('Write a report about the turnover', { answers: [read()] })).toMatchObject({ kind: 'document', text: expect.stringContaining('Together: **41,790.05 EUR**') })
  expect(says('Make a page of the turnover', { answers: [read()] })).toMatchObject({ kind: 'page', text: expect.stringContaining('<td>-310.25</td>') })
  expect(says('Show me how you do it, as a flow')).toMatchObject({ kind: 'diagram', text: expect.stringMatching(/^graph LR\n/) })
})
