/** CTL-13, the numbers of the task: how many of 300 pieces of personal data and keys reach a model although every rule hides them. `bun test pieces` prints them. */
import { afterAll, expect, test } from 'bun:test'
import type { ContentShape } from '../../../contracts/index.ts'
import { checkText, processMeaningFinder, readyCheck, SignsHere } from '../index.ts'
import { Maker, randomFrom } from '../../__tests__/test-set.ts'
import { LAST_KEYS, LATER_KEYS, type LaterValue } from './later-keys.ts'
import { pieces, reaches } from './pieces.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

/** The kinds that the page offers, as `MESSAGE_PERSONAL_KINDS` of the contract has them. */
const KINDS: readonly ContentShape[] = [
  'name', 'birth_date', 'address', 'email', 'phone', 'iban', 'bank_code', 'card', 'national_id', 'us_ssn', 'tax_id', 'health_id', 'passport', 'driving_licence',
  'number_plate', 'user_name', 'ip_address', 'mac_address', 'device_number', 'location',
]
const RULES = readyCheck([
  { id: 'keys', name: 'Keys and passwords', what: { kind: 'keys' }, then: 'hide' },
  { id: 'personal', name: 'Personal data', what: { kind: 'personal', kinds: KINDS }, then: 'hide' },
])
const after = async (text: string, signs = new SignsHere()) =>
  (await checkText(text, RULES, { signs, meanings, isGiven: true, askSubjects: null, askService: () => Promise.reject(new Error('no service is asked')) })).text

test('of 300 pieces fewer than 3 in 100 reach a model', async () => {
  const all = pieces()
  expect(all).toHaveLength(300)
  expect(all.filter((piece) => !reaches(piece, piece.text)).map(({ id }) => id)).toEqual([])
  expect(new Set(all.filter(({ of }) => of === 'personal').map(({ kind }) => kind)).size).toBe(12)
  expect(new Set(all.filter(({ of }) => of === 'key').map(({ kind }) => kind)).size).toBe(30)
  const through: string[] = []
  for (const piece of all) if (reaches(piece, await after(piece.text))) through.push(piece.id)
  console.log(`${through.length} of ${all.length} pieces reach a model: ${through.join(', ')}`)
  expect(through.length / all.length).toBeLessThan(0.03)
}, 120_000)

test('passwords and keys in texts that were written after the rules', async () => {
  expect([LATER_KEYS.length, LAST_KEYS.length]).toEqual([60, 40])
  const m = new Maker(randomFrom(60))
  const hex = (count: number) => m.chars(count, '0123456789abcdef')
  const VALUES: Record<LaterValue, () => string> = {
    password: () => `${m.chars(4, 'abcdefghjkmnpqrstuvwxyz')}${m.digits(2)}${m.pick(['', '!', '-', '#', '.'])}${m.chars(5)}${m.digits(1)}`,
    hex32: () => hex(32), hex64: () => hex(64), base64: () => `${m.chars(43)}=`, letters40: () => m.chars(40),
    uuid: () => [8, 4, 4, 4, 12].map(hex).join('-'),
    words: () => m.pick(['correct-horse-battery', 'BlueHeronRiver']),
  }
  const missed = async (texts: ReadonlyArray<readonly [LaterValue, string]>): Promise<string[]> => {
    const through: string[] = []
    for (const [kind, text] of texts) {
      const value = VALUES[kind]()
      if ((await after(text.replaceAll('§', () => value))).includes(value)) through.push(text)
    }
    return through
  }
  const [later, last] = [await missed(LATER_KEYS), await missed(LAST_KEYS)]
  console.log(`${later.length} of 60 later texts reach a model:\n${later.join('\n')}\n${last.length} of the last 40:\n${last.join('\n')}`)
  expect(later.length).toBeLessThanOrEqual(4)
  expect(last.length).toBeLessThanOrEqual(2)
}, 120_000)
