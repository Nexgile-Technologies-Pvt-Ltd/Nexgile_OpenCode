/** What a page asks for each store, the name of the connection of a base, and the test of a connection step by step (KBS-7). */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { ConnectionTest } from '../../../contracts/index.ts'
import { IndexAway, type IndexLook, StoreProblem } from '../../../search/stores/index.ts'
import { TRIED } from '../../../proof/tried.ts'
import type { FormField } from '../../form-fields.ts'
import { CompanyIndexSchema, connectionOfBase, indexForms, STORE_NAMES, testOfIndex, type WhatItDoes } from '../index.ts'
import { PROGRAMS } from './programs.ts'

/** Something that this field takes. */
const TYPED: Record<string, string> = { url: 'https://store.example.com', token_url: 'https://store.example.com/token', host: 'db.example.com', region: 'eu-central-1', project: 'example-knowledge' }
const typed = ({ name, type, choices, least }: FormField): unknown => choices?.[0] ?? TYPED[name] ?? (type === 'number' ? (least ?? 5) : type === 'yes' ? true : 'made-up')

describe('what a page asks', () => {
  test('each store has its form, and what somebody types there is taken', () => {
    expect(indexForms().map(({ store }) => store)).toEqual([...STORE_NAMES])
    for (const { store, title, example, fields, signIn } of indexForms()) {
      expect([store, title.trim() === title && title.length > 2, example.length > 5]).toEqual([store, true, true])
      expect(signIn.length).toBeGreaterThan(0)
      for (const { way, hasUser, fields: own } of signIn) {
        const needed = (some: readonly FormField[]) => Object.fromEntries(some.filter(({ isRequired }) => isRequired).map((field) => [field.name, typed(field)]))
        const settings = {
          base: 'help', use: 'read', store, ...needed(fields), ...(hasUser && { user: 'reads' }), sign_in: own.length > 0 ? { [way]: needed(own) } : way,
          index: store === 'mongodb-atlas' ? 'docs.parts/search' : store === 'neptune' ? 'Part' : 'help', fields: { text: 'content', rights: 'groups' }, rights: 'groups',
        }
        const read = CompanyIndexSchema.safeParse(settings)
        expect([store, way, read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)]).toEqual([store, way, []])
      }
    }
  })
  test('a store of AWS comes with the name of its service, so that nobody has to look it up', () => {
    expect(Object.fromEntries(indexForms().flatMap(({ store, signsAs }) => (signsAs === null ? [] : [[store, signsAs]])))).toEqual({ opensearch: 'es', neptune: 'neptune-db', 'neptune-analytics': 'neptune-graph' })
    for (const { store, signsAs, signIn } of indexForms()) expect([store, signsAs !== null]).toEqual([store, signIn.some(({ way }) => way === 'aws')])
  })
  test('a store that was never tried with the program itself says so', () => {
    const isReal = (store: string): boolean => PROGRAMS.some((one) => one.store === store) || TRIED.some((one) => one.kind === 'index' && one.system === store && one.with === 'real_account')
    for (const { store, isOnlyMadeUp } of indexForms()) expect([store, isOnlyMadeUp]).toEqual([store, !isReal(store)])
  })
  test('what each store does itself is said for an index that is there, and for one that the Runtime makes', () => {
    const [here, there] = [indexForms().find(({ store }) => store === 'neo4j')!, indexForms().find(({ store }) => store === 'rag-engine')!]
    expect(here.does).toEqual({ read: { words: 'there', meaning: 'there', filter: 'there', rights: 'there' }, write: { words: 'here', meaning: 'there', filter: 'here', rights: 'there' } })
    expect(there.does).toEqual({ read: { words: 'no', meaning: 'there', filter: 'there', rights: 'there' }, write: { words: 'here', meaning: 'there', filter: 'here', rights: 'here' } })
    for (const { store, writes, does } of indexForms()) expect([store, does.write !== null]).toEqual([store, writes])
  })
  test('and the guide has the same for every store', async () => {
    const guide = await Bun.file(join(import.meta.dir, '../../../../../../docs/agents/company-index.md')).text()
    const section = guide.split('### What each store does itself')[1]!.split('\n#')[0]!
    const rows = section.split('\n').filter((line) => line.startsWith('| `')).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    const cells = ({ words, meaning, filter, rights }: WhatItDoes) => [words, meaning, filter, rights]
    expect(rows).toEqual(indexForms().map(({ store, does: { read, write } }) => [`\`${store}\``, ...cells(read), ...(write ? [...cells(write), 'no gap'] : Array(5).fill('–'))]))
  })
  test('only what somebody in the machine room knows is left out', () => {
    for (const { store, fields, signIn } of indexForms()) for (const { name } of [...fields, ...signIn.flatMap(({ fields: own }) => own)]) expect([store, name === 'access']).toEqual([store, false])
  })
})

describe('the name of the connection of a base', () => {
  test('is the one of the base, and it stays under 64 letters without two bases having the same', () => {
    expect(connectionOfBase('help')).toBe('index-help')
    const long = 'a-very-long-name-of-a-knowledge-base-for-the-whole-company-in-all'
    const [one, two] = [connectionOfBase(`${long}-north`), connectionOfBase(`${long}-south`)]
    expect(one).not.toBe(two)
    for (const name of [one, two, connectionOfBase('x'.repeat(57)), connectionOfBase('x'.repeat(58))]) expect(name).toMatch(/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/)
    expect(connectionOfBase('x'.repeat(57))).toBe(`index-${'x'.repeat(57)}`)
    expect(connectionOfBase(`${long}-north`)).toBe(one)
  })
})

describe('the test of a connection', () => {
  const look: IndexLook = { parts: 18_402, fields: [], isWhole: true }
  const of = ({ ok, steps }: ConnectionTest) => [ok, ...steps.map(({ question, state, code }) => `${question} ${code ?? state}`)]
  const tried = (come: () => Promise<IndexLook>, isEncrypted = true) => testOfIndex({ title: 'Qdrant', isEncrypted }, come)
  const away = (code: string, mayPass = true) => () => Promise.reject(new IndexAway(code, `It is ${code}.`, mayPass))

  test('says each step that went well, with the number of the parts', async () => {
    const good = await tried(() => Promise.resolve(look))
    expect(of(good)).toEqual([true, 'reached yes', 'certificate yes', 'sign_in yes', 'can_read yes', 'no_write not_tested'])
    expect(good.steps.find(({ question }) => question === 'can_read')!.message).toContain('18402')
    expect(of(await tried(() => Promise.resolve({ ...look, parts: null }), false))).toEqual([true, 'reached yes', 'certificate not_tested', 'sign_in yes', 'can_read yes', 'no_write not_tested'])
  })
  test('and stops at the one that did not', async () => {
    for (const code of ['away', 'timeout', 'canceled']) expect(of(await tried(away(code)))).toEqual([false, `reached ${code}`, 'certificate not_tested', 'sign_in not_tested', 'can_read not_tested', 'no_write not_tested'])
    expect(of(await tried(away('not_trusted', false)))).toEqual([false, 'reached yes', 'certificate not_trusted', 'sign_in not_tested', 'can_read not_tested', 'no_write not_tested'])
    for (const code of ['sign_in_needed', 'no_login', 'no_secret']) expect(of(await tried(away(code, false)))).toEqual([false, 'reached yes', 'certificate yes', `sign_in ${code}`, 'can_read not_tested', 'no_write not_tested'])
    expect(of(await tried(() => Promise.reject(new StoreProblem('no_index', 'It is not there.'))))).toEqual([false, 'reached yes', 'certificate yes', 'sign_in not_tested', 'can_read no_index', 'no_write not_tested'])
  })
  test('and does not miss an index that the Runtime has not made yet', async () => {
    const notMadeYet = await testOfIndex({ title: 'Qdrant', isEncrypted: true, notMadeYet: true }, () => Promise.reject(new StoreProblem('no_index', 'It is not there.')))
    expect(of(notMadeYet)).toEqual([true, 'reached yes', 'certificate yes', 'sign_in yes', 'can_read yes', 'no_write not_tested'])
    expect(notMadeYet.steps.find(({ question }) => question === 'can_read')!.message).toBe('The Runtime makes the index as soon as a document has its vectors.')
    expect(of(await testOfIndex({ title: 'Qdrant', isEncrypted: true, notMadeYet: true }, away('sign_in_needed', false)))[3]).toBe('sign_in sign_in_needed')
  })
  test('a mistake of the program is not said to be one of the store', async () => {
    expect(await tried(() => Promise.reject(new TypeError('x'))).catch((error: Error) => error.name)).toBe('TypeError')
  })
})
