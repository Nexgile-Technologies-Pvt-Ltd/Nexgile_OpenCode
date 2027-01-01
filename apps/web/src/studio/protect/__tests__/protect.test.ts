/** What the form of a step "protect" sends for "Try it", and which keys it offers (STP-1). */
import { describe, expect, test } from 'bun:test'
import { type ProtectHere, protectAt } from '@nexgile/agent-spec/forms'
import { readPackage } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { StudioProtectTry } from '@nexgile/platform-client'
import { beginningOf, boundSample, type Fields, isInside, keysKnown, nameOfLocked, NEW_DRAFT, SAMPLE_FILE, SAMPLE_TEXT, sampleOf, stepToTry, tryOf } from '../protect'

const FIXTURE = `${import.meta.dir}/../../../../../../packages/agent-spec/fixtures/v1/salaries`
const files = new Map(await Promise.all([...new Bun.Glob('**/*.{yaml,cedar}').scanSync(FIXTURE)].map(async (file) => [file.replaceAll('\\', '/'), new Uint8Array(await Bun.file(`${FIXTURE}/${file}`).arrayBuffer())] as const)))
const read = readPackage(files)
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const { model } = read.package
const [SALARIES, RECEIPT, ACCOUNTS] = ['take-salaries', 'take-receipt', 'take-accounts']
/** A step of the package, with what the form knows of it. */
const at = (workflow: string, id: string): { step: Fields; here: ProtectHere } => {
  const index = model.workflows[workflow]!.steps.findIndex((one) => one.id === id)
  return { step: model.workflows[workflow]!.steps[index] as unknown as Fields, here: protectAt(files, `workflows/${workflow}.yaml`, ['steps', index])! }
}
const here = (part: Partial<ProtectHere>): ProtectHere => ({ do: null, way: null, isFile: false, mayReadAll: false, fields: [], ...part })

describe('the keys that somebody can choose', () => {
  test('those of the package that do the same in the same way, and the one of the step itself', () => {
    expect(keysKnown(model, { do: 'encrypt', way: 'openpgp' }, null)).toEqual(['audit-pgp', 'bank-pgp', 'salary-pgp'])
    expect(keysKnown(model, { do: 'check', way: 'openpgp' }, null)).toEqual(['provider-pgp', 'salary-pgp'])
    expect(keysKnown(model, { do: 'encrypt', way: 'aes-256-gcm' }, 'my-own')).toEqual(['bank-box', 'my-own', 'salary-table'])
    // nobody has said what the step does yet
    expect(keysKnown(model, { do: null, way: null }, null)).toEqual([])
    expect(keysKnown(model, { do: null, way: null }, 'my-own')).toEqual(['my-own'])
  })
})

describe('what is tried', () => {
  test('nothing, as long as a part is missing', () => {
    const whole = { do: 'encrypt', way: 'openpgp', key: 'ours' } as const
    expect(stepToTry(whole, here(whole))).toEqual({ do: 'encrypt', way: 'openpgp', key: 'ours' })
    expect(stepToTry({ ...whole, key: '' }, here(whole))).toBeNull()
    expect(stepToTry(whole, here({ do: 'encrypt' }))).toBeNull()
    expect(stepToTry(whole, here({ way: 'openpgp' }))).toBeNull()
    expect(tryOf({}, here({}), NEW_DRAFT)).toBeNull()
  })
  test('each step of a whole package makes a request that the service takes', () => {
    let count = 0
    for (const workflow of [SALARIES, RECEIPT, ACCOUNTS]) for (const { id, kind } of model.workflows[workflow]!.steps) {
      if (kind !== 'protect') continue
      const { step, here: known } = at(workflow, id)
      const asked = tryOf(step, known, NEW_DRAFT)
      expect([workflow, id, StudioProtectTry.safeParse(asked).error?.issues ?? []]).toEqual([workflow, id, []])
      count++
    }
    expect(count).toBeGreaterThanOrEqual(8)
  })
  test('a file with the made-up one, and what it belongs to without the values of a run', () => {
    const open = at(SALARIES, 'open')
    expect(tryOf(open.step, open.here, NEW_DRAFT)).toMatchObject({ file: SAMPLE_FILE.name, clear: SAMPLE_FILE.content, theirs: null, boundTo: null, step: { signed_by: 'provider-pgp' } })
    const receipt = at(RECEIPT, 'open')
    expect(tryOf(receipt.step, receipt.here, NEW_DRAFT)).toMatchObject({ file: null, clear: '{"number":"number 1","booked":"booked 1","account":"account 1","amount":"amount 1"}', boundTo: 'receipt 1', step: { layout: { as: 'hex', order: ['nonce', 'tag', 'text'] } } })
    // one that does not say what is in it opens any text
    expect(tryOf({ ...receipt.step, output: undefined }, { ...receipt.here, fields: [] }, NEW_DRAFT)).toMatchObject({ clear: SAMPLE_TEXT })
    expect(tryOf(receipt.step, receipt.here, { ...NEW_DRAFT, boundTo: ' receipt 2027-01 ' })).toMatchObject({ boundTo: 'receipt 2027-01' })
    expect([boundSample(undefined), boundSample(''), boundSample('${input.a}'), boundSample('a ${input.b} c ${run.id}')]).toEqual([null, null, '1', 'a 1 c 1'])
  })
  test('what the partner has made goes only with a step that opens or checks', () => {
    const receipt = at(RECEIPT, 'open')
    expect(tryOf(receipt.step, receipt.here, { ...NEW_DRAFT, isTheirs: true, theirs: 'abcd' })).toMatchObject({ theirs: 'abcd' })
    const open = at(SALARIES, 'open')
    expect(tryOf(open.step, open.here, { ...NEW_DRAFT, isTheirs: true, theirs: 'abcd', theirFile: { name: 'march.csv.pgp', content: 'QUJD' } })).toMatchObject({ theirs: 'QUJD', file: 'march.csv' })
    const lock = at(SALARIES, 'lock')
    expect(tryOf(lock.step, lock.here, { ...NEW_DRAFT, isTheirs: true, theirs: 'abcd' })).toMatchObject({ theirs: null })
    // the draft of the other side stays there, and does not go when somebody goes back to the made-up way
    expect(tryOf(receipt.step, receipt.here, { ...NEW_DRAFT, isTheirs: false, theirs: 'abcd' })).toMatchObject({ theirs: null })
  })
  test('fields that are signed stand in an object that has them, also one inside another and with a name that means something in JavaScript', () => {
    expect(sampleOf(['number', 'person.name', 'person.iban'])).toBe('{"number":"number 1","person":{"name":"name 1","iban":"iban 1"}}')
    expect(sampleOf(['a', 'a.b'])).toBe('{"a":{"b":"b 1"}}')
    expect(sampleOf(['__proto__.x', 'constructor'])).toBe('{"__proto__":{"x":"x 1"},"constructor":"constructor 1"}')
    expect(({} as { x?: Json }).x).toBeUndefined()
  })
  test('only a signature of OpenPGP can stand around its text', () => {
    const inside = (step: Fields, way: ProtectHere['way'], does: ProtectHere['do'] = 'check') => isInside(step, { do: does, way })
    expect([inside({}, 'openpgp'), inside({ signature: '${input.s}' }, 'openpgp'), inside({ fields: ['a'] }, 'openpgp'), inside({}, 'ed25519'), inside({}, 'openpgp', 'decrypt')]).toEqual([true, false, false, false, false])
  })
})

test('what is shown of it: the name that the Runtime gives, and the beginning without the frame of OpenPGP', () => {
  expect([nameOfLocked('a.csv', 'openpgp'), nameOfLocked('a.csv', 'aes-256-gcm')]).toEqual(['a.csv.pgp', 'a.csv.locked'])
  expect(beginningOf('-----BEGIN PGP MESSAGE-----\n\nhQEMA5xAbCdEfGhIjKlMnOp\n-----END PGP MESSAGE-----')).toBe('hQEMA5xAbCdEfGhIjK…')
  expect(beginningOf('-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\nHello')).toBe('Hello')
  expect(beginningOf('short')).toBe('short')
  // a letter that takes two places is not cut in half
  expect(beginningOf('🚀'.repeat(20), 3)).toBe('🚀🚀🚀…')
})
