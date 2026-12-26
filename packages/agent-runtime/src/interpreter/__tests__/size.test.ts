/** How large the values of a run may be. A run that goes over it fails at the step that does, and every other run goes on. */
import { describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions, ScriptedModel, SystemSays } from '../../testing/index.ts'
import { flow, packageWith, workflowFile } from './made-up.ts'

const MILLION = 1_000_000
/** Gives a text of as many characters as it is asked for, in units of 100,000. */
const functions: MemoryWorkflowsOptions['functions'] = async ({ input }) => {
  const { of } = input as { of: number }
  return { kind: 'done', output: { text: 'x'.repeat(of * 100_000) } }
}
const TEXT = 'output: { type: object, properties: { text: { type: string } }, required: [text] }'
/** A step that gives a text of so many million characters. */
const gives = (id: string, of: number, more = '') => `- { id: ${id}, title: G, kind: code, connection: own, function: make, version: "1", with: { of: ${of * 10} }, ${TEXT}${more} }`
const LONG = (id: string) => `\${steps.${id}.output.text}`

/** The step at which the run failed, and why. The largest thing that the record of the run got to see comes with it. */
async function fails(pkg: Parameters<typeof play>[0], options?: MemoryWorkflowsOptions, input?: JsonObject) {
  const { workflows, run } = await play(pkg, options, input)
  expect(run.result).toBe('failed')
  const { code, message, details } = run.problem!
  return { code, message, step: (details as { step: string } | undefined)?.step, workflows }
}
async function play(pkg: ConstructorParameters<typeof MemoryWorkflows>[0], options: MemoryWorkflowsOptions = {}, input: JsonObject = {}) {
  const workflows = new MemoryWorkflows(pkg, { functions, ...options })
  return { workflows, run: await workflows.run('flow', input) }
}
const lengthOf = (value: Json) => JSON.stringify(value).length
const largest = ({ journal }: MemoryWorkflows) => Math.max(...[...journal.steps.values()].flatMap(({ input, output }) => [lengthOf(input), lengthOf(output)]))

describe('one value', () => {
  test('a text that doubles with each step ends at the step that makes it too large, and nothing of that is written', async () => {
    const steps = Array.from({ length: 30 }, (_, i) => `- { id: s${i}, title: S, kind: repeat, max: 1, until: "true", steps: [{ id: w${i}, title: W, kind: wait, for: 1m }], output: { text: "${i === 0 ? 'x'.repeat(1000) : LONG(`s${i - 1}`).repeat(2)}" } }`).join('\n')
    const { code, message, step, workflows } = await fails(flow(steps))
    // 1,000 characters, fourteen times twice as many: 16 million
    expect([code, step, workflows.journal.stepsOf('run-flow').s14, workflows.journal.stepsOf('run-flow').s15]).toEqual(['value_too_large', 's15', 'done', 'failed'])
    expect(message).toBe('output.text: This would hold more than 20 million characters, and no value of a run may be larger. Hand on only the fields that are needed, or a part of the list at a time.')
    expect(largest(workflows)).toBeLessThan(20 * MILLION)
  })

  const invoice = { invoiceId: 'R-1', amount: '40.00', status: 'paid' }
  const gateway = new MemoryGateway({ reads: { 'get-invoice': { run: () => invoice } }, actions: { 'book-refund': { key: ['invoiceId'], run: () => ({ refundId: 'G-1' }) } } })
  const inner = workflowFile('inner', '- { id: look, title: Look, kind: wait, for: 1m }')
  const doubled = `${LONG('big')}${LONG('big')}`
  test.each([
    ['the input of a read', `- { id: it, title: It, kind: read, read: get-invoice, with: { invoiceId: "${doubled}" } }`, 'with.invoiceId'],
    ['the input of an action', `- { id: it, title: It, kind: action, action: book-refund, with: { invoiceId: "${doubled}", amount: "1.00" } }`, 'with.invoiceId'],
    ['the input of a function, from two texts that each fit', `- { id: it, title: It, kind: code, connection: own, function: make, version: "1", with: { a: "${LONG('big')}", b: "${LONG('big')}" }, ${TEXT} }`, 'with.b'],
    ['the input of a rule', `- { id: it, title: It, kind: rule, rule: refund-allowed, with: { amount: "40.00", status: "${doubled}" } }`, 'with.status'],
    ['the input of an agent', `- { id: it, title: It, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: "${doubled}" } }`, 'with.letter'],
    ['the input of a workflow', `- { id: it, title: It, kind: workflow, workflow: inner, with: { list: ["${LONG('big')}", "${LONG('big')}"] } }`, 'with.list.1'],
    ['a question', `- { id: it, title: It, kind: ask, to: role:finance-lead, question: "What about ${doubled}?", form: [{ id: note, label: Note, kind: text, required: true }], deadline: 2h }`, 'question'],
    ['the output of a round', `- { id: it, title: It, kind: repeat, max: 1, until: "true", steps: [{ id: w, title: W, kind: wait, for: 1m }], output: { text: "${doubled}" } }`, 'output.text'],
    ['the condition of a step', `- { id: it, title: It, kind: wait, for: 1m, when: "len('${'x'.repeat(10)}') > 5" }\n- { id: that, title: T, kind: wait, for: 1m }\n- { id: more, title: M, kind: read, read: get-invoice, with: { invoiceId: "${doubled}" } }`, 'with.invoiceId'],
  ])('%s', async (_, step, place) => {
    const steps = `${gives('big', 12)}\n${step}`
    const { code, message, workflows } = await fails(packageWith(workflowFile('flow', steps), inner), { gateway, models: new ScriptedModel(() => '{"amount":"40.00","reason":"late"}') })
    expect([code, message]).toEqual(['value_too_large', expect.stringMatching(new RegExp(`^${place.replaceAll('.', '\\.')}: This would hold more than 20 million characters`))])
    expect(largest(workflows)).toBeLessThan(13 * MILLION)
  })

  test('the output of one item, and of all items together, whichever is faster', async () => {
    const each = (max: number, output: string, of: number) => `- { id: it, title: It, kind: each, items: "\${input.list}", at_once: 3, max: ${max}, steps: [${gives('part', of).slice(2)}], output: { text: "${output}" } }`
    const list = (length: number) => ({ list: Array.from({ length }, (_, i) => String(i)) })
    const one = await fails(flow(each(3, LONG('part').repeat(2), 12)), {}, list(3))
    expect([one.code, one.message]).toEqual(['items_failed', expect.stringContaining('3 of 3 items failed: 1, 2, 3. The first one: output.text: This would hold more than 20 million characters')])
    const all = await fails(flow(each(5, LONG('part'), 6)), {}, list(5))
    expect([all.code, all.step, all.message]).toEqual(['value_too_large', 'it', 'What the step gives for its 5 items would hold more than 20 million characters, and no value of a run may be larger. Let it give only the fields that are used later.'])
    expect(largest(all.workflows)).toBeLessThan(7 * MILLION)
    const fits = await play(flow(each(3, LONG('part'), 6)), {}, list(3))
    expect([fits.run.result, largest(fits.workflows) > 18 * MILLION]).toEqual(['done', true])
  })

  test('what stands in the record of a step whose items failed', async () => {
    const steps = `- { id: it, title: It, kind: each, items: "\${input.list}", at_once: 1, max: 6, steps: [${gives('part', 6).slice(2)}, { id: look, title: L, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }], output: { text: "${LONG('part')}" } }`
    const says = new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => { if (invoiceId === '5') throw new SystemSays('refused', 'closed'); return invoice } } } })
    const { code, workflows } = await fails(flow(steps), { gateway: says }, { list: ['0', '1', '2', '3', '4', '5'] })
    expect([code, largest(workflows) > 18 * MILLION, largest(workflows) < 20 * MILLION]).toEqual(['items_failed', true, true])
    const report = [...workflows.journal.steps.values()].find(({ id }) => id === 'it')!.output as Array<{ result: string; output?: JsonObject }>
    expect(report.map(({ result, output }) => [result, output && 'text' in output])).toEqual([['done', true], ['done', true], ['done', true], ['done', false], ['done', false], ['failed', undefined]])
  })

  test('the output of a workflow, also of one that another one started', async () => {
    const [path, text] = workflowFile('inner', gives('big', 12), `output: { text: "${doubled}" }`)
    const alone = await fails(packageWith([path.replace('inner', 'flow'), text.replaceAll('inner', 'flow')]))
    expect([alone.code, alone.message]).toEqual(['value_too_large', expect.stringMatching(/^output\.text: This would hold more than 20 million/)])
    const outer = await fails(packageWith([path, text], workflowFile('flow', '- { id: it, title: It, kind: workflow, workflow: inner }')))
    expect([outer.code, outer.step, outer.message]).toEqual(['run_failed', 'it', expect.stringContaining('This would hold more than 20 million')])
  })

  test('what a function gives', async () => {
    const { code, message } = await fails(flow(gives('big', 21)))
    expect([code, message]).toEqual(['value_too_large', 'What the step gives would hold more than 20 million characters, and no value of a run may be larger. Let it give only the fields that are used later.'])
  })

  test('what a rule gives, out of an input that fits', async () => {
    const pkg = structuredClone(packageWith(workflowFile('flow', `${gives('big', 12)}\n- { id: it, title: It, kind: rule, rule: refund-allowed, with: { amount: "40.00", status: paid, note: "${LONG('big')}" } }`)))
    const rule = pkg.rules['refund-allowed']!
    rule.input.properties.note = { type: 'string' }
    for (const row of rule.table!.rows) row.then = { ...(row.then as JsonObject), reason: '${input.note}${input.note}' }
    const { code, workflows } = await fails(pkg)
    expect([code, workflows.record.of('run-flow', 'rule.decided')]).toEqual(['value_too_large', []])
  })

  test('the largest answer of a business system is handed on as before, twice in one value too', async () => {
    const lines = Array.from({ length: 80_000 }, (_, i) => ({ invoiceId: `R-${i}`, amount: '1200.50', status: 'paid', customer: 'c-7', note: 'Made up for a test of a long list.' }))
    const item = '{ type: object, properties: { invoiceId: { type: string }, amount: { type: string }, status: { type: string }, customer: { type: string }, note: { type: string } }, required: [invoiceId, amount, status, customer, note] }'
    const list = `output: { type: object, properties: { lines: { type: array, maxItems: 100000, items: ${item} } }, required: [lines] }`
    const code = (id: string, given: string) => `- { id: ${id}, title: C, kind: code, connection: own, function: ${id}, version: "1", with: ${given}, ${list} }`
    const { run, workflows } = await play(flow(`${code('all', '{}')}\n${code('again', '{ first: "${steps.all.output.lines}", second: "${steps.all.output}" }')}`, 'output: { all: "${steps.again.output}" }'), { functions: async ({ input }) => ({ kind: 'done', output: 'second' in input ? (input.second as Json) : { lines } }) })
    expect(run.result).toBe('done')
    expect(run.output as Json).toEqual({ all: { lines } })
    expect([lengthOf({ lines }) > 9.5 * MILLION, largest(workflows) > 19 * MILLION]).toEqual([true, true])
  })
})

describe('all that a run holds', () => {
  const eleven = Array.from({ length: 11 }, (_, i) => gives(`s${i}`, 9.9)).join('\n')
  const MESSAGE = 'The steps before this one have given more than 100 million characters together, and the run holds all of it. Let them give only the fields that are used later, or do a part of the work in a workflow of its own, which gives back only its output.'

  test('the step after it does not begin its work, and the steps that answer the failure do', async () => {
    const asked: unknown[] = []
    const counts: MemoryWorkflowsOptions['functions'] = async (call, signal) => {
      asked.push((call.input as JsonObject).of)
      return functions(call, signal)
    }
    const { code, message, step, workflows } = await fails(flow(`${eleven}\n${gives('last', 1)}`, `on_failure:\n  steps:\n    ${gives('help', 2).slice(0)}`), { functions: counts })
    expect([code, message, step]).toEqual(['run_too_large', MESSAGE, 'last'])
    expect(asked).toEqual([...Array(11).fill(99), 20])
    expect(workflows.journal.stepsOf('run-flow').help).toBe('done')
  })

  test('the steps of an `on_failure` can use one value more, and not as much as they want', async () => {
    const helps = Array.from({ length: 4 }, (_, i) => gives(`h${i}`, 9.9).slice(2)).join(', ')
    const { workflows } = await fails(flow(`${eleven}\n${gives('last', 1, `, on_failure: { steps: [${helps}], then: continue }`)}`))
    const { h0, h1, h2, h3 } = workflows.journal.stepsOf('run-flow')
    // the third is the one that goes over it
    expect([h0, h1, h2, h3]).toEqual(['done', 'done', 'done', 'failed'])
  })

  test('an `end` says how the case was decided all the same', async () => {
    const { run } = await play(flow(`${eleven}\n- { id: over, title: O, kind: end, result: paid, message: Paid. }`))
    expect(run.result).toBe('done')
  })

  test('what the steps of a loop or of another workflow gave does not count after it', async () => {
    const [part] = [gives('part', 9.9).slice(2)]
    const { run } = await play(packageWith(
      workflowFile('inner', gives('part', 9.9), 'output: { is: "${run.id}" }'),
      workflowFile('flow', `- { id: all, title: A, kind: each, items: "\${input.list}", at_once: 2, max: 20, steps: [${part}], output: { is: "\${index}" } }
- { id: more, title: M, kind: each, items: "\${input.list}", at_once: 2, max: 20, steps: [{ id: one, title: O, kind: workflow, workflow: inner }], output: { is: "\${steps.one.output.is}" } }
${gives('last', 1)}`)), {}, { list: Array.from({ length: 12 }, (_, i) => String(i)) })
    expect(run.result).toBe('done')
  })
})
