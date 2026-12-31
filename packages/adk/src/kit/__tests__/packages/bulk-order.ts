/**
 * packages/agent-spec/fixtures/v1/bulk-order in TypeScript: a process that takes its data out of an Excel file. No agent reads the file, and no
 * model can get a number wrong.
 */
import { agentPackage, file, role, testCase, text, workflow } from '@nexgile/adk'

export const takeOrder = workflow(
  'take-order',
  {
    title: 'Take an order',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.number },
    triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-shop', kind: 'api' }],
    input: { number: text({ minLength: 1, maxLength: 40, title: 'Order number' }), file: file({ title: 'The order as an Excel file' }) },
    deadline: '1h',
  },
  (w) => {
    const order = w.data('order', (data) => {
      // The first row that has these headings. A title and an address may stand above it.
      const lines = data.rows('lines', w.input.file, {
        part: { heading: 'Part number' },
        pieces: { heading: 'Pieces', type: 'whole' },
        needed: { heading: 'Needed by', type: 'date', optional: true },
        remark: { heading: 'Remark', optional: true },
      }, { sheet: 'Order', language: 'de' }) // some customers write numbers as text, and they do it as in German
      // This sheet has two rows with headings, and no name above the numbers of the parts. Of all prices, only those of this order are taken.
      const prices = data.rows('prices', w.input.file, {
        number: { column: 'A' },
        price: { heading: 'Price, net', type: 'decimal' },
      }, { sheet: 2, header: 2, where: { number: lines.pick('part') } })
      const priced = data.each('priced', lines.mergedWith(prices, 'part = number', 'both'), (line) => ({ total: line.pieces.times(line.price) }))
      const total = data.result('total', priced.sum('total'))
      return { priced, total, without_price: lines.length().minus(priced.length()) }
    }, { title: 'Take the rows of the order', onFailure: 'stop' })
    w.end('taken', { id: 'done', title: 'Done' })
    return { lines: order.output.priced, total: order.output.total, without_price: order.output.without_price }
  },
)

export const twoSheets = testCase('two-sheets', {
  title: 'The rows of two sheets become lines with their amounts',
  workflow: takeOrder,
  input: {
    number: 'ORD-7',
    file: {
      name: 'order.xlsx',
      // Of a workbook, a test writes each sheet as CSV below a line with its name.
      text: `## Order
Order of Example Works
Delivery;Dock 4

Pieces;Part number;Needed by;Remark
1.200;00471;2027-03-31;"Call first; then deliver"
3;P-20;;
5;P-99;2027-04-02;

## Prices
;Agreed;Agreed
;Price, net;Price, gross
00471;0.05;0.06
P-20;12.50;14.88
`,
    },
  },
  expect: {
    result: 'taken',
    output: [
      ({ output }) => output.lines.length().is(2),
      '${output.total} == 97.50',
      ({ output }) => output.without_price.is(1),
      ({ output }) => output.lines.pick('part').joined(', ').is('00471, P-20'),
      ({ output }) => output.lines.where('remark').pick('remark').contains('Call first; then deliver'),
    ],
  },
})

export default agentPackage({
  name: 'bulk-order',
  version: '1.0.0',
  title: 'Take an order as an Excel file',
  description: 'A customer sends an order as an Excel file with the parts on one sheet and the agreed prices on another. The process takes the rows of both, puts them together and adds them up.',
  owner: role('purchasing-lead'),
  contents: [takeOrder, twoSheets],
})
