/**
 * DSI-6 step 5 without a database: what the policy makes of findings (`judgePersonalData`), of a text that comes with a
 * request (`judgeText`), what stays after a choice (`keptKinds`), and that stored policies, findings and decisions are
 * read with care.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { PersonalDataPolicy, PersonalDataRule } from '@nexgile/platform-client'
import { PERSONAL_DATA_KINDS, type PersonalDataFinding, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { ApiError } from '../../../http/errors.ts'
import { DEFAULT_PERSONAL_DATA_RULE, judgePersonalData, keptKinds, parseDecision, parseFindings, parsePersonalDataPolicy, personalDataOn, usePersonalDataSwitch } from '../policy.ts'
import { checkReason } from '../store.ts'
import { judgeText } from '../texts.ts'

const rules = (some: Partial<PersonalDataPolicy> = {}, rest: PersonalDataRule = 'ask') => ({ ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, rest])), ...some }) as PersonalDataPolicy
const f = (kind: PersonalDataKind, count = 1, columns: PersonalDataFinding['columns'] = []): PersonalDataFinding => ({ kind, count, columns, lines: [] })
const kept = (...kinds: PersonalDataKind[]) => ({ hide: [], leaveOut: [], kept: kinds, reason: 'the support team' })

/** The code and details of the ApiError `run` throws. */
function refusal(run: () => unknown): { code: string; details: unknown } | null {
  try {
    run()
    return null
  } catch (error) {
    if (error instanceof ApiError) return { code: error.code, details: error.details }
    throw error
  }
}

describe('the verdict', () => {
  test('refuse wins over everything, also over a decision that keeps the kind', () => {
    const policy = rules({ iban: 'refuse', email: 'mask' })
    for (const person of [true, false]) {
      for (const decision of [null, kept('iban', 'email')]) expect(judgePersonalData(policy, [f('email'), f('iban')], { person, decision })).toEqual({ do: 'refuse', kinds: ['iban'] })
    }
  })

  test('ask waits for a person, and refuses where nobody is there to ask', () => {
    expect(judgePersonalData(rules(), [f('email')], { person: true })).toEqual({ do: 'hold' })
    expect(judgePersonalData(rules({ phone: 'mask' }), [f('email'), f('phone')], { person: false })).toEqual({ do: 'refuse', kinds: ['email'] })
    expect(judgePersonalData(rules(), [f('email')], { person: true, decision: kept('email') })).toEqual({ do: 'store' })
    // a kind the person was not asked about, because the file has it only now
    expect(judgePersonalData(rules(), [f('email'), f('card')], { person: true, decision: kept('email') })).toEqual({ do: 'hold' })
  })

  test('mask hides without a question; allow is not looked for; nothing found is stored', () => {
    expect(judgePersonalData(rules({}, 'mask'), [f('email'), f('iban')], { person: false })).toEqual({ do: 'hide', hide: ['email', 'iban'] })
    expect(judgePersonalData(rules({}, 'allow'), [f('email')], { person: false })).toEqual({ do: 'store' })
    expect(judgePersonalData(rules({}, 'refuse'), [], { person: false })).toEqual({ do: 'store' })
  })

  test('what stays after a choice: a kind that is not hidden, unless all of it stood in columns that are left out', () => {
    const column = { table: 0, sheet: 'Customers', column: 2, heading: 'E-Mail', matching: 5, filled: 5 }
    const found = [f('email', 6, [column]), f('person_name', 5, [{ ...column, column: 1 }]), f('iban', 2)]
    expect(keptKinds(found, { hide: ['iban'], leaveOut: ['0:1'] })).toEqual(['email'])
    // the sixth address stands beside the column
    expect(keptKinds(found, { hide: ['iban'], leaveOut: ['0:1', '0:2'] })).toEqual(['email'])
    expect(keptKinds(found, { hide: ['iban', 'email'], leaveOut: ['0:1'] })).toEqual([])
  })
})

describe('a text that comes with a request', () => {
  const NOTE = 'Ring back on +44 7700 900199, IBAN DE59647436734820990788.'

  test('asked about: 422 with kinds and counts and never a value; a reason stores it, for a person only', () => {
    const asked = refusal(() => judgeText(rules(), NOTE))
    expect(asked).toEqual({ code: 'personal_data_found', details: { found: [{ kind: 'phone', count: 1 }, { kind: 'iban', count: 1 }] } })
    expect(JSON.stringify(asked)).not.toContain('900199')
    expect(judgeText(rules(), NOTE, { keep: 'the number of our own desk' })).toMatchObject({ text: NOTE, state: 'kept', decision: { reason: 'the number of our own desk', hide: [] } })
    // an API token: nobody is there, and a reason in the request does not make somebody be there
    for (const keep of [null, 'the number of our own desk']) expect(refusal(() => judgeText(rules(), NOTE, { person: false, keep }))?.code).toBe('personal_data_refused')
  })

  test('refused with a reason or not; hidden by the policy or because the agent wrote it; stored as it is without findings', () => {
    for (const asked of [{}, { keep: 'a good reason' }, { hide: true }, { person: false }]) expect(refusal(() => judgeText(rules({ iban: 'refuse' }), NOTE, asked))).toEqual({ code: 'personal_data_refused', details: { found: [{ kind: 'iban', count: 1 }] } })
    const hidden = { text: 'Ring back on [phone number hidden], IBAN [IBAN hidden].', state: 'hidden' }
    expect(judgeText(rules({}, 'mask'), NOTE)).toMatchObject(hidden)
    expect(judgeText(rules(), NOTE, { hide: true })).toMatchObject(hidden)
    expect(judgeText(rules({ iban: 'mask' }), NOTE, { keep: 'our own desk' })).toMatchObject({ text: 'Ring back on +44 7700 900199, IBAN [IBAN hidden].', state: 'kept' })
    expect(judgeText(rules(), 'The ledger of the year 2026, order 4006734692523203.')).toMatchObject({ state: 'clear', found: [], decision: null })
    expect(judgeText(rules({}, 'allow'), NOTE)).toMatchObject({ text: NOTE, state: 'clear', found: [] })
  })

  test('a reason holds no personal data and no secret itself', () => {
    expect(refusal(() => checkReason('Anna asked: anna.brandtner@web-post.net'))).toMatchObject({ code: 'personal_data_found', details: { field: 'reason', found: [{ kind: 'email', count: 1 }] } })
    expect(refusal(() => checkReason(['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')))?.code).toBe('personal_data_found')
    expect(refusal(() => checkReason('The contacts of the suppliers'))).toBeNull()
  })
})

describe('what is stored is read with care', () => {
  test('a policy: a kind that is missing or unknown is asked about', () => {
    for (const stored of [null, undefined, 'mask', [], {}]) expect(parsePersonalDataPolicy(stored)).toEqual(rules())
    expect(DEFAULT_PERSONAL_DATA_RULE).toBe('ask')
    expect(parsePersonalDataPolicy({ email: 'mask', iban: 'never', shoe_size: 'refuse' })).toEqual(rules({ email: 'mask' }))
  })

  test('findings and decisions: what is none is left out, labels are cut, places are at most 20', () => {
    expect(parseFindings('x')).toEqual([])
    const many = Array.from({ length: 30 }, (_, i) => i + 1)
    expect(
      parseFindings([
        { kind: 'email', count: 30, columns: [{ table: 0, sheet: 'S'.repeat(150), column: 1, heading: '', matching: 1, filled: 2 }, { table: -1 }], lines: [...many, 'x', 0] },
        { kind: 'shoe_size', count: 1 },
        { kind: 'iban', count: 0 },
        null,
      ]),
    ).toEqual([{ kind: 'email', count: 30, columns: [{ table: 0, sheet: 'S'.repeat(100), column: 1, heading: null, matching: 1, filled: 2 }], lines: many.slice(0, 20) }])
    expect(parseDecision(null)).toBeNull()
    expect(parseDecision({ hide: ['email', 'x'], leaveOut: ['0:1', 2], kept: 'all', reason: 5, failure: 'boom' })).toEqual({ hide: ['email'], leaveOut: ['0:1'], kept: [], reason: null, failure: null, from: 'held' })
  })
})

describe('the kill switch', () => {
  afterEach(() => usePersonalDataSwitch(() => true))
  test('is asked for each organisation', () => {
    usePersonalDataSwitch((orgId) => orgId !== 'off')
    expect([personalDataOn('on'), personalDataOn('off')]).toEqual([true, false])
  })
})
