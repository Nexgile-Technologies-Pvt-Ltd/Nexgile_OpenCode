/** The checks of a map of several sources (#2434). What each code finds is tried in codes.test.ts; here stands what it must leave alone. */
import { describe, expect, test } from 'bun:test'
import { MAP_EXAMPLES, filesWith, swap, type Change } from '../examples/index.ts'
import { checkPackage, CODES, type CheckCode } from '../index.ts'
import { good } from './helpers.ts'

const CUSTOMER = 'ontology/things/customer.yaml'
const ERP = 'kunnr, zeros: none'
const CRM = 'account_no, strip: "C-", zeros: none'
const found = (...changes: [Change, ...Change[]]) => checkPackage(filesWith(good('one-customer'), { code: 'things', name: 'a try' }, changes)).findings
const codes = (...changes: [Change, ...Change[]]) => found(...changes).map(({ code }) => code)

test('the example package has nothing to say', () => {
  expect(checkPackage(good('one-customer')).findings).toEqual([])
})

test('at least 30 broken maps, and each message says what to do in words of a person', () => {
  expect(MAP_EXAMPLES.length).toBeGreaterThanOrEqual(30)
  for (const example of MAP_EXAMPLES) {
    const [finding] = checkPackage(filesWith(good(example.base), example, example.changes)).findings
    const sentence = `${finding!.message} ${finding!.fix}`
    expect([example.name, sentence]).toEqual([example.name, expect.not.stringMatching(/\b(regex|schema|null|boolean|array|string|integer|parse|entity|canonical|normali[sz]e)\b/i)])
    // it names the place: a file, and the word that is wrong or missing
    expect([example.name, sentence]).toEqual([example.name, expect.stringMatching(/ontology\/[a-z]+\/[a-z-]+\.yaml|connections\.yaml/)])
    expect([example.name, sentence]).toEqual([example.name, expect.stringMatching(/"[^"]+"/)])
  }
})

test('each code of the map is tried', () => {
  const ofMap = (Object.keys(CODES) as CheckCode[]).filter((code) => CODES[code].group === 'things')
  expect(ofMap.filter((code) => !MAP_EXAMPLES.some((example) => example.code === code))).toEqual([])
  expect(ofMap.length).toBeGreaterThanOrEqual(6)
})

describe('two keys that can be alike are left alone', () => {
  const rule = (crm: string, erp: string): [Change, ...Change[]] => [swap(CUSTOMER, CRM, `account_no${crm}`), swap(CUSTOMER, ERP, `kunnr${erp}`), swap(CUSTOMER, 'only: digits, zeros: none', 'only: digits')]
  for (const [name, crm, erp] of [
    ['the same length', ', strip: "C-", zeros: 10', ', zeros: 10'],
    ['a text without a word about zeros', ', strip: "C-"', ', zeros: 10'],
    ['neither says anything', '', ''],
    ['a table of values makes anything of it', ', zeros: 4, values: [{ from: "0047", to: "0000000047" }]', ', zeros: 10'],
    ['a match in place of a rule', '', ', match: account-debtor'],
    ['only the digits on one side', ', only: digits', ''],
  ] as const) test(name, () => expect(found(...rule(crm, erp)).filter(({ file }) => file === CUSTOMER)).toEqual([]))

  test('a link that kept the old rule is found', () => expect(found(...rule(', strip: "C-", zeros: 10', ', zeros: 10')).map(({ code, file }) => [code, file])).toEqual([['KEYS_NOT_ALIKE', 'ontology/links/invoice-customer.yaml']]))

  test('a whole number never has a zero in front: a part that fills it up says so', () => {
    const number = swap('ontology/objects/kna1.yaml', 'kunnr: { type: string,', 'kunnr: { type: integer,')
    expect(codes(number, swap(CUSTOMER, ERP, 'kunnr'))).toEqual([])
    expect(codes(number, swap(CUSTOMER, ERP, 'kunnr'), swap(CUSTOMER, 'strip: "C-", zeros: none', 'strip: "C-", zeros: 10'))).toContain('KEYS_NOT_ALIKE')
  })
  test('a whole number of which something is taken off can begin with a zero', () => {
    const [number, ten] = [swap('ontology/objects/kna1.yaml', 'kunnr: { type: string,', 'kunnr: { type: integer,'), swap(CUSTOMER, 'strip: "C-", zeros: none', 'strip: "C-", zeros: 10')]
    const ofCustomer = (erp: string) => found(number, ten, swap(CUSTOMER, ERP, erp)).filter(({ code, path }) => code === 'KEYS_NOT_ALIKE' && path[1] === 'erp')
    expect(ofCustomer('kunnr')).toHaveLength(1)
    expect(ofCustomer('kunnr, strip: "47"')).toEqual([])
    // and a match compares nothing by a rule
    expect(ofCustomer('kunnr, match: account-debtor')).toEqual([])
  })
  test('a day is no number, and a piece of a day can be one', () => {
    const day = swap('ontology/objects/kna1.yaml', 'kunnr: { type: string,', 'kunnr: { type: string, format: date,')
    const digits = swap(CUSTOMER, CRM, 'account_no, only: digits')
    expect(codes(day, digits, swap(CUSTOMER, ERP, 'kunnr'))).toContain('KEYS_NOT_ALIKE')
    expect(codes(day, digits, swap(CUSTOMER, ERP, 'kunnr, strip_end: "-03-31"'))).toEqual([])
    expect(codes(day, digits, swap(CUSTOMER, ERP, 'kunnr, only: digits'))).toEqual([])
  })
})

test('nobody is asked to decide about a key, or about what nobody may see', () => {
  const nobodySaid = (...changes: Change[]) => found(swap(CUSTOMER, 'name: crm, ', ''), ...changes).filter(({ code }) => code === 'FIELD_UNDECIDED')
  expect(nobodySaid().map(({ message }) => message)).toEqual([expect.stringContaining('"name" is in several parts')])
  // it stands in one part then, because nobody sees the two others
  const hidden = ['kna1', 'client'].map((id) => swap(`ontology/objects/${id}.yaml`, /(  name: .*)agents_may: \[show, group\]/.exec(new TextDecoder().decode(good('one-customer').get(`ontology/objects/${id}.yaml`)))![0], `  name: { type: string, title: Name, agents_may: never`))
  expect(nobodySaid(...hidden)).toEqual([])
  // the key of two parts has one name in both, and it is the same value by its rule
  expect(found(swap(CUSTOMER, ERP, 'kunnr, zeros: none, fields: { account_no: kunnr }')).map(({ code }) => code)).toEqual([])
})

test('a field has to say "join" only where somebody asks its table', () => {
  const noJoin = swap('ontology/objects/kna1.yaml', "0000004711.', column: KUNNR, agents_may: [show, join]", "0000004711.', column: KUNNR, agents_may: [show]")
  expect(codes(noJoin)).toContain('KEY_NOT_JOINED')
  const questions = /questions:\n(?:  .*\n)+/.exec(new TextDecoder().decode(good('one-customer').get('ontology/objects/kna1.yaml')))![0]
  expect(codes(noJoin, swap('ontology/objects/kna1.yaml', questions, ''))).not.toContain('KEY_NOT_JOINED')
})

describe('words', () => {
  const TURNOVER = 'ontology/words/turnover.yaml'
  test('two languages have a word that looks alike', () => {
    // a German "Gift" is poison
    const [de, en] = [swap(TURNOVER, 'also: [revenue, sales]', 'also: [Gift]\nlanguage: de'), swap('ontology/words/key-account.yaml', 'title: Key account', 'title: Gift\nlanguage: en')]
    expect(codes(de, en)).toEqual([])
    expect(codes(de, swap('ontology/words/key-account.yaml', 'title: Key account', 'title: gift'))).toEqual(['SAME_WORD'])
  })
  test('capitals and blanks make no other word', () => {
    expect(codes(swap(TURNOVER, 'also: [revenue, sales]', 'also: [revenue, "  key   ACCOUNT "]'))).toEqual(['SAME_WORD'])
  })
})

test('a mistake is said once, where it is', () => {
  // the wrong name of a field leaves no second sentence about the part that counts
  expect(found(swap(CUSTOMER, 'name: account_name', 'name: nobody')).map(({ path }) => path)).toEqual([['in', 'crm', 'fields', 'name']])
  // an object that is not there says nothing about its keys
  expect(codes(swap(CUSTOMER, 'object: kna1', 'object: kna2'), swap(CUSTOMER, ', country: erp', ''), swap('ontology/links/customer-plant.yaml', 'fields: [delivering_plant]', 'fields: [name]'), swap('ontology/links/customer-plant.yaml', ', key_rule: { zeros: 4 }', ''))).not.toContain('KEYS_NOT_ALIKE')
})

test('the line ends of Windows and another order of the files change no finding', () => {
  const windows = (bytes: Uint8Array) => new TextEncoder().encode(new TextDecoder().decode(bytes).replaceAll('\n', '\r\n'))
  for (const example of MAP_EXAMPLES) {
    const files = filesWith(good(example.base), example, example.changes)
    const { findings } = checkPackage(files)
    expect([example.name, checkPackage(new Map([...files].map(([path, bytes]) => [path, /\.(?:yaml|md)$/.test(path) ? windows(bytes) : bytes]))).findings]).toEqual([example.name, findings])
    expect([example.name, checkPackage(new Map([...files].reverse())).findings]).toEqual([example.name, findings])
  }
})

test('no broken file makes the checks fail', () => {
  // each line of the map is taken out once, and each file is cut in the middle
  const files = good('one-customer')
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
  let tries = 0
  for (const [path, bytes] of files) {
    if (!/^ontology\/(things|links|words|numbers)\//.test(path)) continue
    const lines = text(bytes).split('\n')
    for (let index = 0; index < lines.length; index++) {
      for (const broken of [lines.toSpliced(index, 1), lines.slice(0, index)]) {
        const { findings } = checkPackage(new Map([...files, [path, new TextEncoder().encode(broken.join('\n'))]]))
        for (const { message, fix } of findings) expect(`${message} ${fix}`).not.toMatch(/\b(?:undefined|NaN)\b|\[object/)
        tries++
      }
    }
  }
  expect(tries).toBeGreaterThan(150)
}, 60_000)
