/** packages/agent-spec/fixtures/v1/bills in TypeScript: three judges that are programs of the package, in Python and in JavaScript. */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, date, decimal, judge, judgeProgram, list, money, optional, role, testCase, text } from '@nexgile/adk'

const SCRIPTS = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/bills/scripts')
const program = (name: string) => readFileSync(join(SCRIPTS, name), 'utf8')

const billReader = agent('bill-reader', {
  title: 'Reads bills',
  role: 'You read the bills that suppliers send.',
  instructions: 'Write down the number, both dates, each line with its amount, and the total, as they stand in the bill.\nWork out nothing yourself.\n',
  model: 'main',
  mode: 'read',
  tools: [],
  input: { bill: text({ maxLength: 20_000 }) },
  output: {
    number: text({ maxLength: 40 }),
    ordered: optional(date()),
    delivered: optional(date()),
    lines: list({ text: text({ maxLength: 200 }), amount: decimal({ currency: 'EUR' }) }, { maxItems: 200 }),
    total: decimal({ currency: 'EUR' }),
  },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 3,
  maxToolCalls: 0,
  timeout: '2m',
})

export const adds = judgeProgram('sums', { language: 'python', text: program('sums.py') })
export const sums = judge('sums', {
  title: 'Sums are right',
  description: 'The amounts of all lines together are the total. A program adds them.',
  code: { program: adds, values: { tolerance: '0.01' } },
  sees: [],
  severity: { critical: 0 },
  for: 'every_test',
})
const dates = judge('dates', {
  title: 'Dates are in order',
  code: { program: judgeProgram('dates', { language: 'javascript', text: program('dates.js') }), values: { order: ['ordered', 'delivered'] }, limits: { seconds: 5, memoryMb: 128 } },
  sees: [],
  for: 'every_test',
})
const shape = judge('shape', {
  title: 'Shape and rules',
  code: { program: judgeProgram('shape', { language: 'python', text: program('shape.py') }), values: { needed: ['number', 'lines', 'total'], pattern: '^INV-[0-9]{4}$', most: '5000' } },
  sees: [],
  scale: { levels: ['Four mistakes or more.', 'Three mistakes.', 'Two mistakes.', 'One mistake.', 'Everything is as it has to be.'] },
  goodFrom: 5,
  severity: { high: 2, medium: 4 },
  realWork: ['run', 'answer'],
})

export default agentPackage({
  name: 'bills',
  version: '1.0.0',
  title: 'Bills of suppliers',
  description: 'One agent reads the bills of suppliers. Programs of this package say whether it read them right, and no model is asked.',
  owner: role('accounting-lead'),
  models: { main: { description: 'Reads the bills.' } },
  contents: [
    billReader, sums, dates,
    testCase('two-lines', {
      title: 'Two lines',
      agent: billReader,
      input: { bill: 'INV-0001, ordered 2 March 2026, delivered 5 March 2026. Lamp 120.00, bulb 4.50. Total 124.50 euros.' },
      expect: { output: ['${output.total} == decimal("124.50")'], judges: [{ judge: shape }] },
    }),
    testCase('with-a-discount', {
      title: 'A line with a discount',
      agent: billReader,
      input: { bill: 'INV-0002, ordered 3 March 2026. Chair 200.00, discount -20.00. Total 180.00 euros.' },
      expect: { output: ['len(${output.lines}) == 2'], judges: [{ judge: shape, goodFrom: 4 }] },
    }),
  ],
})
