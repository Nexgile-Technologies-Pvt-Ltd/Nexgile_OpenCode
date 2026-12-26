/** What agents remember (#1773): in every case it is known whose memory it is, and no model says it. The first mistake is also in `codes.test.ts`. */
import { expect, test } from 'bun:test'
import { swap, write } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const [LEAD, CLERK, READER] = ['agents/lead.yaml', 'agents/clerk.yaml', 'agents/letter-reader.yaml']
const REMEMBERS = 'memory: { about: customerId, what: How the customer wants letters., keep: 180d }\n'
const remembers = (file: string, memory = REMEMBERS) => swap(file, 'model: main\n', `model: main\n${memory}`)
const FIELD = '    customerId: { type: string, minLength: 1, maxLength: 40 }\n'

test('a needed text or whole number of the input says whose memory it is', () => {
  expect(codes('credit', remembers(LEAD))).toEqual([])
  expect(codes('credit', remembers(LEAD), swap(LEAD, FIELD, '    customerId: { type: integer }\n'))).not.toContain(`MEMORY_WITHOUT_SUBJECT ${LEAD} memory.about`)
  // one memory for all cases needs no field, also with an agent that gets nothing
  expect(codes('credit', remembers(LEAD, 'memory: { what: How letters are written., keep: 180d }\n'))).toEqual([])
})

test('a field that is not there, may be missing, may be empty or is no name of anything', () => {
  const about = (...changes: [string, string][]) => found('credit', remembers(LEAD), ...changes.map(([from, to]) => swap(LEAD, from, to))).filter(({ code }) => code === 'MEMORY_WITHOUT_SUBJECT').map(({ message }) => message)
  expect(found('credit', remembers(LEAD, REMEMBERS.replace('customerId', 'customer')))[0]).toMatchObject({ code: 'MEMORY_WITHOUT_SUBJECT', file: LEAD, path: ['memory', 'about'], message: expect.stringContaining('has no field "customer"') })
  // names that every object of JavaScript has
  for (const name of ['constructor', 'toString', '__proto__']) expect([name, found('credit', remembers(LEAD, REMEMBERS.replace('customerId', name))).length > 0]).toEqual([name, true])
  expect(about(['  required: [customerId]', '  required: []'])).toEqual([expect.stringContaining('does not always have a value in "customerId"')])
  expect(about([FIELD, '    customerId: { type: string, nullable: true }\n'])).toEqual([expect.stringContaining('does not always have a value in "customerId"')])
  for (const type of ['{ type: boolean }', '{ type: string, format: file }', '{ type: array, maxItems: 3, items: { type: string } }']) expect([type, about([FIELD, `    customerId: ${type}\n`])]).toEqual([type, [expect.stringContaining('neither a text nor a whole number')]])
})

test('a helper: whoever asks it must have the same field, because a model writes the input of a helper', () => {
  expect(codes('credit', remembers(CLERK))).toEqual([])
  const [finding, ...others] = found('credit', remembers(CLERK, REMEMBERS.replace('customerId', 'note')))
  expect(others).toEqual([])
  expect(finding).toMatchObject({ code: 'MEMORY_WITHOUT_SUBJECT', file: LEAD, path: ['team', 'helpers', 3, 'agent'] })
  expect(finding!.message).toContain('What a model hands over does not say whose memory it is.')
  // without "about" there is nobody to be wrong about
  expect(codes('credit', remembers(CLERK, 'memory: { what: How notes are written., keep: 90d }\n'))).toEqual([])
})

test('a test says what is remembered about whom, exactly as the agent keeps it', () => {
  const alone = (memory: string) => write('tests/remembers.yaml', `id: remembers\ntitle: It remembers\nagent: letter-reader\nmemory: [${memory}]\ninput: { invoiceId: INV-1, letter: Broken. }\nexpect: { state: done }\n`)
  const own = remembers(READER, REMEMBERS.replace('customerId', 'invoiceId'))
  const shared = remembers(READER, 'memory: { what: How letters are written., keep: 90d }\n')
  const at = 'MEMORY_WITHOUT_SUBJECT tests/remembers.yaml memory[0]'
  expect(codes('refund', own, alone('{ agent: letter-reader, about: INV-1, text: Wants paper. }'))).toEqual([])
  expect(codes('refund', shared, alone('{ agent: letter-reader, text: Be short. }'))).toEqual([])
  expect(codes('refund', own, alone('{ agent: letter-reader, text: Wants paper. }'))).toEqual([at])
  expect(codes('refund', shared, alone('{ agent: letter-reader, about: INV-1, text: Wants paper. }'))).toEqual([at])
  expect(codes('refund', alone('{ agent: letter-reader, text: Wants paper. }'))).toEqual([at])
  // an agent that is not there is one mistake and not two
  expect(codes('refund', own, alone('{ agent: nobody, about: INV-1, text: Wants paper. }'))).toEqual(['UNKNOWN_NAME tests/remembers.yaml memory[0].agent'])
})
