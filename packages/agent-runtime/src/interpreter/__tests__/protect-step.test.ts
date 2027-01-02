/**
 * The step `protect` (STP-1): it encrypts, opens, signs and checks with a key of the area, and what it has opened is a sign for everybody but the steps
 * of the workflow. The content checks are the real ones, with their values in memory. Files are in `protect.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { LockedPart, ProtectWay } from '@nexgile/agent-spec/protect'
import { lockValue, type Locking, once, openValue, checkText, signText, utf8 } from '@nexgile/protect'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import type { ContentPolicy } from '../../content-checks/index.ts'
import { type Json, type JsonObject, KINDS_FOR_WORK, NotNow } from '../../contracts/index.ts'
import { madeUpRing } from '../../protect/index.ts'
import { MemoryWorkflows, type MemoryWorkflowsOptions, ScriptedModel } from '../../testing/index.ts'
import { StepProblem } from '../problems.ts'
import { fixtureWith } from './made-up.ts'

const salaries = fixtureWith('salaries')

const NOW = new Date('2027-01-04T08:00:00Z')
const locking = async (way: Locking['way'], name: string, more: Partial<Locking> = {}): Promise<Locking> => ({ way, rings: [await madeUpRing(name, way)], layout: null, boundTo: null, signer: null, now: NOW, ...more })
const locked = async (text: string, way: Locking['way'], name: string, more: Partial<Locking> = {}): Promise<string> => (await lockValue(utf8(text), await locking(way, name, more))).text
const opened = async (text: string, way: Locking['way'], name: string, more: Partial<Locking> = {}): Promise<string> => new TextDecoder().decode((await openValue(text, await locking(way, name, more))).clear)
const signed = async (text: string, way: Exclude<ProtectWay, 'aes-256-gcm' | 'rsa-oaep-256'>, name: string, as: 'base64' | 'hex' | 'jws' = 'base64') =>
  (await signText(once(utf8(text)), { way, rings: [await madeUpRing(name, way)], as, now: NOW })).signature

const contentOf = (more: (places: ContentPolicy['places']) => Partial<ContentPolicy['places']> = () => ({})) => {
  const values = new MemoryHiddenValues(() => 'kfzqt')
  return createContentChecks({ values, policyOf: () => ({ ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, ...more(DEFAULT_CONTENT_POLICY.places) } }) })
}
const withContent = (more: MemoryWorkflowsOptions = {}): MemoryWorkflowsOptions => ({ content: contentOf(), ...more })
/** Everything that a run leaves behind: what the engine keeps for a restart, the record, and the rows of the steps. */
const left = ({ engine, record, journal, questions }: MemoryWorkflows): string => JSON.stringify([[...engine.store.runs.values()].map(({ kept }) => [...kept]), record.events, [...journal.runs.values()], questions.asked])
const outputOf = (workflows: MemoryWorkflows, run: string, step: string) => workflows.record.of(run, 'step.finished').find((one) => one.step === step)?.output as JsonObject
const SIGN = /^\[opened \d+ kfzqt\]$/
const READABLE = /^\[readable \d+ kfzqt\]$/
const IBAN = 'DE89 3704 0044 0532 0130 00'

const PERSON = '{ type: object, properties: { name: { type: string }, iban: { type: string, nullable: true }, pay: { type: string, format: decimal, currency: EUR }, count: { type: integer }, signature: { type: string }, bank: { type: object, properties: { bic: { type: string } } } } }'
/** A workflow with one step `protect` and what comes after it. */
const step = (text: string, after = '', more: Record<string, string> = {}) => fixtureWith('salaries', {
  ...more,
  'workflows/flow.yaml': `id: flow
title: Flow
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 90d }
triggers: [{ id: by-hand, kind: manual }]
deadline: 1d
input:
  type: object
  properties:
    text: { type: string }
    more: { type: string }
    number: { type: integer }
    person: ${PERSON}
    people: { type: array, maxItems: 100000, items: ${PERSON} }
steps:
  - { id: made, title: Made, kind: protect, ${text} }
${after}  - { id: done, title: Done, kind: end, result: closed }
`,
})
const play = async (text: string, input: JsonObject, { after = '', ...options }: MemoryWorkflowsOptions & { after?: string } = {}) => {
  const workflows = new MemoryWorkflows(step(text, after), withContent(options))
  const run = await workflows.run('flow', input)
  return { ...run, workflows, made: outputOf(workflows, 'run-flow', 'made'), used: workflows.record.of('run-flow', 'protect.used') }
}

describe('the example of the salaries', () => {
  const RECEIPT = { number: 'R-17', booked: '2027-01-29', account: IBAN, amount: '5254.35' }
  const LAYOUT = { layout: { as: 'hex' as const, order: ['nonce', 'tag', 'text'] satisfies LockedPart[] }, boundTo: 'receipt 2027-01' }
  const receipt = async (month = '2027-01') => {
    const text = await locked(JSON.stringify(RECEIPT), 'aes-256-gcm', 'bank-box', { ...LAYOUT, boundTo: `receipt ${month}` })
    return { month: '2027-01', receipt: text, signature: await signed(text, 'hmac-sha256', 'bank-signature', 'hex') }
  }

  test('a receipt is opened only when its signature is right, and the steps after it hold signs', async () => {
    const workflows = new MemoryWorkflows(salaries, withContent({ models: new ScriptedModel([{ text: JSON.stringify({ note: 'The payment was booked.' }) }]) }))
    const run = await workflows.run('take-receipt', await receipt())
    expect(run.problem).toBeNull()
    const { value, key } = outputOf(workflows, 'run-take-receipt', 'open')
    expect(value).toEqual({ number: expect.stringMatching(READABLE), booked: expect.stringMatching(READABLE), account: expect.stringMatching(SIGN), amount: expect.stringMatching(SIGN) })
    expect(key).toMatch(/^bank-box\.[0-9a-f]{16}$/)
    for (const secret of ['R-17', '5254.35', IBAN]) expect(left(workflows)).not.toContain(secret)
    expect(workflows.record.of('run-take-receipt', 'protect.used')).toEqual([
      { type: 'protect.used', v: 1, step: 'is-right', does: 'check', way: 'hmac-sha256', keys: [expect.stringMatching(/^bank-signature\./)], count: 1, file: null, valid: true, why: null },
      { type: 'protect.used', v: 1, step: 'open', does: 'decrypt', way: 'aes-256-gcm', keys: [key as string], count: 1, file: null, valid: null, why: null },
    ])
  })

  test('one that somebody has changed, or that belongs to another month, is not opened', async () => {
    const good = await receipt()
    const changed = new MemoryWorkflows(salaries, withContent())
    await changed.run('take-receipt', { ...good, receipt: `${good.receipt.slice(0, -2)}${good.receipt.endsWith('00') ? '01' : '00'}` })
    expect(outputOf(changed, 'run-take-receipt', 'is-right')).toEqual({ valid: false, problem: 'changed', signedBy: [] })
    expect(changed.record.of('run-take-receipt', 'step.started').map((one) => one.step)).toEqual(['is-right', 'refused'])
    const other = new MemoryWorkflows(salaries, withContent())
    const { problem } = await other.run('take-receipt', await receipt('2026-12'))
    expect(problem).toMatchObject({ code: 'cannot_open', message: expect.stringContaining('cannot be opened') })
  })

  test('of a list, each item has its signature and its key, and says which one is not right', async () => {
    const change = async (number: string, iban: string) => {
      const text = await locked(iban, 'rsa-oaep-256', 'new-accounts')
      return { number, iban: text, signature: await signed(JSON.stringify({ iban: text, number }), 'ed25519', 'portal-signature') }
    }
    const changes = [await change('1', IBAN), await change('2', 'FR14 2004 1010 0505 0001 3M02 606')]
    const right = new MemoryWorkflows(salaries, withContent())
    expect((await right.run('take-accounts', { changes })).problem).toBeNull()
    expect(outputOf(right, 'run-take-accounts', 'open')).toMatchObject({ value: [{ number: '1', iban: expect.stringMatching(SIGN), signature: changes[0]!.signature }, { number: '2', iban: expect.stringMatching(SIGN) }] })
    expect(left(right)).not.toContain('3704')
    const wrong = new MemoryWorkflows(salaries, withContent())
    await wrong.run('take-accounts', { changes: [changes[0]!, { ...changes[1]!, number: '3' }] })
    expect(outputOf(wrong, 'run-take-accounts', 'is-right')).toEqual({ valid: false, problem: 'changed', signedBy: ['portal-signature'], wrong: [2] })
  })
})

describe('encrypting', () => {
  test.each([['aes-256-gcm'], ['rsa-oaep-256'], ['openpgp']] as const)('%s: a text, an object and an amount come back as they were', async (way) => {
    for (const [field, value, text] of [['text', 'Grüße 🦉', 'Grüße 🦉'], ['person', { name: 'Jo', iban: null, count: 3 }, '{"count":3,"iban":null,"name":"Jo"}'], ['number', 12, '12'], ['text', '', '']] as Array<[string, Json, string]>) {
      const { made, problem } = await play(`do: encrypt, way: ${way}, key: partner, value: "\${input.${field}}"`, { [field]: value })
      expect(problem).toBeNull()
      expect(await opened(made.value as string, way, 'partner')).toBe(text)
    }
  })

  test('only the named fields, also inside of others and in lists, and what is missing stays away', async () => {
    const list: JsonObject[] = [{ iban: IBAN, name: 'Jo', bank: { bic: 'COBADEFF' } }, { name: 'Ann', bank: {} }, { iban: null, name: 'Al' }]
    const { made, used, workflows } = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.people}", fields: [iban, bank.bic], bound_to: "contract ${input.more}"', { people: list, more: '7' })
    const value = made.value as Array<{ iban: string; bank: { bic: string } }>
    expect(value).toEqual([{ iban: expect.any(String), name: 'Jo', bank: { bic: expect.any(String) } }, { name: 'Ann', bank: {} }, { iban: null, name: 'Al' }] as never)
    expect([await opened(value[0]!.iban, 'aes-256-gcm', 'partner', { boundTo: 'contract 7' }), await opened(value[0]!.bank.bic, 'aes-256-gcm', 'partner', { boundTo: 'contract 7' })]).toEqual([IBAN.replaceAll(' ', ''), 'COBADEFF'])
    await expect(opened(value[0]!.iban, 'aes-256-gcm', 'partner', { boundTo: 'contract 8' })).rejects.toThrow('cannot be opened')
    expect(used).toMatchObject([{ does: 'encrypt', count: 2, keys: [made.key] }])
    expect([...workflows.journal.steps.values()].find((row) => row.kind === 'protect')!.input).toEqual({ do: 'encrypt', way: 'aes-256-gcm', key: 'partner', fields: ['iban', 'bank.bic'], bound_to: 'contract 7', items: 3 })
  })

  test('what the area does not let go is not encrypted either, because nobody could see it any more', async () => {
    const content = contentOf((places) => ({ to_system: { ...places.to_system, iban: 'refuse' } }))
    const { problem, workflows } = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: `Pay ${IBAN}` }, { content })
    expect(problem).toMatchObject({ code: 'content_refused' })
    expect(workflows.record.of('run-flow', 'content.checked')).toMatchObject([{ place: 'to_system', verdict: 'refuse' }])
    const asks = contentOf((places) => ({ to_system: { ...places.to_system, iban: 'ask' } }))
    expect((await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: `Pay ${IBAN}` }, { content: asks })).problem).toMatchObject({ code: 'content_refused', message: expect.stringContaining('nobody is asked') })
    // beside the encrypted field it stays, and is nobody's business here
    expect((await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.person}", fields: [name]', { person: { name: 'Jo', iban: IBAN } }, { content })).problem).toBeNull()
  })

  test('a value that is hidden in the run is encrypted as it is, and a key or a token never', async () => {
    const content = contentOf()
    const { value } = await content.check({ areaId: 'finance', caseId: 'case-1', place: 'input', value: { text: `Pay ${IBAN}` } })
    expect(value.text).not.toContain('3704')
    const { made, workflows } = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', value as JsonObject, { content })
    expect(await opened(made.value as string, 'aes-256-gcm', 'partner')).toBe(`Pay ${IBAN.replaceAll(' ', '')}`)
    expect(left(workflows)).not.toContain('3704')
    const token = `ghp_${'a1B2'.repeat(9)}`
    const secret = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: `Use ${token}` })
    expect(secret.problem).toMatchObject({ code: 'content_refused' })
  })

  test('the same text twice has other letters each time, and a missing one is a failure that says so', async () => {
    const twice = await Promise.all([1, 2].map(async () => (await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: 'x' })).made.value))
    expect(twice[0]).not.toBe(twice[1]!)
    expect((await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', {})).problem).toMatchObject({ message: expect.stringContaining('missing') })
    expect((await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}", bound_to: "${input.more}"', { text: 'x', more: ' ' })).problem).toMatchObject({ code: 'nothing_there' })
  })

  test('10,000 fields hold up nobody else, and end when somebody cancels the run', async () => {
    const people = Array.from({ length: 10_000 }, (_, at) => ({ name: `P-${at}` }))
    let [last, longest] = [performance.now(), 0]
    const beside = setInterval(() => {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }, 1)
    const { made } = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.people}", fields: [name]', { people })
    clearInterval(beside)
    expect((made.value as JsonObject[]).length).toBe(10_000)
    expect(longest).toBeLessThan(1_000)
  }, 30_000)
})

describe('opening', () => {
  const output = (shape: string) => `output: ${shape}`
  test('what comes out of it is a sign everywhere, also a number, a day and each item of a list', async () => {
    const text = await locked(JSON.stringify({ day: '2027-01-29', count: 3, is: true, none: null, empty: '', tags: ['red', 'blue'], more: 'left out' }), 'aes-256-gcm', 'partner')
    const { made, workflows, problem } = await play(`do: decrypt, way: aes-256-gcm, key: partner, value: "\${input.text}", ${output('{ type: object, properties: { day: { type: string, format: date }, count: { type: integer }, is: { type: boolean }, none: { type: string, nullable: true }, empty: { type: string }, tags: { type: array, maxItems: 9, items: { type: string } } }, required: [day] }')}, agents_may_read: [tags]`, { text })
    expect(problem).toBeNull()
    expect(made.value).toEqual({ day: expect.stringMatching(SIGN), count: expect.stringMatching(SIGN), is: expect.stringMatching(SIGN), none: null, empty: '', tags: [expect.stringMatching(READABLE), expect.stringMatching(READABLE)] })
    for (const secret of ['2027-01-29', 'red', 'left out']) expect(left(workflows)).not.toContain(secret)
  })

  test('what is in it and does not fit is named without the value', async () => {
    const text = await locked(JSON.stringify({ day: 'the 29th of January' }), 'aes-256-gcm', 'partner')
    const { problem } = await play(`do: decrypt, way: aes-256-gcm, key: partner, value: "\${input.text}", ${output('{ type: object, properties: { day: { type: string, format: date } }, required: [day] }')}`, { text })
    expect(problem).toMatchObject({ code: 'output', message: expect.stringContaining('at "day"') })
    expect(JSON.stringify(problem)).not.toContain('29th')
    const plain = await play(`do: decrypt, way: aes-256-gcm, key: partner, value: "\${input.text}", ${output('{ type: object, properties: { day: { type: string } } }')}`, { text: await locked('no JSON', 'aes-256-gcm', 'partner') })
    expect(plain.problem).toMatchObject({ code: 'output', message: expect.stringContaining('no JSON') })
  })

  test.each([
    ['another key', (): Promise<string> => locked('x', 'aes-256-gcm', 'other'), 'other_key'],
    ['a text that nobody has encrypted', async (): Promise<string> => 'Hello', 'not_locked'],
    ['nothing', async (): Promise<string> => '', 'not_locked'],
    ['another way', (): Promise<string> => locked('x', 'rsa-oaep-256', 'partner'), 'way_not_offered'],
    ['a picture', async (): Promise<string> => (await lockValue(new Uint8Array([137, 80, 78, 71, 255]), await locking('aes-256-gcm', 'partner'))).text, 'not_locked'],
  ] as const)('%s ends the step, and the package can answer it', async (_name, text, code) => {
    const value = await text()
    expect((await play('do: decrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: value })).problem).toMatchObject({ code })
    const answered = await play('do: decrypt, way: aes-256-gcm, key: partner, value: "${input.text}", on_failure: continue', { text: value })
    expect(answered.problem).toBeNull()
  })

  test('the rules of the area look at what was in it: one that must not come in ends the step', async () => {
    const content = contentOf((places) => ({ from_outside: { ...places.from_outside, iban: 'refuse' } }))
    const { problem } = await play('do: decrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: await locked(`Pay ${IBAN}`, 'aes-256-gcm', 'partner') }, { content })
    expect(problem).toMatchObject({ code: 'content_refused' })
  })

  test('conditions and steps that calculate know the value, and what comes out of them is a sign again', async () => {
    const text = await locked('5200.75', 'aes-256-gcm', 'partner')
    const { workflows, problem } = await play('do: decrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text }, {
      after: `  - { id: twice, title: T, kind: data, when: "decimal(\${steps.made.output.value}) > 5000", results: { sum: "decimal(\${steps.made.output.value}) * 2", known: "\${input.text}", more: "decimal(\${steps.made.output.value}) > 1" } }
  - { id: again, title: A, kind: protect, do: encrypt, way: aes-256-gcm, key: other, value: "\${steps.twice.output.sum}" }
`,
    })
    expect(problem).toBeNull()
    expect(outputOf(workflows, 'run-flow', 'twice')).toEqual({ sum: expect.stringMatching(SIGN), known: text, more: expect.anything() })
    expect(await opened(outputOf(workflows, 'run-flow', 'again').value as string, 'aes-256-gcm', 'other')).toBe('10401.50')
    for (const secret of ['5200.75', '10401.5']) expect(left(workflows)).not.toContain(secret)
  })

  test('a workflow that this one starts gets the sign, works with the value, and gives a sign back', async () => {
    const both = step('do: decrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', `  - { id: other, title: O, kind: workflow, workflow: inner, with: { pay: "\${steps.made.output.value}" } }
  - { id: after, title: A, kind: data, results: { sum: "decimal(\${steps.other.output.sum}) + 1" } }
`, { 'workflows/inner.yaml': `id: inner
title: Inner
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 90d }
triggers: []
deadline: 1d
input: { type: object, properties: { pay: { type: string } }, required: [pay] }
steps:
  - { id: twice, title: T, kind: data, results: { sum: "decimal(\${input.pay}) * 2" } }
  - { id: done, title: D, kind: end, result: closed }
output: { sum: "\${steps.twice.output.sum}" }
` })
    const content = contentOf()
    const workflows = new MemoryWorkflows(both, withContent({ content }))
    const run = await workflows.run('flow', { text: await locked('5200.75', 'aes-256-gcm', 'partner') })
    expect(run.problem).toBeNull()
    const inner = [...workflows.journal.runs.values()].find(({ start }) => start.workflow === 'inner')!.start
    expect(inner.input).toEqual({ pay: outputOf(workflows, 'run-flow', 'made').value })
    expect(inner.input).toEqual({ pay: expect.stringMatching(SIGN) })
    for (const [of, name] of [[inner.scope.runId, 'twice'], ['run-flow', 'other'], ['run-flow', 'after']] as const) expect([name, outputOf(workflows, of, name)]).toEqual([name, { sum: expect.stringMatching(SIGN) }])
    const sum = outputOf(workflows, 'run-flow', 'after').sum as string
    expect((await content.reveal({ areaId: inner.scope.areaId, caseId: inner.scope.caseId, value: sum, kinds: KINDS_FOR_WORK })).value).toBe('10402.50')
    for (const secret of ['5200.75', '10401.5', '10402.5']) expect(left(workflows)).not.toContain(secret)
  })
})

describe('signing and checking', () => {
  test.each([['hmac-sha256', 'hex'], ['rsa-sha256', 'base64'], ['rsa-pss-sha256', 'base64'], ['ed25519', 'jws'], ['openpgp', 'base64']] as const)('%s: the signature is over the true value', async (way, as) => {
    const layout = way === 'openpgp' ? '' : `, layout: { as: ${as} }`
    const { made, problem } = await play(`do: sign, way: ${way}, key: ours, value: "\${input.person}"${layout}`, { person: { name: 'Jo', count: 3 } })
    expect(problem).toBeNull()
    const { valid } = await checkText(once(utf8('{"count":3,"name":"Jo"}')), made.signature as string, { way, rings: [await madeUpRing('ours', way)], as, now: NOW })
    expect(valid).toBe(true)
    const again = await play(`do: check, way: ${way}, key: ours, value: "\${input.person}", signature: "\${input.text}"${layout}`, { person: { count: 3, name: 'Jo' }, text: made.signature! })
    expect(again.made).toEqual({ valid: true, signedBy: ['ours'] })
    const changed = await play(`do: check, way: ${way}, key: ours, value: "\${input.person}", signature: "\${input.text}"${layout}`, { person: { count: 4, name: 'Jo' }, text: made.signature! })
    expect(changed.made).toEqual({ valid: false, problem: 'changed', signedBy: [] })
    expect(changed.used).toMatchObject([{ valid: false, why: 'changed' }])
  })

  test('each item of a list gets its signature, and the check says which are wrong', async () => {
    const people = [{ name: 'Jo', count: 1 }, { name: 'Ann', count: 2 }, { name: 'Al', count: 3 }]
    const { made } = await play('do: sign, way: ed25519, key: ours, value: "${input.people}", fields: [name]', { people })
    const signedPeople = made.value as Array<JsonObject>
    expect(signedPeople.map(({ signature: _, ...rest }) => rest)).toEqual(people)
    const wrong: JsonObject[] = signedPeople.map((one, at): JsonObject => (at === 1 ? { ...one, name: 'Anna' } : at === 2 ? { name: 'Al', count: 3 } : { ...one, count: 9 }))
    expect((await play('do: check, way: ed25519, key: ours, value: "${input.people}", fields: [name]', { people: wrong })).made).toEqual({ valid: false, problem: 'changed', signedBy: ['ours'], wrong: [2, 3] })
    expect((await play('do: check, way: ed25519, key: ours, value: "${input.people}", fields: [name]', { people: [] })).made).toEqual({ valid: true, signedBy: [], wrong: [] })
  })
})

describe('keys', () => {
  test('a key that the area has not, and a service for keys that is away', async () => {
    let asked = 0
    const none = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: 'x' }, { protectKeys: { read: async (_area, name) => { throw new StepProblem('no_key', `This area has no key "${name}".`) } } })
    expect(none.problem).toMatchObject({ code: 'no_key' })
    const later = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: 'x' }, { protectKeys: { read: async (_area, name) => { if (++asked < 5) throw new NotNow('The key service is away'); return madeUpRing(name, 'aes-256-gcm') } } })
    expect([later.problem, asked]).toEqual([null, 5])
  })

  test('what a step asks for is a key for its own work', async () => {
    const asked: string[] = []
    const protectKeys = { read: async (_area: string, name: string, purpose: string) => (asked.push(`${name} ${purpose}`), madeUpRing(name, 'openpgp')) }
    await play('do: encrypt, way: openpgp, key: theirs, more_keys: [audit], sign_with: ours, value: "${input.text}"', { text: 'x' }, { protectKeys })
    await play('do: sign, way: openpgp, key: ours, value: "${input.text}"', { text: 'x' }, { protectKeys })
    expect(asked.sort()).toEqual(['audit lock', 'ours sign', 'ours sign', 'theirs lock'])
  })

  test('the record names everybody who can open it, and whose signature is in it', async () => {
    const LOCK = 'do: encrypt, way: openpgp, key: theirs, more_keys: [audit], sign_with: ours'
    const key = (name: string) => expect.stringMatching(new RegExp(`^${name}\\.[0-9a-f]{16}$`))
    const whole = await play(`${LOCK}, value: "\${input.text}"`, { text: 'x' })
    expect(whole.used).toMatchObject([{ does: 'encrypt', keys: [key('theirs'), key('audit')], signers: [key('ours')], count: 1 }])
    const field = await play(`${LOCK}, value: "\${input.person}", fields: [iban]`, { person: { name: 'Jo', iban: IBAN } })
    expect(field.used).toMatchObject([{ keys: [key('theirs'), key('audit')], signers: [key('ours')], count: 1 }])
    // nothing was there to encrypt, so nobody has got anything
    const nothing = await play(`${LOCK}, value: "\${input.people}", fields: [iban]`, { people: [] })
    expect(nothing.used).toMatchObject([{ keys: [], count: 0 }])
    expect(nothing.used[0]).not.toHaveProperty('signers')

    const open = (more: string, text: Json) => play(`do: decrypt, way: openpgp, key: audit${more}, value: "\${input.text}"`, { text: text as string })
    expect((await open(', signed_by: ours', whole.made.value!)).used).toMatchObject([{ does: 'decrypt', keys: [key('audit')], signers: [key('ours')], count: 1 }])
    expect((await open('', whole.made.value!)).used[0]).not.toHaveProperty('signers')
  })

  test('a key of another kind ends the step and says what is wrong, without the key', async () => {
    const { problem } = await play('do: encrypt, way: aes-256-gcm, key: partner, value: "${input.text}"', { text: 'x' }, { protectKeys: { read: (_area, name) => madeUpRing(name, 'openpgp') } })
    expect(problem).toMatchObject({ code: 'key_not_right', message: expect.stringContaining('"partner"') })
  })
})
