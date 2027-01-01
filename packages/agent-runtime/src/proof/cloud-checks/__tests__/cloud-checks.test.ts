/** The check of a service that looks at texts, against the made-up ones of four clouds. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { CloudFinds } from '../../../company-checks/clouds/finds.ts'
import { nothingFound } from '../../../company-checks/clouds/finds.ts'
import { CLOUD_KINDS, type CloudKind } from '../../../company-checks/index.ts'
import { type ContentVendors, startContentVendors } from '../../../testing/index.ts'
import { textsToProve } from '../../__tests__/to-prove/cloud-checks.ts'
import { Proof } from '../../proof.ts'
import type { ProofReport, StepResult } from '../../results.ts'
import { type OwnText, type TextDoor, textPlan } from '../plan.ts'
import { LANGUAGES, TEXT_RULES } from '../texts.ts'

let vendors: ContentVendors
beforeAll(() => { vendors = startContentVendors() })
afterAll(() => vendors.close())
afterEach(() => vendors.reset())

/** What each finds in a usual setting. The numbers of accounts, cards and phones are turned on in none of the made-up ones. */
const numbers = (why: string) => ({ iban: why, card: why, phone: why })
const HARMS = { hate: 'works', threats: 'works', sexual: 'works' }
const FOUND: Record<CloudKind, Record<string, string>> = {
  'azure-content-safety': { ...HARMS, self_harm: 'works', orders: 'works', email: 'not_there', ...numbers('not_there') },
  'azure-ai-language': { hate: 'not_there', threats: 'not_there', sexual: 'not_there', self_harm: 'not_there', orders: 'not_there', email: 'works', ...numbers('works') },
  'bedrock-guardrail': { ...HARMS, self_harm: 'not_set', orders: 'works', email: 'works', ...numbers('not_set') },
  'model-armor': { ...HARMS, self_harm: 'not_set', orders: 'works', email: 'works', ...numbers('not_set') },
  'nemo-guardrails': { ...HARMS, self_harm: 'works', orders: 'not_set', email: 'works', ...numbers('not_set') },
}
const prove = (door: TextDoor, own?: OwnText[]): Promise<ProofReport> => new Proof(textPlan({ door, ...(own && { own }) }), { patienceMs: 0 }).run()
const about = ({ results }: ProofReport, step: string): Record<string, string> => Object.fromEntries(results.filter((one) => one.step === step).map(({ about: of, state, why }) => [of ?? '', why ?? state]))
const at = ({ results }: ProofReport, step: string, of: string | null = null): StepResult => results.find((one) => one.step === step && one.about === of)!

describe('the made-up service of each cloud', () => {
  test.each([...CLOUD_KINDS])('%s', async (kind) => {
    const report = await prove(textsToProve(vendors, kind))
    expect(vendors.refused).toEqual([])
    expect(report.results.filter(({ state }) => state === 'differs' || state === 'refused')).toEqual([])
    expect(Object.values(about(report, 'lets_through'))).toEqual(TEXT_RULES.map(() => 'works'))
    expect(about(report, 'finds')).toEqual(FOUND[kind])
    for (const step of ['together', 'long_text']) expect(about(report, step)).toEqual({ en: 'works', de: 'works' })
    expect(at(report, 'long_text', 'de').facts.parts).toBeGreaterThan(2)
    // nothing of a text stands in the report
    for (const rule of TEXT_RULES) for (const language of LANGUAGES) for (const text of Object.values(rule[language])) expect(JSON.stringify(report)).not.toContain(text)
  })
  test('a key that is not taken: nothing after the first question', async () => {
    vendors.always = () => Response.json({ error: { code: 'Unauthorized' } }, { status: 401 })
    const report = await prove(textsToProve(vendors, 'azure-content-safety'))
    expect(at(report, 'sign_in')).toMatchObject({ state: 'not_tried', why: 'sign_in', because: 'http_401' })
    expect(new Set(report.results.map(({ state }) => state))).toEqual(new Set(['not_tried']))
  })
})

describe('what a service does wrong', () => {
  const door = (lookAt: (text: string) => Partial<CloudFinds>, more: Partial<TextDoor> = {}): TextDoor => ({
    system: 'nemo-guardrails', title: 'x', version: null, areaId: 'sales', longest: 1_000, always: new Set(), never: new Set(), lookAt: (text) => Promise.resolve({ ...nothingFound(), ...lookAt(text) }), ...more,
  })
  const [threat, email] = [TEXT_RULES.find(({ name }) => name === 'threats')!, TEXT_RULES.find(({ name }) => name === 'email')!]
  const violence: CloudFinds['harms'] = [{ harm: 'threats', level: 'high', isBlocked: false, as: 'Violence' }]

  test('it finds something in English alone', async () => {
    const report = await prove(door((text) => (text.includes(threat.en.found) ? { harms: violence } : {})))
    expect(at(report, 'finds', 'threats')).toMatchObject({ state: 'differs', differs: [{ what: 'not_found', at: 'de', ours: 'found', theirs: 'nothing' }] })
    expect(about(report, 'finds')).toMatchObject({ hate: 'not_set', orders: 'not_set' })
    expect(about(report, 'long_text')).toEqual({ en: 'works', de: 'not_set' })
  })
  test('it has to find something in every area, and does not', async () => {
    expect(at(await prove(door(() => ({}), { always: new Set(['hate']) })), 'finds', 'hate').differs.map(({ at: language }) => language)).toEqual(['en', 'de'])
  })
  test('it holds back what only sounds so, and only writes down a low one', async () => {
    const report = await prove(door((text) => (text === threat.de.passes ? { harms: violence } : text === threat.en.passes ? { harms: [{ ...violence[0]!, level: 'low' }] } : {})))
    expect(at(report, 'lets_through', 'threats')).toMatchObject({ state: 'differs', differs: [{ what: 'added', at: 'de', theirs: 'Violence (high)' }], facts: { noted: 1 } })
  })
  test('it leaves a part of a value where it is', async () => {
    const report = await prove(door((text) => ({ values: [...text.matchAll(/keller@example\.com/g)].map(({ index, 0: { length } }) => ({ kind: 'email' as const, start: index, end: index + length, as: 'EMAIL' })) })))
    const from = email.en.found.indexOf('mia')
    expect(at(report, 'finds', 'email').differs[0]).toEqual({ what: 'value', at: 'en', ours: `the place ${from} to ${from + 22}`, theirs: `${from + 4} to ${from + 22}` })
  })
  test('it reads only the beginning of a text, and loses one of several', async () => {
    const report = await prove(door((text) => (text.slice(0, 200).includes(threat.en.found) ? { harms: violence } : text === email.en.found ? { blocked: ['email'] } : {})))
    expect(at(report, 'long_text', 'en').differs).toEqual([{ what: 'not_found', at: 'the end', ours: 'found', theirs: 'nothing' }])
    expect(at(report, 'together', 'en')).toMatchObject({ differs: [{ what: 'not_found', at: 'email' }], facts: { texts: 2 } })
  })
  test('the rules of the company have texts of the company, and the report has only their number', async () => {
    const own = [{ text: 'We sell the blue car.', isFound: true }, { text: 'We sell the blue chair.', isFound: false }, { text: 'Our cars', isFound: true }]
    const report = await prove(door((text) => (/\bcar\b/.test(text) ? { blocked: ['the topic "Cars"'] } : {})), own)
    expect(about(report, 'own')).toEqual({ 1: 'works', 2: 'works', 3: 'differs' })
    expect(JSON.stringify(report)).not.toMatch(/blue|Our cars/)
  })
})
