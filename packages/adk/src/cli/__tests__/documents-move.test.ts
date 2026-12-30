/** `documents move`: what it sends to the Runtime, what it writes into the package, and that it changes nothing when somebody has to look first. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inChanges } from '../bases.ts'
import { buildCli, type TestCli } from './cli.ts'
import { edit, FIXTURES } from './exit-codes.ts'
import { KEY, startDouble, type Double } from './runtime-double.ts'

// each command starts a program of its own, and some tests need several, which takes seconds on a busy machine
setDefaultTimeout(60_000)

let cli: TestCli
let double: Double
let folder: string
beforeAll(async () => void (cli = await buildCli()))
afterAll(() => cli.remove())
beforeEach(async () => {
  double = await startDouble()
  folder = join(cli.folder, 'helpdesk')
  cpSync(join(FIXTURES, 'helpdesk'), folder, { recursive: true })
})
afterEach(() => {
  double.close()
  rmSync(folder, { recursive: true, force: true })
})

const move = (...args: string[]) => cli.call(['documents', 'move', 'helpdesk', ...args], { env: { NEXGILE_RUNTIME: double.address, NEXGILE_ACCESS_KEY: KEY } })
const TO = ['--base', 'shop-rules']
const file = (name: string) => readFileSync(join(folder, name), 'utf8')
/** Every file with its text. */
const state = () => Object.fromEntries((readdirSync(folder, { recursive: true }) as string[]).filter((name) => /\.(?:md|yaml|cedar)$/.test(name)).sort().map((name) => [name, file(name)]))
const sent = () => double.changes.map(({ method, path, json }) => ({ method, path: path.slice('/agents/api/v1/areas/finance/'.length), json }))
const base = () => double.contents.bases!.get('shop-rules')!

describe('documents move', () => {
  test('makes the base, brings the documents, changes one connection, and says what it did', async () => {
    writeFileSync(join(folder, 'documents/parcels.md'), '---\nid: parcels\ntitle: Parcels\nsource: https://intranet.acme.test/parcels\ndate: 2026-12-01\n---\n\nA parcel to Austria costs 7.90 euros.\n')
    const before = state()
    const { exit, out, error } = await move(...TO, '--title', 'Rules of the shop')
    expect({ exit, out }).toEqual({ exit: 0, out: 'helpdesk/connections.yaml changed: the connection "handbook" leads to the knowledge base "shop-rules".\n' })
    expect(error.trim().split('\n')).toEqual([
      'The knowledge base "shop-rules" was made in Finance. The role finance-head answers for it.',
      '2 documents of the package are in its version 1, which answers now.',
      'The read find-rules of the package searches there with the next release.',
      'In the package the documents stay for its tests and tries only. Correct a text in the knowledge base from now on, without a release.',
      'Next: "nexgile-agents test", and then a new version of the package with sign, install and activate.',
    ])
    expect(sent()).toEqual([
      { method: 'POST', path: 'knowledge-bases', json: { id: 'shop-rules', title: 'Rules of the shop', owner: 'finance-head', editors: ['builder'], agents: ['helpdesk'] } },
      { method: 'POST', path: 'knowledge-bases/shop-rules/changes', json: { remove: [], put: [
        { name: 'parcels', title: 'Parcels', text: 'A parcel to Austria costs 7.90 euros.\n', address: 'https://intranet.acme.test/parcels', changedOn: '2026-12-01T00:00:00Z' },
        { name: 'returns', title: 'Returns and refunds', text: expect.stringContaining('A lamp can be returned within 30 days.') },
      ] } },
    ])
    const { 'connections.yaml': connections, ...rest } = state()
    const { 'connections.yaml': connectionsBefore, ...restBefore } = before
    expect(rest).toEqual(restBefore)
    expect(connections).toBe(connectionsBefore!.replace('    kind: documents\n    title: The handbook of the shop\n    access: itself\n', '    kind: knowledge\n    base: shop-rules\n    test_documents: [parcels, returns]\n    title: The handbook of the shop\n    access: itself\n'))
    expect((await cli.call(['check', 'helpdesk'])).exit).toBe(0)

    // once more: nothing is left to do, and nobody is asked
    double.changes.length = 0
    expect(await move(...TO)).toMatchObject({ exit: 0, out: '', error: 'The connection "handbook" leads to the knowledge base "shop-rules" already. Nothing was changed.\n' })
    expect(sent()).toEqual([])
  })

  test('waits until everything is read, and says when the owner has to approve it first', async () => {
    double.contents.looksUntilRead = 2
    await move(...TO)
    rmSync(folder, { recursive: true })
    cpSync(join(FIXTURES, 'helpdesk'), folder, { recursive: true })
    Object.assign(base(), { needsApproval: true, agents: [] })
    const { exit, json } = await move(...TO, '--json')
    expect(exit).toBe(0)
    expect(json).toEqual({ ok: true, area: 'finance', base: 'shop-rules', made: false, connection: 'handbook', reads: ['find-rules'], documents: ['returns'], unreadable: [], version: 2, answers: false, isOpen: false, written: ['helpdesk/connections.yaml'] })
  })

  test('of a base that is there: a document that says something else stands in the way, until somebody says that it is replaced', async () => {
    await move(...TO)
    rmSync(folder, { recursive: true })
    cpSync(join(FIXTURES, 'helpdesk'), folder, { recursive: true })
    base().documents.set('returns', { title: 'Returns and refunds', text: 'A lamp can be returned within 60 days.\n' })
    double.changes.length = 0
    const before = state()
    const refused = await move(...TO, '--title', 'Another one')
    expect(refused).toMatchObject({ exit: 1, error: 'The knowledge base "shop-rules" has the document returns already, and it says something else there. Nothing was changed. Compare them, and then replace those of the base with --replace, or take another base.\n' })
    expect({ sent: sent(), state: state() }).toEqual({ sent: [], state: before })
    // this key may not read in it, so nobody knows whether they are the same
    base().may.search = false
    expect((await move(...TO)).error).toContain('it says something else there, or nobody can tell with this access key.')
    const done = await move(...TO, '--replace', '--title', 'Another one')
    expect(done).toMatchObject({ exit: 0 })
    expect(done.error).toContain('The knowledge base "shop-rules" was there already in Finance. Its title and its owner stay as they are.\n')
    expect(base().documents.get('returns')!.text).toContain('within 30 days')
    expect(base().title).toBe('The handbook of the shop')
  })

  test('brings what is known about a document beside its text, and another country in the base stands in the way like another text', async () => {
    const parcels = '---\nid: parcels\ntitle: Parcels\nfields:\n  country: [DE, AT]\n---\n\nA parcel costs 7.90 euros.\n'
    const again = () => {
      rmSync(folder, { recursive: true })
      cpSync(join(FIXTURES, 'helpdesk'), folder, { recursive: true })
      writeFileSync(join(folder, 'documents/parcels.md'), parcels)
      double.changes.length = 0
    }
    again()
    expect((await move(...TO)).exit).toBe(0)
    expect(sent()[1]!.json.put[0]).toEqual({ name: 'parcels', title: 'Parcels', text: 'A parcel costs 7.90 euros.\n', fields: { country: ['DE', 'AT'] } })

    // the same in another order and in small letters is the same
    base().documents.get('parcels')!.fields = { Country: ['at', 'de'] }
    again()
    expect((await move(...TO)).exit).toBe(0)

    base().documents.get('parcels')!.fields = { country: ['CH'] }
    again()
    expect(await move(...TO)).toMatchObject({ exit: 1, error: expect.stringContaining('has the document parcels already, and it says something else there.') })
    expect(sent()).toEqual([])
    expect((await move(...TO, '--replace')).exit).toBe(0)
    expect(base().documents.get('parcels')!.fields).toEqual({ country: ['DE', 'AT'] })
  })

  test('opens a base to the package, or says who does it', async () => {
    await move(...TO)
    for (const [set, says, agents] of [[true, '', ['offers', 'helpdesk']], [false, 'The base is not open to the package "helpdesk" yet. Whoever owns it puts the package on its list.', ['offers']]] as const) {
      rmSync(folder, { recursive: true })
      cpSync(join(FIXTURES, 'helpdesk'), folder, { recursive: true })
      Object.assign(base(), { agents: ['offers'] })
      base().may.set = set
      const { exit, error } = await move(...TO)
      expect({ exit, agents: base().agents }).toEqual({ exit: 0, agents: [...agents] })
      if (says === '') expect(error).not.toContain('not open to')
      else expect(error).toContain(says)
    }
  })

  test('says which documents nobody can read', async () => {
    writeFileSync(join(folder, 'documents/later.md'), '---\nid: later\ntitle: Later\n---\n\n<!-- comes later -->\n')
    expect((await move(...TO)).error).toContain('Nobody can read anything in the document later, so it is not in the base.')
  })

  const refusals: Array<[string, () => void, string[], number, string]> = [
    ['no base', () => {}, [], 2, 'Say which knowledge base: --base refund-rules.'],
    ['a name that no base can have', () => {}, ['--base', 'Shop Rules'], 2, '"Shop Rules" cannot be the name of a knowledge base.'],
    ['a name that begins with a digit', () => {}, ['--base', '2-rules'], 2, 'It begins with a letter'],
    ['a connection that is not there', () => {}, [...TO, '--connection', 'handbok'], 2, 'There is no connection "handbok" in this package. There are: ledgerly, handbook.'],
    ['a connection to something else', () => {}, [...TO, '--connection', 'ledgerly'], 1, 'The connection "ledgerly" does not lead to the documents of this package.'],
    ['two connections to the documents', () => edit(join(folder, 'connections.yaml'), 'connections:\n', 'connections:\n  policies: { kind: documents, access: itself }\n'), TO, 2, 'Several connections of this package lead to its documents: policies, handbook. Say which one: --connection policies.'],
    ['no connection to documents', () => cpSync(join(FIXTURES, 'refund'), folder, { recursive: true, force: true }), TO, 1, 'No connection of this package leads to its own documents'],
    ['a package that cannot be read', () => writeFileSync(join(folder, 'connections.yaml'), 'connections: 3\n'), TO, 1, 'connections.yaml'],
    ['an area without bases', () => void (double.contents.bases = null), TO, 1, 'Finance has no knowledge bases. An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Knowledge bases". Whoever runs the Runtime can do the same with "features: [knowledge]" in its settings file.'],
    ['a base of others', () => void double.contents.bases!.set('shop-rules', { id: 'shop-rules', title: 'Rules', owner: 'hr', editors: [], agents: [], needsApproval: false, inUse: 1, latest: 1, may: { search: false, change: false, set: false, give: false, approve: false }, documents: new Map() }), TO, 3, 'this access key may not change its documents. Its owner is the role hr. Nothing was changed.'],
  ]
  test.each(refusals)('is refused and changes nothing: %s', async (_, prepare, args, exit, says) => {
    prepare()
    const before = state()
    const ended = await move(...args)
    expect(ended).toMatchObject({ exit, error: expect.stringContaining(says) })
    expect({ state: state(), sent: sent() }).toEqual({ state: before, sent: [] })
  })

  test('facts keep the documents in the package', async () => {
    rmSync(folder, { recursive: true })
    cpSync(join(FIXTURES, 'everything'), folder, { recursive: true })
    const { exit, error } = await move(...TO)
    expect({ exit, error }).toMatchObject({ exit: 1, error: expect.stringContaining('gives facts of the documents (by-facts), and facts are kept with the documents of the package.') })
    expect(sent()).toEqual([])
  })

  test('a package in code is changed in its code', async () => {
    rmSync(folder, { recursive: true })
    mkdirSync(folder)
    writeFileSync(join(folder, 'package.json'), '{ "name": "helpdesk", "type": "module" }\n')
    writeFileSync(join(folder, 'agents.ts'), 'export default {}\n')
    const { exit } = await move(...TO)
    expect(exit).not.toBe(0)
    expect(sent()).toEqual([])
  })
})

test('many documents come in as few changes as they fit into', () => {
  const sizes = (all: string[], most: { count: number; bytes: number }) => inChanges(all, most).map((one) => one.length)
  expect(sizes([], { count: 3, bytes: 100 })).toEqual([])
  expect(sizes(['a', 'b', 'c', 'd'], { count: 3, bytes: 100 })).toEqual([3, 1])
  // each is three bytes with its quotes: exactly the limit is one change, and one that is too large stands alone
  expect(sizes(['a', 'b', 'c'], { count: 9, bytes: 6 })).toEqual([2, 1])
  expect(sizes(['a', 'ü'.repeat(9), 'b', 'c'], { count: 9, bytes: 6 })).toEqual([1, 1, 2])
  expect(inChanges(['a', 'b', 'c'], { count: 2, bytes: 99 }).flat()).toEqual(['a', 'b', 'c'])
})
