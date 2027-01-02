/** Tries to hurt the program, or to get around it, with a file of a thing or of a word (rules C5 and P4 of docs/security/company-map.md, #2478). */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { fileURLToPath } from 'node:url'
import { readPackage } from '../../files/index.ts'
import { commonKeyMaker } from '../../key-rules/index.ts'
import { commonNames, MapThingSchema, ownField, PACKAGE_LIMITS, readPart } from '../../schema/index.ts'
import { checkPackage } from '../index.ts'
import { good } from './helpers.ts'

const entry = { title: 'A try', state: 'draft', owner: 'role:sales-head', valid: { from: '2027-01-01', until: null }, source: { kind: 'person', ref: 'Eddie' } }
const thing = (more: object) => readPart(MapThingSchema, { id: 'customer', ...entry, ...more })
const says = (more: object): [string, string][] => {
  const read = thing(more)
  return read.ok ? [] : read.problems.map(({ path, message }) => [path.join('.'), message])
}
const crm = (more: object = {}) => ({ in: { crm: { object: 'account', key: 'account_no', ...more } } })
/** What a person waits for a sentence about one file. */
const SOON = 500
const soon = <T>(work: () => T): T => {
  const from = performance.now()
  const result = work()
  expect(performance.now() - from).toBeLessThan(SOON)
  return result
}

describe('too much of something is refused with one sentence, before anything is worked out', () => {
  test('a beginning of 1 MB', () => {
    const problems = soon(() => says(crm({ strip: 'C'.repeat(1_000_000) })))
    expect(problems).toEqual([['in.crm.strip', `This text has 1000000 characters. At most ${PACKAGE_LIMITS.keyPiece} are possible.`]])
    expect(problems[0]![1].length).toBeLessThan(300)
  })
  test('a table with 100,000 values', () => {
    const values = (length: number) => crm({ values: Array.from({ length }, (_, i) => ({ from: `a${i}`, to: 'b' })) })
    expect(soon(() => says(values(100_000)))).toEqual([['', 'This file holds more than 200000 values.']])
    expect(soon(() => says(values(50_000)))).toEqual([['in.crm.values', expect.stringContaining(String(PACKAGE_LIMITS.keyValues))]])
  })
  test('a thing with 10,000 parts', () => {
    const problems = soon(() => says({ leading: 'p0', in: Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`p${i}`, { object: `o${i}`, key: 'no' }])) }))
    expect(problems).toEqual([['in', `At most ${PACKAGE_LIMITS.partsOfThing} parts are possible. There are 10000.`]])
  })
  test('a key of 10,000 fields', () => {
    const problems = soon(() => says(crm({ key: Array.from({ length: 10_000 }, (_, i) => `f${i}`), join: '-' })))
    expect(problems).toEqual([['in.crm.key', expect.stringContaining(String(PACKAGE_LIMITS.keyParts))]])
  })
  test('a file of 2 MB is not even read', () => {
    const files = new Map(good('one-customer')).set('ontology/things/customer.yaml', new TextEncoder().encode(`title: ${'x'.repeat(2_000_000)}`))
    const read = soon(() => readPackage(files))
    expect(read.problems.filter(({ file }) => file === 'ontology/things/customer.yaml').map(({ message }) => message)).toEqual([expect.stringContaining('1 MB')])
  })
  test('1,000 things and 1,000 words in one package are checked within a few seconds', () => {
    const files = new Map(good('one-customer'))
    const text = (path: string) => new TextDecoder().decode(files.get(path)!)
    const [aThing, aWord] = [text('ontology/things/plant.yaml'), text('ontology/words/key-account.yaml')]
    for (let i = 0; i < 1000; i++) {
      files.set(`ontology/things/plant-${i}.yaml`, new TextEncoder().encode(aThing))
      files.set(`ontology/words/word-${i}.yaml`, new TextEncoder().encode(aWord.replace(/title: .*/, `title: Word ${i}`)))
    }
    const from = performance.now()
    checkPackage(files)
    expect(performance.now() - from).toBeLessThan(5000)
  })
})

describe('names that every object of JavaScript has', () => {
  const NAMES = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'] as const

  test('no part has one, and none is taken for a part that is there', () => {
    for (const name of NAMES) expect([name, says({ in: JSON.parse(`{"${name}": {"object": "account", "key": "no"}}`) }).length]).toEqual([name, 1])
    const [noId, noPart] = ['"constructor" cannot be an id, because programs use this word for something else. Choose another one.', '"constructor" is no part of this thing. Write one of "crm".']
    expect(says({ ...crm(), leading: 'constructor' })).toEqual([['leading', noId], ['leading', noPart]])
    expect(says({ ...crm(), leads: { name: 'constructor' } })).toEqual([['leads.name', noId], ['leads.name', noPart]])
  })
  test('a field with such a name is a field like any other, and one that nobody wrote is not there', () => {
    for (const name of NAMES) {
      expect([name, ownField({ fields: {} }, name), commonNames({ fields: {} })(name)]).toEqual([name, name, name])
      expect([name, ownField({ fields: { [name === '__proto__' ? 'proto' : name]: 'a' } }, name)]).toEqual([name, name === '__proto__' ? name : 'a'])
    }
  })
  test('a key with such a text is a key, and no value of a table', () => {
    const key = commonKeyMaker(['no'], { values: [{ from: 'D', to: 'DE' }] })
    for (const name of NAMES) expect(key([name])).toBe(name)
  })
  test('the rule for one field of a key does not come out of nowhere', () => {
    for (const name of NAMES) expect(says(crm({ key: ['no', 'position'], join: '-', by_field: JSON.parse(`{"${name}": {"zeros": "none"}}`) })).length).toBeGreaterThan(0)
  })
})

describe('a text of an entry is a text', () => {
  const ODD = [`' or 1=1 --`, `"; drop table x; --`, '\\', `\\' or 1=1 --`, '`x`', '[x]; --', '’ or 1=1', '/* x */', '$1', ':1', '?', '@p1', '%s', '${input.x}', '.*', '(a+)+$', '[', '(?:']

  test('what looks like a program in the rule of a key is taken off as it stands there, and nothing else', () => {
    for (const odd of ODD) {
      const read = thing(crm({ strip: odd, values: [{ from: 'x', to: odd }] }))
      expect([odd, read.ok]).toEqual([odd, true])
      const key = commonKeyMaker(['no'], { strip: odd, values: [{ from: 'x', to: odd }] })
      expect([odd, key([`${odd}4711`]), key(['4711']), key(['x'])]).toEqual([odd, '4711', '4711', odd])
    }
  })
  test('a line end and a zero sign have no place in it', () => {
    for (const odd of ['a\nb', 'a\u0000b', '\u0000']) expect([odd, says(crm({ strip: odd })).length]).toEqual([odd, 1])
  })
  test('no regular expression is made out of a text of an entry', async () => {
    const own = ['key-rules/index.ts', 'check/things.ts', 'schema/things.ts', 'schema/words.ts', 'schema/key-rules.ts']
    const root = fileURLToPath(new URL('../../', import.meta.url))
    expect([...new Glob('{key-rules,check,schema}/*.ts').scanSync(root)].map((file) => file.replaceAll('\\', '/')).filter((file) => own.includes(file)).sort()).toEqual([...own].sort())
    for (const file of own) expect([file, /new RegExp|\bRegExp\(|\.match\((?!\/)/.test(await Bun.file(root + file).text())]).toEqual([file, false])
  })
})
