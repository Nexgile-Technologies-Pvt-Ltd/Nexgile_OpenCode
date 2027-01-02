/** Which files say that words of a model stand in them (docs/agents/written-by-ai.md): only those into which a text of an agent has come, by whatever way. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readMark } from '@nexgile/agent-spec/ai-mark'
import { MemoryGateway, MemoryWorkflows, ScriptedModel } from '../../testing/index.ts'
import { packageWith, workflowFile } from './made-up.ts'

const LONG = 'The parcel came three weeks late, and the lamp in it was broken. We would pay the whole amount back, and say sorry for it.'
/** Its reason is a text here, and no word of a list. */
const READER = readFileSync(join(import.meta.dir, '../../../../agent-spec/fixtures/v1/refund/agents/letter-reader.yaml'), 'utf8').replace(/enum: \[broken, [^\]]*\]/, 'maxLength: 500')
const READ = '- { id: read, title: Read, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }'
const INPUT = { invoiceId: 'R-1', amount: '40.00', day: '2026-12-28', list: ['a'] }
/** A step that writes one file, with these values for its places. */
const file = (id: string, more: string) => `- { id: ${id}, title: ${id}, kind: write-file, name: ${id}, ${more} }`

/** By the name of each file: what it says about itself. */
async function marksOf(steps: string, { reason = LONG, more = [], input = INPUT }: { reason?: string; more?: Array<[string, string]>; input?: Record<string, unknown> } = {}) {
  const workflows = new MemoryWorkflows(packageWith(workflowFile('flow', steps), ...more, ['agents/letter-reader.yaml', READER]), {
    gateway: new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ invoiceId: 'R-1', amount: '40.00', status: 'paid' }) } }, actions: {} }),
    models: new ScriptedModel(() => JSON.stringify({ amount: '40.00', reason })),
  })
  const run = await workflows.run('flow', input as never)
  expect(run).toMatchObject({ result: 'done', problem: null })
  return Object.fromEntries(workflows.writtenFiles.all.map(({ file: { name, aiMark }, bytes }) => {
    const found = readMark(bytes)
    expect(found).toEqual(aiMark)
    return [name, found?.share ?? null]
  }))
}

test('a file says it when a text of an agent stands in it, and not when only its number or a name does', async () => {
  const steps = [
    READ,
    file('letter', 'content: "Hello. {{why}}", with: { why: "${steps.read.output.reason}" }'),
    file('between', 'content: "{{all}}", with: { all: "Invoice ${input.invoiceId}: ${steps.read.output.reason} Bye." }'),
    file('numbers', `content: "{{who}} gets {{amount}}. ${LONG}", with: { who: "\${input.invoiceId}", amount: "\${steps.read.output.amount}" }`),
    file('page', 'as: html, content: "{{why}}", with: { why: "${steps.read.output.reason}" }'),
    file('plain', 'as: md, content: "{{why}}", with: { why: "${steps.read.output.reason}" }'),
  ].join('\n')
  expect(await marksOf(steps)).toEqual({ 'letter.docx': 'part', 'between.docx': 'part', 'numbers.docx': null, 'page.html': 'part', 'plain.md': null })
  expect(await marksOf(steps, { reason: 'late' })).toEqual({ 'letter.docx': null, 'between.docx': null, 'numbers.docx': null, 'page.html': null, 'plain.md': null })
})

test('also when steps between them have handed it on, and as a row of a table', async () => {
  expect(await marksOf([
    READ,
    '- { id: put, title: Put, kind: data, results: { rows: { each: "${input.list}", fields: { lamp: "${item}", why: "${steps.read.output.reason}" } }, lamps: { each: "${input.list}", fields: { lamp: "${item}" } }, loud: "lower(${steps.read.output.reason})" } }',
    file('table', 'rows: "${steps.put.output.rows}"'),
    file('lamps', 'rows: "${steps.put.output.lamps}"'),
    file('quiet', 'content: "{{why}}", with: { why: "${steps.put.output.loud}" }'),
  ].join('\n'))).toEqual({ 'table.xlsx': 'part', 'lamps.xlsx': null, 'quiet.docx': 'part' })
})

test('a workflow that only writes the letter hears that its text comes from an agent', async () => {
  const inner = workflowFile('send', `${file('inside', 'content: "{{why}}", with: { why: "${input.invoiceId}" }')}\n${file('other', 'content: "{{why}}", with: { why: "${input.amount}" }')}`)
  const call = (why: string) => `- { id: call, title: Call, kind: workflow, workflow: send, with: { invoiceId: "${why}", amount: "\${input.amount}", day: "\${input.day}", list: [] } }`
  expect(await marksOf(`${READ}\n${call('${steps.read.output.reason}')}`, { more: [inner] })).toEqual({ 'inside.docx': 'part', 'other.docx': null })
  // the same length, and the customer wrote it
  expect(await marksOf(`${READ}\n${call('${input.invoiceId}')}`, { more: [inner], input: { ...INPUT, invoiceId: LONG } })).toEqual({ 'inside.docx': null, 'other.docx': null })
})

test('an action hears that the text that it gets comes from an agent, and nothing of a number', async () => {
  const gateway = new MemoryGateway({ reads: {}, actions: { 'book-refund': { key: ['invoiceId'], run: () => ({ refundId: 'F-1' }) } } })
  const act = (id: string, text: string) => `- { id: ${id}, title: ${id}, kind: action, action: book-refund, with: { invoiceId: "${text}", amount: "\${steps.read.output.amount}" } }`
  const steps = [READ, act('long', '${steps.read.output.reason}'), act('number', 'R-${steps.read.output.amount}'), act('input', `\${input.invoiceId} ${LONG}`)].join('\n')
  const workflows = new MemoryWorkflows(packageWith(workflowFile('flow', steps), ['agents/letter-reader.yaml', READER]), { gateway, models: new ScriptedModel(() => JSON.stringify({ amount: '40.00', reason: LONG })) })
  expect(await workflows.run('flow', INPUT as never)).toMatchObject({ result: 'done', problem: null })
  expect(gateway.requests.map(({ requestKey, aiWords }) => [requestKey, aiWords])).toEqual([['long', true], ['number', undefined], ['input', undefined]])
})
