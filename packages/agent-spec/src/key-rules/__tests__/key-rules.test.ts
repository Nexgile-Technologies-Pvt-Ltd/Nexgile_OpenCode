/** What a key rule makes of a key (CMP-2). That each database makes the same of it: `key-sql-tests.ts` of the Runtime, on real servers. */
import { expect, test } from 'bun:test'
import { keyReadingProblems, KeyReadingSchema, KeyRuleSchema, type KeyReading, type KeyRule } from '../../schema/key-rules.ts'
import { keyRules, keyText, keyTexts, randomFrom, slowOn, tableOf } from '../../testing/index.ts'
import { CAPITAL_LETTERS, commonKeyMaker, keyMaker, KEY_STEPS, LONGEST_KEY, readKey, sayKeyReading, sayKeyRule, SMALL_LETTERS, stepsOfKey, type KeyValue } from '../index.ts'

const all = (rule: KeyRule, keys: readonly KeyValue[], isNumber = false) => keys.map(keyMaker(rule, isNumber))

test('the customer of three sources is one customer', () => {
  expect(all({ strip: 'C-', zeros: 'none' }, ['C-004711', 'C-4711', '004711', 'c-004711'])).toEqual(['4711', '4711', '4711', 'c-004711'])
  expect(all({ zeros: 'none' }, ['0000004711', '4711', '0', '0000000000'])).toEqual(['4711', '4711', '0', '0'])
  expect(all({}, [4711, 4711n, '4711'])).toEqual(['4711', '4711', '4711'])
})

test('each step alone', () => {
  const rows: [KeyRule, string[], (string | null)[]][] = [
    [{ capitals: true }, ['c-4711', 'größe', 'ÿß', 'ıi'], ['C-4711', 'GRÖßE', 'ÿß', 'ıI']],
    [{ strip: 'C-' }, ['C-1', 'C-C-1', 'XC-1', 'C-', 'C- 1'], ['1', 'C-1', 'XC-1', null, '1']],
    [{ strip_end: '.0' }, ['4711.0', '4711.0.0', '4711.00', '.0'], ['4711', '4711.0', '4711.00', null]],
    // the blanks that stood before it go with it, and those behind the sign
    [{ strip_end: '/01', zeros: 6 }, ['4711 /01', '4711/01'], ['004711', '004711']],
    [{ after: '-', zeros: 6 }, ['DE - 4711', 'DE-4711'], ['004711', '004711']],
    [{ after: '-' }, ['DE-4711', 'DE-47-11', '4711', 'DE-', '-1'], ['4711', '47-11', '4711', null, '1']],
    [{ before: '/' }, ['4711/01', '4711/01/2', '4711', '/01'], ['4711', '4711', '4711', null]],
    [{ only: 'digits' }, ['c 47.11', 'Ä47٣', 'none', '-5'], ['4711', '473', null, '5']],
    [{ only: 'letters_and_digits' }, ['AB 47.11', 'Ä-ß_京', '--'], ['AB4711', 'Äß京', null]],
    [{ zeros: 'none' }, ['007', '0', '000', '0x0', '-07'], ['7', '0', '0', 'x0', '-07']],
    [{ zeros: 6 }, ['7', '1234567', '000007', '😀'], ['000007', '1234567', '000007', '00000😀']],
    [{ values: [{ from: 'D', to: 'DE' }, { from: '', to: 'x' } as never] }, ['D', 'd', 'DE'], ['DE', 'd', 'DE']],
  ]
  for (const [rule, keys, made] of rows) expect({ rule, made: all(rule, keys) }).toEqual({ rule, made })
})

test('the order is always the same one, whatever the order in the file', () => {
  const rule: KeyRule = { capitals: true, strip: 'C-', strip_end: '.0', after: '/', before: '#', only: 'digits', zeros: 6, values: [{ from: '004711', to: 'the lamp' }] }
  const turned = Object.fromEntries(Object.entries(rule).reverse()) as KeyRule
  const key = ' c-x/00 47-11#9.0 '
  expect([keyMaker(rule)(key), keyMaker(turned)(key)]).toEqual(['the lamp', 'the lamp'])
  const steps = stepsOfKey(key, turned)
  expect(steps.map(({ step }) => step)).toEqual([...KEY_STEPS])
  expect(steps.map(({ gives }) => gives)).toEqual(['c-x/00 47-11#9.0', 'C-X/00 47-11#9.0', 'X/00 47-11#9.0', 'X/00 47-11#9', '00 47-11#9', '00 47-11', '004711', '004711', 'the lamp'])
  // nothing is left after a step, so the others have nothing to do
  expect(stepsOfKey('C-', { strip: 'C-', zeros: 10 })).toEqual([{ step: 'read', gives: 'C-' }, { step: 'strip', by: 'C-', gives: null }])
})

test('a key is read without what nobody sees, and a row without one belongs to nothing', () => {
  expect([null, undefined, '', ' ', '\t\n', '\u200b', '\ufeff\u00a0'].map((key) => readKey(key))).toEqual(Array(7).fill(null))
  expect(['\u00a04711 ', '47\u200b11', '\ufeff4711', '٤٧١١', '۴۷۱۱', '４７１１', '4711\r\n'].map((key) => readKey(key))).toEqual(Array(7).fill('4711'))
  expect(readKey('47\u00a011')).toBe('47 11')
  // an accent that is written in two ways stays two keys: no database makes one of them in the same way
  expect(readKey('\u00e9') === readKey('e\u0301')).toBe(false)
})

test('200 characters are a key, and one more is a note in the wrong column', () => {
  const longest = '9'.repeat(LONGEST_KEY)
  expect([longest, `${longest}   `, '😀'.repeat(LONGEST_KEY)].map((key) => readKey(key))).toEqual([longest, longest, '😀'.repeat(LONGEST_KEY)])
  expect([`${longest}9`, ` ${longest}`, '😀'.repeat(LONGEST_KEY + 1), 'x'.repeat(1_000_000)].map((key) => readKey(key))).toEqual([null, null, null, null])
})

test('a number as a key: 4711.0 of a spreadsheet is 4711, and as a text it is not', () => {
  expect(all({}, [4711, 4711.0, 0, -0, -7, 2 ** 53 - 1])).toEqual(['4711', '4711', '0', '0', '-7', '9007199254740991'])
  expect(all({}, [0.5, 2 ** 53, 1e22, Number.NaN, Number.POSITIVE_INFINITY])).toEqual([null, null, null, null, null])
  expect(all({}, ['4711.00', '4711', '.50', '-0.0', '0012', '12345678901234567890123.10', '', 'x', '1e3', '.'], true)).toEqual(['4711', '4711', '0.5', '0', '12', '12345678901234567890123.1', null, null, null, null])
  expect(all({}, ['4711.0'])).toEqual(['4711.0'])
  expect(all({ strip_end: '.0' }, ['4711.0'])).toEqual(['4711'])
})

test('a key of several fields: each by its rule, and none when one is missing', () => {
  const reading: KeyReading = { join: '-', zeros: 'none', by_field: { position: { zeros: 4 } } }
  const make = commonKeyMaker(['order', 'position'], reading)
  expect([['004711', 10], ['004711', '10'], ['4711', null], ['', 10]].map((row) => make(row as KeyValue[]))).toEqual(['4711-0010', '4711-0010', null, null])
  // without a sign between them two orders would be one
  expect(KeyReadingSchema.safeParse({}).success).toBe(true)
  const wide = commonKeyMaker(['a', 'b'], { join: '-' })
  expect(wide(['1', '11'])).not.toBe(wide(['11', '1']))
  expect(commonKeyMaker([], {})([])).toBeNull()
  // a name that each object of JavaScript has is no rule
  expect(commonKeyMaker(['constructor', '__proto__'], { join: '/', by_field: {}, strip: 'x' })(['x1', 'x2'])).toBe('1/2')
})

test('only letters with one capital letter in every language change, and no letter falls out of the lists', () => {
  expect([...SMALL_LETTERS].map((letter) => letter.toUpperCase()).join('')).toBe(CAPITAL_LETTERS)
  for (const place of ['tr', 'az', 'lt', 'de', 'en']) expect([...SMALL_LETTERS].filter((letter) => letter !== 'i').map((letter) => letter.toLocaleUpperCase(place)).join('')).toBe(CAPITAL_LETTERS.replace('I', ''))
})

test('2,000 made-up keys with 300 rules: nothing throws, a made key is made again, and the steps end at the key', () => {
  const random = randomFrom(Number(process.env.TEST_KEY_SEED ?? 1))
  const keys = keyTexts(random, 2_000)
  for (const rule of keyRules(random, 300)) {
    const make = keyMaker(rule)
    for (const key of [keys[random.below(keys.length)]!, ...keys.slice(0, 60)]) {
      const made = make(key)
      expect(stepsOfKey(key, rule).at(-1)!.gives).toBe(made)
      expect(made === null || made.length > 0).toBe(true)
      // what nobody sees around and in a key never makes another one of it
      if (key.length < 100) expect(make(`\u200b ${key}\u00a0`)).toBe(made)
    }
  }
})

test('a rule in the words of a person', () => {
  expect(sayKeyRule({})).toBe('as it is')
  expect(sayKeyRule({ strip: 'C-', zeros: 'none' })).toBe('take "C-" off, no zeros in front')
  expect(sayKeyRule({ capitals: true, strip_end: '.0', after: '-', before: '/', only: 'digits', zeros: 10, values: [{ from: '1', to: '2' }] })).toBe('capital letters, take ".0" off the end, only what stands behind the first "-", only what stands before the first "/", only digits, zeros in front up to 10 characters, a table of 1 value')
  expect(sayKeyReading(['order', 'position'], { join: '-', by_field: { position: { zeros: 4 } } })).toBe('order: as it is; position: zeros in front up to 4 characters; put together with "-"')
})

test('a rule that can never do what it says is refused, with what to write', () => {
  const problems = (rule: unknown) => KeyRuleSchema.safeParse(rule).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) ?? []
  expect(problems({ capitals: true, strip: 'c-' })).toEqual(['strip: The key has only capital letters by then, so "c-" is never there. Write "C-".'])
  expect(problems({ strip: ' C-' })[0]).toContain('Write "C-".')
  expect(problems({ strip: 4711 })[0]).toContain('Put it in quotes: "4711"')
  expect(problems({ after: '->' })[0]).toContain('one sign')
  expect(problems({ zeros: 1 })[0]).toContain('"none"')
  expect(problems({ zeros: '10' })[0]).toContain('a whole number from 2 to 40')
  expect(problems({ values: [{ from: 'D', to: 'DE' }, { from: 'D', to: 'DK' }] })).toEqual(['values.1.from: "D" stands here twice.'])
  expect(problems({ zeros: 'none', values: [{ from: '007', to: 'Bond' }] })[0]).toContain('it makes "7" of it')
  expect(problems({ prefix: 'C-' })[0]).toContain('prefix')
  expect(problems(tableOf(200))).toEqual([])
  expect(problems(tableOf(201))).not.toEqual([])
})

test('what a table gives is a key as it is read, because "DE " is "DE" in some databases and not in others', () => {
  const problems = (to: string) => KeyRuleSchema.safeParse({ values: [{ from: 'D', to }] }).error?.issues.map(({ path }) => path.join('.')) ?? []
  for (const to of ['DE ', ' DE', 'D\u00a0E', 'D\u200bE', '\u0664', '\ufeffDE']) expect([to, problems(to)]).toEqual([to, ['values.0.to']])
  for (const to of ['DE', 'D E', 'Ä', '4', '東京']) expect([to, problems(to)]).toEqual([to, []])
})

test('what stands between the fields of a key is none of their digits, and no sign that nobody sees', () => {
  const problems = (join: string) => { const said: string[] = []; keyReadingProblems(['order', 'position'], { join }, { addIssue: (issue) => void said.push(typeof issue === 'string' ? issue : String(issue.message)) }); return said }
  // the order 1 with the position 101 and the order 101 with the position 1
  const make = commonKeyMaker(['order', 'position'], { join: '0' })
  expect(make(['1', '101'])).toBe(make(['101', '1']))
  expect(problems('0')).toEqual(['Nobody can tell "0" from the digits of the keys: "1" and "01" would be the same as "10" and "1". Write a sign that stands in none of them, such as join: "-".'])
  for (const join of ['12', '007']) expect([join, problems(join).length]).toEqual([join, 1])
  for (const join of ['\u200b', '-\u00ad', '\u00a0', '\u3000']) expect([join, problems(join)[0]]).toEqual([join, expect.stringContaining('a sign that no key has')])
  for (const join of ['-', '/', ' ', ' - ', '-0', 'P', '|']) expect([join, problems(join)]).toEqual([join, []])
})

test('100,000 keys in under a second, and no key makes a rule slow', () => {
  const random = randomFrom(3)
  const keys = Array.from({ length: 100_000 }, () => keyText(random))
  const make = keyMaker({ capitals: true, strip: 'C-', strip_end: '.0', only: 'letters_and_digits', zeros: 10 })
  const start = performance.now()
  for (const key of keys) make(key)
  expect(performance.now() - start).toBeLessThan(1_000)
  expect(slowOn({ make, read: readKey, number: (text) => readKey(text, true) })).toEqual([])
})
