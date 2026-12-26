/** What a run may hold: the results of its steps, in the memory of a program that works for every area. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, randomFrom } from '../../testing/index.ts'
import { Holding, MOST_HELD, MOST_RESULT, sizeOf, tooLarge } from '../held.ts'
import { flow } from './made-up.ts'

const RUN = 'run-flow'
const MB = 1_000_000

/** Reads that answer as many megabytes as their id says: `9-a` has 9 MB. */
function gateway(asked: string[] = []): MemoryGateway {
  return new MemoryGateway({
    reads: {
      'get-invoice': {
        run: ({ invoiceId }) => {
          asked.push(String(invoiceId))
          return { invoiceId, amount: '40.00', status: 'paid', customerId: 'x'.repeat(Math.round(Number.parseFloat(String(invoiceId)) * MB)) }
        },
      },
    },
    actions: { 'book-refund': { key: ['invoiceId'], run: ({ invoiceId }) => ({ refundId: `G-${String(invoiceId)}`, note: 'x'.repeat(Number.parseFloat(String(invoiceId)) * MB) }) } },
  })
}
const read = (id: string, invoice: string, more = '') => `{ id: ${id}, title: ${id}, kind: read, read: get-invoice, with: { invoiceId: "${invoice}" }${more} }`
const make = (steps: string, more?: string, asked: string[] = []) => new MemoryWorkflows(flow(steps, more), { gateway: gateway(asked) })
const ends = (workflows: MemoryWorkflows) => Object.fromEntries(workflows.record.of(RUN, 'step.finished').map(({ step, result, problem }) => [step, problem?.code ?? result]))
const messageOf = (workflows: MemoryWorkflows, step: string) => workflows.record.of(RUN, 'step.finished').find(event => event.step === step)?.problem?.message

describe('the size of a value', () => {
  test('is the length of its JSON in bytes, without the signs before quotation marks and line breaks', () => {
    const random = randomFrom(7)
    const any = (depth: number): Json => {
      const kind = random.below(depth > 3 ? 5 : 7)
      if (kind === 0) return null
      if (kind === 1) return random.below(2) === 0
      if (kind === 2) return random.below(1e9) / 100
      if (kind < 5) return random.pick(['', 'Müller', '東京 1-2-3', '🙂 done', 'plain'])
      const many = Array.from({ length: random.below(5) }, () => any(depth + 1))
      return kind === 5 ? many : Object.fromEntries(many.map((one, index) => [`näme ${index}`, one]))
    }
    for (let time = 0; time < 3_000; time++) {
      const value = any(0)
      const exact = Buffer.byteLength(JSON.stringify(value))
      // an object without names and one with: at most one sign beside it for each object
      expect(Math.abs(sizeOf(value) - exact)).toBeLessThanOrEqual((JSON.stringify(value).match(/\{/g) ?? []).length)
    }
  })
  test('what is far too large is not counted to its end', () => {
    const text = 'x'.repeat(MB)
    const value = Array.from({ length: 1_000 }, () => text)
    expect(sizeOf(value, 3 * MB)).toBeLessThan(5 * MB)
    expect(sizeOf(value)).toBe(1_000 * (MB + 2) + 1_001)
  })
  test('the limit itself fits, one byte more does not', () => {
    expect(tooLarge('It', 'x'.repeat(MOST_RESULT - 2))).toBeNull()
    expect(tooLarge('It', 'x'.repeat(MOST_RESULT - 1))?.message).toStartWith('[too_much_data] It has more than 20 MB, and no step hands on more. Ask the system for fewer rows')
    // three bytes for each sign
    expect(tooLarge('It', '東'.repeat(7 * MB))).not.toBeNull()
  })
  test('counts what is held: a result in place of an earlier one, and what nobody can use any more', () => {
    const holding = new Holding('')
    const run = new Map<string, number>()
    const item = new Map<string, number>()
    holding.keep(run, 'a', 30 * MB)
    holding.keep(run, 'a', 20 * MB)
    holding.keep(item, 'b', 25 * MB)
    expect(holding.whyFull(item, MOST_HELD)).toBeNull()
    expect(holding.take(item, 'c', 'x'.repeat(5 * MB), MOST_HELD)?.message).toBe(
      '[too_much_data] This result has 5 MB, and the run holds 45 MB already. 50 MB fit. The largest here: "b" with 25 MB. Ask the system for fewer rows or fields, and hand on only what a later step needs.',
    )
    // what was not taken does not count, and one more in place of its own earlier one fits
    expect(holding.take(item, 'b', 'x'.repeat(19 * MB), MOST_HELD)).toBeNull()
    expect(holding.take(item, 'c', 'x'.repeat(10 * MB), MOST_HELD)).toBeNull()
    // taken is taken: nothing beside it gets the same room
    expect(holding.take(item, 'd', 'x'.repeat(MB), MOST_HELD)).toMatchObject({ code: 'too_much_data' })
    // what an agent, a person or another run did stands
    expect(holding.take(item, 'd', 'x'.repeat(MB / 4 - 2), MOST_HELD)).toBeNull()
    holding.keep(item, 'c', 11 * MB)
    expect(holding.whyFull(item, MOST_HELD)?.message).toStartWith('[too_much_data] The run holds 50.3 MB of results, and 50 MB fit, so it begins nothing more. The largest here: "b" with 19 MB, "c" with 11 MB.')
    // what is done because of a failure has 10 MB more, also when the run holds more than it may
    expect(holding.whyFull(item, holding.forFailure())).toBeNull()
    holding.keep(item, 'e', 20 * MB)
    expect(holding.take(item, 'f', 'x'.repeat(9 * MB), holding.forFailure())).toBeNull()
    holding.free(item)
    expect(holding.whyFull(run, MOST_HELD)).toBeNull()
    expect(holding.take(run, 'c', 'x'.repeat(19 * MB), MOST_HELD)).toBeNull()
  })
  test('what the items of a loop hand on is one result', () => {
    const holding = new Holding('')
    const held = new Map<string, number>()
    expect(holding.add(held, 'all', 'x'.repeat(12 * MB), MOST_HELD)).toBeNull()
    expect(holding.add(held, 'all', 'x'.repeat(9 * MB), MOST_HELD)?.message).toBe('[too_much_data] This item hands on 9 MB, and the others 12 MB already. 20 MB fit into one result. Ask the system for fewer rows or fields, and hand on only what a later step needs.')
    expect(holding.add(held, 'all', 'x'.repeat(7 * MB), MOST_HELD)).toBeNull()
    holding.keep(held, 'before', 28 * MB)
    expect(holding.add(held, 'other', 'x'.repeat(5 * MB), MOST_HELD)?.message).toContain('This item hands on 5 MB, and the run holds 47 MB already. 50 MB fit.')
    expect(held.get('all')).toBe(19 * MB + 4)
  })
})

describe('a run that would hold too much', () => {
  test('one result may have 20 MB and not more', async () => {
    const workflows = make(`- ${read('fits', '19.9')}\n- ${read('not', '20')}\n- ${read('after', '0')}`)
    const run = await workflows.run('flow')
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'too_much_data', details: { step: 'not' } } })
    expect(ends(workflows)).toEqual({ fits: 'done', not: 'too_much_data' })
    expect(messageOf(workflows, 'not')).toStartWith('The result of this step has more than 20 MB')
  })

  test('one after the other: the step that does not fit any more says how much there is and which are the largest', async () => {
    const asked: string[] = []
    const workflows = make(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, index) => `- ${read(id, index === 1 ? '2' : `9-${id}`)}`).join('\n'), undefined, asked)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'too_much_data', details: { step: 'g' } } })
    expect(ends(workflows)).toEqual({ a: 'done', b: 'done', c: 'done', d: 'done', e: 'done', f: 'done', g: 'too_much_data' })
    expect(messageOf(workflows, 'g')).toMatch(/^This result has 9 MB, and the run holds 47 MB already\. 50 MB fit\. The largest here: "a" with 9 MB, "c" with 9 MB, "d" with 9 MB\./)
    expect(asked).toHaveLength(7)
  })

  test('what a loop reads and does not hand on is gone after each item', async () => {
    const steps = `- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 2, max: 99, steps: [${read('look', '${item}')}], output: { of: "\${steps.look.output.invoiceId}" } }`
    const workflows = make(steps, 'output: { all: "${steps.all.output}" }')
    const list = Array.from({ length: 20 }, (_, index) => `9-${index}`)
    expect(await workflows.run('flow', { list })).toMatchObject({ result: 'done', output: { all: list.map(of => ({ of })) } })
  })

  test.each([1, 3])('and what it hands on is one result: an item that does not fit any more fails, %d at once', async at => {
    const asked: string[] = []
    const steps = `- { id: all, title: All, kind: each, items: "\${input.list}", at_once: ${at}, max: 99, steps: [${read('look', '${item}')}], output: { of: "\${steps.look.output.customerId}" } }\n- ${read('after', '0')}`
    const workflows = make(steps, undefined, asked)
    const run = await workflows.run('flow', { list: ['9-a', '9-b', '9-c', '0-d', '9-e'] })
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'items_failed', details: { step: 'all' } } })
    expect(run.problem!.message).toBe('2 of 5 items failed: 3, 5. The first one: This item hands on 9 MB, and the others 18 MB already. 20 MB fit into one result. Ask the system for fewer rows or fields, and hand on only what a later step needs.')
    expect(asked).toHaveLength(5)
    // the ones that fit stand in the report of the step
    const report = workflows.record.of(RUN, 'step.finished').at(-1) as unknown as { output: { result: string }[] }
    expect(report.output.map(({ result }) => result)).toEqual(['done', 'done', 'failed', 'done', 'failed'])
  })

  test('items side by side never hold more together than the run may, in whatever order they come', async () => {
    const steps = `- { id: all, title: All, kind: each, items: "\${input.list}", at_once: 9, max: 99, steps: [${read('look', '${item}')}, ${read('again', '${item}', ', after: [look]')}], output: { of: "\${steps.again.output.invoiceId}" } }`
    const workflows = make(steps)
    const run = await workflows.run('flow', { list: Array.from({ length: 9 }, (_, index) => `8-${index}`) })
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'items_failed' } })
    const done = workflows.record.of(RUN, 'step.finished').filter(({ step, result }) => step !== 'all' && result === 'done').length
    expect(done).toBeGreaterThanOrEqual(6)
  })

  test('each round of a "repeat" begins without the results of the one before', async () => {
    const steps = `- { id: again, title: Again, kind: repeat, max: 12, until: "\${steps.look.output.status} == 'open'", steps: [${read('look', '9')}] }`
    const workflows = make(steps)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'max_reached' } })
    expect(Object.values(ends(workflows)).filter(end => end === 'done')).toHaveLength(12)
  })

  test('"on_failure" reacts to it like to every failure, and what it does then has room', async () => {
    const big = ['a', 'b', 'c', 'd', 'e'].map(id => `- ${read(id, `9-${id}`)}`).join('\n')
    const workflows = make(`${big}\n- ${read('f', '9', `, on_failure: { steps: [${read('small', '1')}], then: continue }`)}\n- ${read('after', '2')}`)
    expect(await workflows.run('flow')).toMatchObject({ result: 'done' })
    expect(ends(workflows)).toMatchObject({ e: 'done', f: 'too_much_data', small: 'done', after: 'done' })
  })

  test('also the steps of the workflow for a failure have room, and what an item could not hand on is gone', async () => {
    const big = ['a', 'b', 'c', 'd', 'e'].map(id => `- ${read(id, `9-${id}`)}`).join('\n')
    const workflows = make(`${big}\n- ${read('f', '9')}`, `on_failure: { steps: [${read('small', '3')}, ${read('more', '9')}] }`)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { details: { step: 'f' } } })
    // 45 MB, and 10 MB for them
    expect(ends(workflows)).toMatchObject({ f: 'too_much_data', small: 'done', more: 'done' })
  })

  test('what an action has done does not become undone: the step behind it does not begin', async () => {
    const big = ['a', 'b', 'c', 'd', 'e'].map(id => `- ${read(id, `9-${id}`)}`).join('\n')
    const asked: string[] = []
    const workflows = make(`${big}\n- { id: act, title: Act, kind: action, action: book-refund, with: { invoiceId: "9-act", amount: "1.00" } }\n- ${read('after', '0')}`, undefined, asked)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'too_much_data', details: { step: 'after' } } })
    expect(ends(workflows)).toMatchObject({ act: 'done', after: 'too_much_data' })
    expect(messageOf(workflows, 'after')).toStartWith('The run holds 54 MB of results, and 50 MB fit, so it begins nothing more.')
    expect(asked).not.toContain('0')
  })

  test('the output of the run is a result too', async () => {
    const workflows = make(`- ${read('a', '9')}`, 'output: { one: "${steps.a.output}", two: "${steps.a.output}", three: "${steps.a.output}" }')
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'too_much_data', message: expect.stringMatching(/^The output of the run has more than 20 MB/) } })
  })

  test('a step does not get more than one result may have', async () => {
    const all = '${steps.a.output.customerId}'
    const workflows = make(`- ${read('a', '9')}\n- ${read('b', `${all}${all}${all}`)}`)
    expect(await workflows.run('flow')).toMatchObject({ result: 'failed', problem: { code: 'too_much_data', message: expect.stringMatching(/^What goes into this step has more than 20 MB/) } })
  })
  test('the limits stand in the guide', async () => {
    const guide = await Bun.file(new URL('../../../../../docs/agents/interpreter.md', import.meta.url)).text()
    expect(guide).toContain(`Also what goes into one step | ${MOST_RESULT / MB} MB |`)
    expect(guide).toContain(`with the input of the run | ${MOST_HELD / MB} MB |`)
  })
})
