import { describe, expect, test } from 'bun:test'
import { type KnownPerson, MOST_PRIVATE_PLACES, privatePlaces, withoutApprovals } from '../index.ts'

const encoder = new TextEncoder()
const files = (texts: Record<string, string>) => new Map(Object.entries(texts).map(([path, text]) => [path, encoder.encode(text)]))
const PEOPLE: KnownPerson[] = [{ name: 'Mia Berg', email: 'mia@northwind.com' }, { name: 'May', email: 'may@northwind.com' }, { name: 'José  Núñez', email: null }, { name: "Anne-Marie O'Neil", email: null }, { name: '王小明', email: null }, { name: null, email: null }]
const found = (text: string, file = 'agents/reader.md') => privatePlaces(files({ [file]: text }), PEOPLE).places.map(({ what, text: words }) => `${what}: ${words}`)

describe('an address', () => {
  test.each([
    ['https://acme.service-now.com/api', 'address: https://acme.service-now.com/api'],
    ['see postgres://reader@db7:5432/sales.', 'address: postgres://reader@db7:5432/sales.'],
    ['jdbc:oracle://erp01:1521/x', 'address: jdbc:oracle://erp01:1521/x'],
    ['the host 10.2.0.15:8443 answers', 'address: 10.2.0.15:8443'],
    ['erp.acme.internal is the host', 'address: erp.acme.internal'],
    ['http://[fd00::1]:8080/x', 'address: http://[fd00::1]:8080/x'],
    ['http://localhost:4151', 'address: http://localhost:4151'],
  ])('%s', (text, wanted) => {
    expect(found(text)).toEqual([wanted])
  })

  test.each(['https://example.com/help', 'https://shop.example/x', 'version 1.2.3', 'v10.0.0.1', '999.1.1.1', 'number 1.2.3.4.5', '${input.url}', 'https://${input.host}/x', 'the local team', 'a.local_name'])('%s is none', (text) => {
    expect(found(text)).toEqual([])
  })

  test('a document may name a page of the internet, and none inside the company', () => {
    expect(found('Read https://www.iso.org/standard.html', 'documents/guide.md')).toEqual([])
    expect(found('Read https://wiki.acme.corp/x and https://intranet/x', 'documents/guide.md')).toEqual(['address: https://wiki.acme.corp/x', 'address: https://intranet/x'])
  })
})

describe('a person', () => {
  test.each([
    ['Ask Mia Berg first.', 'person: Mia Berg'],
    ['ask MIA  BERG', 'person: MIA BERG'],
    ['José Núñez knows', 'person: José Núñez'],
    ['José Núñez, written in another way'.normalize('NFD'), `person: ${'José Núñez'.normalize('NFD')}`],
    ['Anne-Marie O’Neil', 'person: Anne-Marie O’Neil'],
    ['Mia\n  Berg signs', 'person: Mia Berg'],
    ['请联系王小明处理', 'person: 王小明'],
    ['owner: person:mia@northwind.com', 'person: person:mia@northwind.com'],
    ['owner: person:mia', 'person: person:mia'],
    ['write to somebody.else@gmail.com', 'person: somebody.else@gmail.com'],
  ])('%s', (text, wanted) => {
    expect(found(text)).toEqual([wanted])
  })

  test.each(['It may rain in May.', 'Mia', 'Mia Bergmann', 'Mia, Berg', 'Mia is on the Berg', 'Lamia Berg', 'person: person:mia@acme.test', 'write to help@example.com', 'role:finance-head', 'the person: a customer'])('%s is none', (text) => {
    expect(found(text)).toEqual([])
  })

  test('a document may name a service desk, and nobody who works here', () => {
    expect(found('Write to help@northwind.com or mia@northwind.com', 'documents/help.md')).toEqual(['person: mia@northwind.com'])
  })

  test('a member with an address of an example is still a member', () => {
    expect(privatePlaces(files({ 'agents/a.md': 'Ask kim@acme.test' }), [{ name: null, email: 'Kim@acme.test' }]).places).toHaveLength(1)
  })
})

test('a secret is named with its place, and never repeated', () => {
  const key = ['sk', 'proj', `${'aB3dE5fG7h'.repeat(4)}`].join('-')
  const { places } = privatePlaces(files({ 'agents/reader.md': `first line\nThe key is ${key}.` }), PEOPLE)
  expect(places).toEqual([{ file: 'agents/reader.md', line: 2, what: 'secret', text: null }])
  expect(JSON.stringify(places)).not.toContain('aB3dE5')
})

test('a secret in a file that is no text is named too, without its place', () => {
  const key = ['sk', 'proj', `${'aB3dE5fG7h'.repeat(4)}`].join('-')
  const picture = (more: string) => Uint8Array.from([0x89, 0x50, 0xff, 0, ...new TextEncoder().encode(more), 0])
  const { places, rest } = privatePlaces(new Map([['skills/letters/assets/a.png', picture(key)], ['skills/letters/assets/b.png', picture('paper')]]), PEOPLE)
  expect([places, rest]).toEqual([[{ file: 'skills/letters/assets/a.png', line: 1, what: 'secret', text: null }], 0])
})

test('the places come by file and line, and one that is an address and a person at once comes once', () => {
  const { places } = privatePlaces(files({ 'workflows/b.yaml': 'x: 1\ny: https://mia@erp.acme.internal/x\n', 'agents/a.md': 'Mia Berg\n\n10.0.0.1' }), PEOPLE)
  expect(places.map(({ file, line, what }) => `${file}:${line} ${what}`)).toEqual(['agents/a.md:1 person', 'agents/a.md:3 address', 'workflows/b.yaml:2 address'])
})

test('of very many places the first hundred are named, and the others are counted', () => {
  const { places, rest } = privatePlaces(files({ 'documents/list.md': 'Mia Berg\n'.repeat(250) }), PEOPLE)
  expect(places).toHaveLength(MOST_PRIVATE_PLACES)
  expect(rest).toBe(150)
})

test('a large file with thousands of near misses and 20,000 people is read at once', () => {
  const people = Array.from({ length: 20_000 }, (_, n) => ({ name: `Person Number${n}`, email: `p${n}@northwind.com` }))
  const start = performance.now()
  privatePlaces(files({ 'documents/large.md': 'a.b-c.d1.2.3.4x person of Person Number '.repeat(20_000), 'documents/dots.md': `${'a.'.repeat(300_000)}` }), people)
  privatePlaces(files({ 'documents/mails.md': 'kim@northwind.com 10.0.0.1\n'.repeat(35_000) }), people)
  expect(performance.now() - start).toBeLessThan(5_000)
})

describe('approvals', () => {
  const approved = 'approved:\n  by: person:mia@northwind.com\n  at: 2026-12-01T10:00:00Z\n  digest: sha256:00\n'
  test('who approved an entry goes, and everything else stays as it stands, comments too', () => {
    const rule = `# our rule\nid: r\ntitle: R\nstate: approved # yes\n${approved}note: x\n`
    const now = withoutApprovals(files({ 'ontology/rules/r.yaml': rule, 'agents/a.md': approved }))
    expect(new TextDecoder().decode(now.get('ontology/rules/r.yaml'))).toBe('# our rule\nid: r\ntitle: R\nstate: approved # yes\nnote: x\n')
    expect(new TextDecoder().decode(now.get('agents/a.md'))).toBe(approved)
    expect(privatePlaces(new Map([...now].filter(([path]) => path.startsWith('ontology/'))), PEOPLE).places).toEqual([])
  })

  test('a draft that cannot be read stays as it is, and its person is found', () => {
    const broken = files({ 'ontology/rules/r.yaml': `id: [\n${approved}` })
    expect(withoutApprovals(broken)).toEqual(broken)
    expect(privatePlaces(withoutApprovals(broken), PEOPLE).places).toHaveLength(1)
  })
})
