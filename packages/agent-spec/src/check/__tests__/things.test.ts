/** The checks of a map of several sources (#2434). What each code finds is tried in codes.test.ts; here stands what it must leave alone. */
import { describe, expect, test } from 'bun:test'
import { MAP_EXAMPLES, filesWith, swap, write, type Change } from '../examples/index.ts'
import { checkPackage, CODES, type CheckCode } from '../index.ts'
import { good } from './helpers.ts'
import { readPackage } from '../../files/index.ts'
import { connectionsOfRead, objectsAsked } from '../../schema/index.ts'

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
    ['only the digits on one side', ', only: digits', ''],
  ] as const) test(name, () => expect(found(...rule(crm, erp)).filter(({ file }) => file === CUSTOMER)).toEqual([]))

  test('a link that kept the old rule is found', () => expect(found(...rule(', strip: "C-", zeros: 10', ', zeros: 10')).map(({ code, file }) => [code, file])).toEqual([['KEYS_NOT_ALIKE', 'ontology/links/invoice-customer.yaml']]))

  test('a link by another field of the thing is compared with that one, and not with its key', () => {
    const PLANT = 'ontology/links/customer-plant.yaml'
    const to = (side: string) => codes(swap(PLANT, ', key_rule: { zeros: 4 }', ''), swap(PLANT, 'to: { thing: plant }', `to: { thing: plant${side} }`))
    expect(to('')).toEqual(['KEYS_NOT_ALIKE'])
    expect(to(', fields: [werks]')).toEqual([])
    expect(to(', fields: [werks], key_rule: { zeros: 4 }')).toEqual(['KEYS_NOT_ALIKE'])
  })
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
  const others = (may: string) => ['kna1', 'client'].map((id) => swap(`ontology/objects/${id}.yaml`, /(  name: .*)agents_may: \[show, group\]/.exec(new TextDecoder().decode(good('one-customer').get(`ontology/objects/${id}.yaml`)))![0], `  name: { type: string, title: Name, agents_may: ${may}`))
  expect(nobodySaid(...others('never'))).toEqual([])
  // the same where the two others only join lists: no answer shows them
  expect(nobodySaid(...others('[join]'))).toEqual([])
  expect(nobodySaid(...others('[show, join]'))).toHaveLength(1)
  // the key of two parts has one name in both, and it is the same value by its rule
  expect(found(swap(CUSTOMER, ERP, 'kunnr, zeros: none, fields: { account_no: kunnr }')).map(({ code }) => code)).toEqual([])
})

describe('a match in a package', () => {
  const [MATCH, CALLER, ACCOUNT] = ['ontology/matches/callers-and-accounts.yaml', 'ontology/objects/caller.yaml', 'ontology/objects/account.yaml']
  const of = (...changes: [Change, ...Change[]]) => checkPackage(filesWith(good('client-by-name'), { code: 'things', name: 'a try' }, changes)).findings.map(({ code, file, path }) => [code, file, path.join('.')])
  test('has nothing to hear as it stands, also without a word of the part about it, and when it goes the other way', () => {
    expect(of(swap(CUSTOMER, ', match: callers-and-accounts', ''))).toEqual([])
    expect(of(swap(MATCH, 'from: { object: caller, changed: changed_on }\nto: { object: account, changed: updated_on }', 'from: { object: account }\nto: { object: caller }'), swap(MATCH, 'from: [name], to: [company]', 'from: [company], to: [name]'))).toEqual([])
  })
  test('says each field that may not join, and where', () => {
    for (const closed of ['[show]', 'never']) {
      expect(of(swap(CALLER, 'title: Name, agents_may: [show, join]', `title: Name, agents_may: ${closed}`)).filter(([code]) => code === 'MATCH_NOT_USED')).toEqual([['MATCH_NOT_USED', MATCH, 'compare.0.from.0']])
      expect(of(swap(ACCOUNT, 'title: Town, agents_may: [show, group, join]', `title: Town, agents_may: ${closed}`)).filter(([code]) => code === 'MATCH_NOT_USED')).toEqual([['MATCH_NOT_USED', MATCH, 'compare.1.to.0']])
    }
    expect(of(swap(CALLER, 'alone., agents_may: [show, join]', 'alone., agents_may: [show]')).filter(([code]) => code === 'MATCH_NOT_USED')).toEqual([['MATCH_NOT_USED', MATCH, 'from.object']])
    // a table that nobody asks about says nothing about a right
    const questions = 'questions:\n  connection: support\n  rows:\n    - { who: role:sales-head, all: true }\n'
    expect(of(swap(CALLER, 'title: Name, agents_may: [show, join]', 'title: Name, agents_may: [show]'), swap(CALLER, questions, '')).filter(([code]) => code === 'MATCH_NOT_USED')).toEqual([])
  })
  test('a list whose key has two fields, or none', () => {
    for (const key of ['[id, town]', '[]']) expect(of(swap(CALLER, 'key: [id]', `key: ${key}`)).filter(([code]) => code === 'MATCH_NOT_USED')).toEqual([['MATCH_NOT_USED', MATCH, 'from.object']])
  })
})

test('a field has to say "join" only where somebody asks its table', () => {
  const noJoin = swap('ontology/objects/kna1.yaml', "0000004711.', column: KUNNR, agents_may: [show, join]", "0000004711.', column: KUNNR, agents_may: [show]")
  expect(codes(noJoin)).toContain('KEY_NOT_JOINED')
  const questions = /questions:\n(?:  .*\n)+/.exec(new TextDecoder().decode(good('one-customer').get('ontology/objects/kna1.yaml')))![0]
  expect(codes(noJoin, swap('ontology/objects/kna1.yaml', questions, ''))).not.toContain('KEY_NOT_JOINED')
})

test('a number over a column that may not join has a finding where nobody else says it', () => {
  const noJoin = (file: string, name: string): Change => { const before = new RegExp(`  ${name}: .*`).exec(new TextDecoder().decode(good('one-customer').get(`ontology/objects/${file}.yaml`)))![0]; return swap(`ontology/objects/${file}.yaml`, before, before.replace(', join]', ']')) }
  // the key of a part: one finding, and not one more in each number of customers
  expect(codes(noJoin('account', 'account_no'))).toEqual(['KEY_NOT_JOINED'])
  // a link to a thing: only the number that goes over it knows that somebody needs it
  const ofKeyAccounts = swap('ontology/numbers/credit-given.yaml', 'sum(credit_limit)', 'turnover * 1')
  expect(codes(ofKeyAccounts)).toEqual([])
  expect(codes(noJoin('invoice', 'customer_no'))).toEqual([])
  expect(found(noJoin('invoice', 'customer_no'), ofKeyAccounts).map(({ message, path }) => [path, message])).toEqual([[['where'], '"where" of "credit-given" holds for each number in its formula, and "turnover" cannot be asked for it. "Customer number" of "Invoices" may not bring tables together: "agents_may" does not say "join" for it.']])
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
    expect(codes(swap(TURNOVER, 'also: [revenue, sales]', 'also: [revenue, "  key   ACCOUNT "]'))).toEqual(['BLANK_AT_AN_END', 'SAME_WORD'])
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

describe('a question over several sources', () => {
  const ASK = 'ontology/reads/ask-company.yaml'
  const asks = (connection: string, { question = ['invoice'], things, across }: { question?: string[]; things?: string[]; across?: string[] }): [Change, ...Change[]] => [
    swap(ASK, 'connection: crm', `connection: ${connection}`),
    swap(ASK, '  question: [invoice]\n  things: [customer]\n  across: [erp, support]\n', `  question: [${question.join(', ')}]\n${things ? `  things: [${things.join(', ')}]\n` : ''}${across ? `  across: [${across.join(', ')}]\n` : ''}`),
  ]
  const says = (...of: Parameters<typeof asks>) => found(...asks(...of)).map(({ code, path, severity }) => `${severity} ${code} ${path.join('.')}`)

  test('reaches the objects that it names, and the parts of its things that lie in its sources', () => {
    const files = readPackage(good('one-customer'))
    if (!files.ok) throw new Error('the example is broken')
    const pkg = files.package.model
    const call = { question: ['invoice'], things: ['customer'], across: ['erp', 'support'], limit: 10 }
    const all = [{ id: 'invoice', connection: 'erp' }, { id: 'account', connection: 'crm' }, { id: 'kna1', connection: 'erp' }, { id: 'client', connection: 'support' }]
    expect(objectsAsked({ connection: 'crm', call }, pkg)).toEqual(all)
    expect(objectsAsked({ connection: 'crm', call: { ...call, across: ['erp'] } }, pkg)).toEqual(all.slice(0, 3))
    // each of them once, also when somebody names a part beside its thing. What is not there, and a table in a source that is not asked, is said by the check
    expect(objectsAsked({ connection: 'crm', call: { ...call, question: ['account', 'invoice', 'parcel', 'nothing'], things: ['customer', 'plant', 'nobody'] } }, pkg).map(({ id }) => id)).toEqual(['account', 'invoice', 'kna1', 'client', 'plant'])
    expect(objectsAsked({ connection: 'erp', call: { question: ['invoice', 'kna1'], limit: 10 } }, pkg)).toEqual([{ id: 'invoice', connection: 'erp' }, { id: 'kna1', connection: 'erp' }])
    expect(connectionsOfRead({ connection: 'crm', call })).toEqual(['crm', 'erp', 'support'])
  })
  test('may leave a source of a thing out, as long as the one that leads is asked', () => {
    expect(says('crm', { things: ['customer'], across: ['erp'] })).toEqual([])
    expect(says('erp', { things: ['customer'], across: ['crm'] })).toEqual([])
    expect(says('erp', { question: [], things: ['customer'], across: ['crm'] })).toEqual([])
    expect(says('erp', { things: ['customer'], across: ['support'] })).toEqual(['error LEADING_PART_NOT_ASKED call.things.0'])
  })
  test('goes from one thing to the next by the links of the map, and a source without a way there is named', () => {
    // the freight and its depots are numbers over the line of an order, which is not named here
    expect(says('crm', { question: ['invoice', 'parcel'], things: ['customer', 'plant'], across: ['erp', 'freight'] })).toEqual(['warning NUMBER_NOT_ASKED thing', 'warning NUMBER_NOT_ASKED thing'])
    expect(says('crm', { question: ['invoice', 'parcel'], things: ['customer', 'plant', 'order-line'], across: ['erp', 'freight'] })).toEqual([])
    expect(says('crm', { question: ['invoice', 'parcel'], things: ['customer'], across: ['erp', 'freight'] })).toEqual(['warning NUMBER_NOT_ASKED thing', 'warning NUMBER_NOT_ASKED thing', 'warning SOURCE_NOT_LINKED call.across.1'])
    // the map has no thing of the CRM in it at all
    expect(says('crm', { question: ['parcel'], things: ['plant'], across: ['erp', 'freight'] })).toEqual(['warning NUMBER_NOT_ASKED thing', 'warning NUMBER_NOT_ASKED thing', 'warning SOURCE_NOT_NEEDED connection'])
  })
  test('needs a source of a kind that can be asked, and each one once', () => {
    const kind = swap('connections.yaml', '  support:\n    kind: sql', '  support:\n    kind: http')
    expect(found(kind).filter(({ file }) => file === ASK).map(({ code, path }) => [code, path.join('.')])).toEqual([['WRONG_CONNECTION', 'call.across.1']])
    expect(says('crm', { things: ['customer'], across: ['erp', 'erp'] })).toEqual(['error wrong_value call.across.1'])
    expect(says('crm', { things: ['customer'], across: ['erp', 'crm'] })).toEqual(['error wrong_value call.across.1'])
    // a thing can be asked in one source alone, and the tables have to lie there too
    expect(says('crm', { question: [], things: ['customer'] })).toEqual([])
    expect(says('crm', { things: ['customer'] })).toEqual(['error WRONG_CONNECTION call.question.0'])
    expect(says('erp', { question: [], things: ['customer'] })).toEqual(['error LEADING_PART_NOT_ASKED call.things.0'])
  })
  test('has examples about its things and its numbers over several sources, as far as its sources are asked', () => {
    const example = (query: string) => write('ontology/examples/by-region.yaml', `id: by-region\ntitle: By region\nquestion: Which region sells the most?\nquery: ${query}\nstate: approved\nsource: { kind: person, ref: The head of sales }\nowner: role:sales-head\nvalid: { from: 2027-01-01, until: null }\n`)
    const notUsed = (query: string, ...more: Change[]) => found(example(query), ...more).filter(({ code }) => code === 'EXAMPLE_NOT_USED').map(({ message }) => message)
    for (const query of ['SELECT c.country, turnover FROM customer c GROUP BY c.country', "SELECT date_trunc('month'), turnover WHERE during('this year') GROUP BY 1", 'SELECT c.country, sum(i.net_amount) AS net FROM invoice i JOIN customer c GROUP BY c.country']) expect([query, notUsed(query)]).toEqual([query, []])
    // the freight company is not asked by any read, and then nobody is told about it
    expect(notUsed('SELECT freight_share')).toEqual([expect.stringContaining('The query of the example "by-region" cannot be asked')])
    expect(notUsed('SELECT c.colour, turnover FROM customer c GROUP BY c.colour')).toEqual([expect.stringContaining('colour')])
    // over one source alone the thing is not there
    expect(notUsed('SELECT c.country, turnover FROM customer c GROUP BY c.country', ...asks('erp', {}))).toHaveLength(1)
  })
  test('works with the rights of the person where one of the sources does', () => {
    const rules = swap(ASK, '  limit: 200', '  person: row_rules\n  limit: 200')
    expect(found(rules).map(({ code, path }) => [code, path.join('.')])).toEqual([['wrong_value', 'call.person']])
    expect(found(rules, swap('connections.yaml', 'title: The ERP\n    access: itself', 'title: The ERP\n    access: person'))).toEqual([])
  })
})
