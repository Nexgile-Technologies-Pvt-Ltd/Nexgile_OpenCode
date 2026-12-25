/**
 * A workflow that decides about something that the area hides (SHP-3): its steps hold a sign, and what decides has to know the value. The
 * content checks are the real ones, with their values in memory.
 */
import { describe, expect, test } from 'bun:test'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import type { ContentPlace, Json, JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions } from '../../testing/index.ts'
import { holdsSigns, knownValues } from '../hidden.ts'
import { flow, packageWith, workflowFile } from './made-up.ts'

const RUN = 'run-flow'
const GERMAN = 'DE89370400440532013000'
const FRENCH = 'FR1420041010050500013M02606'
const WHO = 'jo@acme.test'
/** In a shape that is known, and in no text of this file as a whole. */
const PASSWORD = `ghp_${'a1B2'.repeat(9)}`
const CASE = { areaId: 'finance', caseId: 'case-1' }

/** The rules of an area as the guide shows them: an address is hidden from models alone, and an IBAN everywhere. */
function area() {
  const { places } = DEFAULT_CONTENT_POLICY
  const content = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => ({ ...DEFAULT_CONTENT_POLICY, places: { ...places, to_model: { ...places.to_model, email: 'hide' } } }) })
  const asKept = async <T extends Json>(value: T, place: ContentPlace = 'input') => (await content.check({ ...CASE, place, value })).value as Json as T
  return { content, asKept }
}
const end = (id: string, more = '') => `{ id: ${id}, title: E, kind: end, result: ${id}${more} }`
const choose = (when: string) => `- { id: is, title: I, kind: choose, branches: [{ id: yes, title: Y, when: "${when}", steps: [${end('hit')}] }], otherwise: { title: N, steps: [${end('miss')}] } }`
/** Everything that a run leaves behind: what the engine keeps for a restart, the record, and the rows of the steps. */
const left = ({ engine, record, journal, questions }: MemoryWorkflows): string => JSON.stringify([[...engine.store.runs.get(RUN)!.kept], record.events, [...journal.runs.values()], questions.asked])
const resultOf = async (workflows: MemoryWorkflows, input: JsonObject) => {
  const run = await workflows.run('flow', input)
  return (run.engine.output as { end: { result: string } } | null)?.end?.result ?? run.problem?.code
}

describe('a condition about a value that is hidden', () => {
  test.each([
    ['starts_with(${input.invoiceId}, \\"DE\\")', GERMAN, FRENCH, 'input'],
    ['matches(${input.invoiceId}, \\"^DE[0-9]{20}$\\")', GERMAN, FRENCH, 'input'],
    [`\${input.invoiceId} == \\"${GERMAN}\\"`, GERMAN, FRENCH, 'input'],
    ['len(${input.invoiceId}) == 22', GERMAN, FRENCH, 'input'],
    [`one_of(\${input.invoiceId}, \\"x\\", \\"${WHO}\\")`, WHO, 'ann@acme.test', 'to_model'],
    ['contains(${input.list}, \\"jo@acme.test\\")', [WHO, 'x'], ['x', 'ann@acme.test'], 'to_model'],
    ['starts_with(${input.invoiceId}, \\"Pay to DE89\\")', `Pay to ${GERMAN}.`, `Pay to ${FRENCH}.`, 'input'],
  ] as const)('%s', async (when, yes, no, place) => {
    for (const [value, result] of [[yes, 'hit'], [no, 'miss']] as const) {
      const { content, asKept } = area()
      const field = typeof value === 'string' ? 'invoiceId' : 'list'
      const input = await asKept({ [field]: value as Json }, place)
      expect(JSON.stringify(input)).toContain(' 1 kfzqt]')
      const workflows = new MemoryWorkflows(flow(choose(when)), { content })
      expect(await resultOf(workflows, input)).toBe(result)
      for (const secret of [GERMAN, FRENCH, WHO, 'ann@acme.test']) expect(left(workflows)).not.toContain(secret)
    }
  })

  test('one side is hidden from the model and the other came from a system', async () => {
    const { content, asKept } = area()
    const steps = `- { id: mail, title: M, kind: read, read: get-invoice, with: { invoiceId: A } }
${choose('${steps.mail.output.customerId} == ${input.invoiceId}')}`
    const customerId = await asKept(WHO, 'to_model')
    const workflows = new MemoryWorkflows(flow(steps), { content, gateway: new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ invoiceId: 'A', amount: '1.00', status: 'paid', customerId }) } } }) })
    expect(await resultOf(workflows, { invoiceId: WHO })).toBe('hit')
  })

  test('the "when" of a step, and the "until" of each round of a loop', async () => {
    let looks = 0
    const { content, asKept } = area()
    const workflows = new MemoryWorkflows(
      flow(`- { id: skipped, title: S, kind: end, result: wrong, when: "not starts_with(\${input.invoiceId}, \\"DE\\")" }
- { id: again, title: A, kind: repeat, max: 3, until: "\${steps.one.output.status} == \\"paid\\" and starts_with(\${input.invoiceId}, \\"DE\\")", steps: [{ id: one, title: O, kind: read, read: get-invoice, with: { invoiceId: A } }], output: {} }
- ${end('last', ', when: "starts_with(${input.invoiceId}, \\"DE\\")"')}`),
      { content, gateway: new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ invoiceId: 'A', amount: '1.00', status: looks++ === 0 ? 'open' : 'paid' }) } } }) },
    )
    expect(await resultOf(workflows, await asKept({ invoiceId: GERMAN }))).toBe('last')
    expect(workflows.record.of(RUN, 'step.finished').map(({ step, result }) => `${step} ${result}`)).toEqual(['skipped skipped', 'one/1 done', 'one/2 done', 'again done', 'last done'])
  })

  test('an item of a list, each with its own value', async () => {
    const { content, asKept } = area()
    const workflows = new MemoryWorkflows(
      flow(`- { id: all, title: A, kind: each, items: "\${input.list}", max: 10, at_once: 3, steps: [{ id: one, title: O, kind: read, read: get-invoice, when: "starts_with(\${item}, \\"DE\\")", with: { invoiceId: A } }], output: { read: "\${steps.one.output.status}" } }`, 'output: { all: "${steps.all.output}" }'),
      { content, gateway: new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ invoiceId: 'A', amount: '1.00', status: 'paid' }) } } }) },
    )
    const run = await workflows.run('flow', await asKept({ list: [GERMAN, FRENCH, 'DE is no account', GERMAN] }))
    expect(run.output).toEqual({ all: [{ read: 'paid' }, {}, { read: 'paid' }, { read: 'paid' }] })
  })

  test('that cannot be told says so without the value', async () => {
    const { content, asKept } = area()
    const workflows = new MemoryWorkflows(flow(choose('number(${input.invoiceId}) > 5')), { content })
    const run = await workflows.run('flow', await asKept({ invoiceId: GERMAN }))
    expect(run).toMatchObject({ result: 'failed', problem: { code: 'expression' } })
    expect(left(workflows)).not.toContain(GERMAN)
  })

  test('a key or a token stays a sign', async () => {
    const { content, asKept } = area()
    const input = await asKept({ invoiceId: `Key ${PASSWORD}` })
    expect(input.invoiceId).not.toContain(PASSWORD)
    for (const [when, result] of [[`contains(\${input.invoiceId}, \\"${PASSWORD}\\")`, 'miss'], ['starts_with(${input.invoiceId}, \\"Key \\")', 'hit'], ['is_missing(${input.invoiceId})', 'miss']] as const) {
      expect(await resultOf(new MemoryWorkflows(flow(choose(when)), { content }), input)).toBe(result)
    }
  })

  test('without a hidden value no step is made for it', async () => {
    const { content } = area()
    const steps = async (input: JsonObject) => {
      const workflows = new MemoryWorkflows(flow(choose('starts_with(${input.invoiceId}, \\"DE\\")')), { content })
      await workflows.run('flow', input)
      return [...workflows.engine.store.runs.get(RUN)!.kept.keys()].map((name) => name.replace('step:', ''))
    }
    expect(await steps({ invoiceId: 'DE-7 [see 1 above]' })).toEqual(['@begin', 'is', 'hit', 'is@end', '@end'])
    expect(await steps(await area().asKept({ invoiceId: GERMAN }))).toContain('is@branch-1')
  })
})

const APPROVED = `state: approved
source: { kind: document, ref: made-up.pdf }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`
const ASKS = 'input: { type: object, properties: { iban: { type: string, maxLength: 34 } }, required: [iban] }'
const rule = (id: string, output: string, way: string): [string, string] => [`ontology/rules/${id}.yaml`, `id: ${id}\ntitle: ${id}\ndescription: Where the money goes.\n${ASKS}\n${output}\n${way}\n${APPROVED}`]
const TABLE = rule('own-bank', 'output: { type: object, properties: { own: { type: boolean }, to: { type: string } }, required: [own, to] }', `table:
  fits: first
  rows:
    - { id: ours, when: { iban: ${GERMAN} }, then: { own: true, to: "\${input.iban}" } }
  otherwise: { own: false, to: "Account \${input.iban}, not ours" }`)
const EXPRESSIONS = rule('country', 'output: { type: object, properties: { german: { type: boolean }, small: { type: string } }, required: [german, small] }', 'expressions: { german: \'starts_with(${input.iban}, "DE")\', small: "lower(${input.iban})" }')

describe('a rule about a value that is hidden', () => {
  const decide = (id: string) => workflowFile('flow', `- { id: it, title: I, kind: rule, rule: ${id}, with: { iban: "\${input.invoiceId}" } }`, 'output: { says: "${steps.it.output}" }')

  test.each([
    [GERMAN, 'ours', { own: true, to: '[iban 1 kfzqt]' }],
    [FRENCH, 'otherwise', { own: false, to: 'Account [iban 1 kfzqt], not ours' }],
  ])('a table, with %s', async (iban, row, says) => {
    const { content, asKept } = area()
    const workflows = new MemoryWorkflows(packageWith(TABLE, decide('own-bank')), { content })
    expect(await workflows.run('flow', await asKept({ invoiceId: iban }))).toMatchObject({ result: 'done', output: { says } })
    expect(workflows.record.of(RUN, 'rule.decided')).toMatchObject([{ rule: 'own-bank', row, input: { iban: '[iban 1 kfzqt]' }, output: says }])
    expect(left(workflows)).not.toContain(iban)
  })

  test('expressions, also when they write the value in another way', async () => {
    const { content, asKept } = area()
    const workflows = new MemoryWorkflows(packageWith(EXPRESSIONS, decide('country')), { content })
    expect(await workflows.run('flow', await asKept({ invoiceId: GERMAN }))).toMatchObject({ result: 'done', output: { says: { german: true, small: '[iban 1 kfzqt]' } } })
    expect(left(workflows).toLowerCase()).not.toContain(GERMAN.toLowerCase())
  })

  test('a key or a token stays a sign', async () => {
    const { content, asKept } = area()
    const workflows = new MemoryWorkflows(packageWith(EXPRESSIONS, decide('country')), { content })
    const input = await asKept({ invoiceId: PASSWORD })
    expect(await workflows.run('flow', input)).toMatchObject({ result: 'done', output: { says: { german: false, small: input.invoiceId!.toLowerCase() } } })
    expect(left(workflows)).not.toContain(PASSWORD)
  })

  test('one that does not fit the rule is refused without the value', async () => {
    const { content, asKept } = area()
    const workflows = new MemoryWorkflows(packageWith(TABLE, decide('own-bank')), { content })
    expect(await workflows.run('flow', await asKept({ invoiceId: `my account ${GERMAN} at the bank` }))).toMatchObject({ result: 'failed', problem: { code: 'input' } })
    expect(left(workflows)).not.toContain(GERMAN)
  })
})

test('an event is heard by its true key, which is told to be hidden', async () => {
  const { content, asKept } = area()
  const steps = '- { id: paid, title: P, kind: wait, event: paid, key: "${input.invoiceId}", deadline: 3d }'
  for (const [input, isHidden] of [[await asKept({ invoiceId: GERMAN }), true], [{ invoiceId: 'R-7' }, false]] as const) {
    const workflows = new MemoryWorkflows(flow(steps), { content })
    const key = isHidden ? GERMAN : 'R-7'
    let waited: unknown
    const run = await workflows.play(await workflows.start('flow', input), async ({ waits, tell }) => {
      if (waits.length === 0) return false
      waited = { ...waits[0], scope: undefined, until: undefined }
      return (await tell.call(workflows, 'paid', key, {})) > 0
    })
    expect(run.result).toBe('done')
    expect(waited).toMatchObject({ event: 'paid', key, isHidden })
    if (isHidden) expect(left(workflows)).not.toContain(key)
  }
})

describe('a stop of the process', () => {
  const steps = `${choose('starts_with(${input.invoiceId}, \\"DE\\")')}`

  test.each(['before', 'during', 'after'] as const)('%s each step: the same end, and it was decided once', async (place) => {
    const { content, asKept } = area()
    const input = await asKept({ invoiceId: GERMAN })
    for (let stop = 1; stop < 8; stop++) {
      const workflows = new MemoryWorkflows(flow(steps), { content })
      workflows.engine.stopAt(stop, place)
      expect(await resultOf(workflows, input)).toBe('hit')
      expect(workflows.record.of(RUN, 'step.finished').map(({ step }) => step)).toEqual(['hit', 'is'])
    }
  })

  test('a run that began before this goes on as it has decided', async () => {
    const { content, asKept } = area()
    const input = await asKept({ invoiceId: GERMAN })
    const workflows = new MemoryWorkflows(flow(steps), { content })
    const start = workflows.startOf('flow', input)
    await workflows.engine.start({ runId: RUN, program: 'workflow@1', input: start as unknown as Json })
    expect((await workflows.play(RUN)).engine.output).toMatchObject({ end: { result: 'miss' } })
  })
})

test('a run that goes back does not keep a step whose condition was about another value', async () => {
  const { content, asKept } = area()
  const booked: Json[] = []
  let looks = 0
  let customerId: string = await asKept<string>(GERMAN)
  const other: string = await asKept<string>(FRENCH)
  const options: MemoryWorkflowsOptions = {
    content,
    gateway: new MemoryGateway({
      looksAgain: true,
      reads: { 'get-invoice': { run: () => ({ invoiceId: 'A', amount: '1.00', status: 'paid', customerId }) } },
      actions: {
        'book-refund': {
          key: ['invoiceId'],
          refuses: () => {
            if (looks++ === 0) customerId = other
            return null
          },
          run: (input) => {
            booked.push(input)
            return { refundId: 'G-1' }
          },
        },
      },
    }),
    functions: async () => ({ kind: 'done', output: 1 }),
  }
  const workflows = new MemoryWorkflows(
    flow(`- { id: r, title: R, kind: read, read: get-invoice, with: { invoiceId: A } }
- { id: german, title: G, kind: code, connection: own, function: sum, version: "1", output: { type: integer }, when: "starts_with(\${steps.r.output.customerId}, \\"DE\\")" }
- { id: b, title: B, kind: action, action: book-refund, with: { invoiceId: A, amount: "\${steps.r.output.amount}" } }`),
    options,
  )
  await workflows.run('flow')
  expect(workflows.record.of(RUN, 'step.finished').map(({ step, result }) => `${step} ${result}`)).toEqual(['r done', 'german done', 'b canceled', 'r/back-1 done', 'german/back-1 skipped', 'b/back-1 done'])
  expect(booked).toHaveLength(1)
})

describe('the values of signs', () => {
  test('each value is looked through once', () => {
    let reads = 0
    const list = { get text() { reads++; return '[iban 1 kfzqt]' } }
    expect([holdsSigns(list), holdsSigns(list), reads]).toEqual([true, true, 1])
    expect([null, 7, true, 'no sign', '[iban 1]', {}, []].map(holdsSigns)).toEqual([false, false, false, false, false, false, false])
  })

  test('what is made of them has the signs again, the longer value first', async () => {
    const { content, asKept } = area()
    const [short, long]: string[] = [await asKept('a@b.test', 'to_model'), await asKept('a@b.test.example', 'to_model')]
    const { value, hide } = await knownValues(content, CASE, [short, long, 5])
    expect(value).toEqual(['a@b.test', 'a@b.test.example', 5])
    expect(hide({ to: 'A@B.TEST.EXAMPLE and a@b.test', of: [null, true, 5, { deep: 'xa@b.test' }] })).toEqual({ to: `${long} and ${short}`, of: [null, true, 5, { deep: `x${short}` }] })
  })

  test('an address with characters that mean something to a pattern', async () => {
    const { content, asKept } = area()
    const sign = await asKept<string>('jo+shop@acme.test', 'to_model')
    const { value, hide } = await knownValues(content, CASE, { from: sign })
    expect(value).toEqual({ from: 'jo+shop@acme.test' })
    expect(hide<string>('Re: jo+shop@acme.test, $& joshop@acme.test')).toBe(`Re: ${sign}, $& joshop@acme.test`)
  })

  test('a number that is a hidden value is its sign', async () => {
    const { content, asKept } = area()
    const { hide } = await knownValues(content, CASE, await asKept('Card 4111 1111 1111 1111'))
    expect([hide(4111111111111111), hide(4111)] as Json[]).toEqual(['[card 1 kfzqt]', 4111])
  })
})
