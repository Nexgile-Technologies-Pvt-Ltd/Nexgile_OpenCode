/** The files of a company map (USE-9): every entry comes back from its file as it was, whatever it says, and a mistake names its line. */
import { describe, expect, test } from 'bun:test'
import { canonicalText } from '@nexgile/agent-ontology/entry'
import { COMPANY_MAP_KINDS, type CompanyMapKind } from '@nexgile/platform-client'
import { decorate, randomFrom, randomValue, type Random } from '../../../../../../packages/agent-spec/src/files/__tests__/random.ts'
import { WORDS } from '../../__tests__/company-world.ts'
import { bytesOfEntry, fileOf, filesOfMap, HEAD, headOf, keyOfFile, NoFile, readMap, type FiledEntry } from '../format.ts'

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)
const bytes = (words: string) => new TextEncoder().encode(words)
const filesOf = (files: Record<string, string>) => new Map(Object.entries(files).map(([path, words]) => [path, bytes(words)]))
const canBeKept = (value: unknown): boolean => { try { canonicalText(value); return true } catch { return false } }

/** Any entry of this kind: most of them are as they should be, and some say what nobody checks. */
function anEntry(random: Random, kind: CompanyMapKind, id: string): FiledEntry {
  const content: Record<string, unknown> = { ...structuredClone(WORDS[kind](id)), id, source: { kind: 'database', ref: 'crm', place: `sales.${id}` }, owner: 'role:sales-lead', valid: { from: '2026-05-01', until: null } }
  const words = (): string => { for (;;) { const value = randomValue(random, 2); if (typeof value === 'string') return value } }
  if (random(2) === 0) content.description = words()
  if (random(3) === 0) content.title = words()
  if (random(4) === 0) for (;;) { const value = randomValue(random); if (value !== undefined && canBeKept(value)) { content[['description', 'source', 'fields', 'made_up', 'when'][random(5)]!] = value; break } }
  return { kind, id, area: random(4) === 0 ? ['Sales', 'yes', '01', 'Finance: abroad', '# 1', 'null'][random(6)]! : null, content: content as FiledEntry['content'] }
}
const entriesOf = (seed: number, count: number): FiledEntry[] => {
  const random = randomFrom(seed)
  return Array.from({ length: count }, (_, n) => anEntry(random, COMPANY_MAP_KINDS[random(COMPANY_MAP_KINDS.length)]!, `entry-${n}`))
}
const back = (files: ReadonlyMap<string, Uint8Array>): FiledEntry[] => {
  const read = readMap(files)
  expect(read.mistakes).toEqual([])
  return read.entries.map(({ kind, id, area, content }) => ({ kind, id, area, content }))
}

describe('out and in', () => {
  test('whatever an entry says, its file says it, and the file of that is the same', () => {
    let different = 0
    for (let seed = 1; seed <= 60; seed++) {
      const entries = entriesOf(seed, 20)
      const files = filesOfMap(entries)
      const again = back(files)
      expect(again).toEqual(entries)
      for (const [at, entry] of entries.entries()) if (canonicalText(again[at]!.content) !== canonicalText(entry.content)) different++
      const second = filesOfMap([...again].reverse())
      for (const [path, written] of files) if (text(second.get(path)) !== text(written)) different++
    }
    expect(different).toBe(0)
  })

  test('also when somebody moved lines, wrote comments and saved it on Windows', () => {
    const random = randomFrom(7)
    for (const entry of entriesOf(8, 120)) {
      const written = text(bytesOfEntry(entry))
      const same = (words: string) => { const { entries } = readMap(filesOf({ [fileOf(entry)]: words })); return entries.length === 1 && canonicalText(entries[0]!.content) === canonicalText(entry.content) }
      const decorated = decorate(random, written, same)
      expect(same(`\uFEFF${decorated.replaceAll('\n', '\r\n')}`) || decorated.includes('\r')).toBe(true)
      // what nobody changed stays, with its comments
      expect(text(bytesOfEntry(entry, bytes(decorated)))).toBe(decorated)
    }
  })

  test('each kind has a folder, and nothing of a state is in a file', () => {
    const entries = COMPANY_MAP_KINDS.map((kind) => ({ kind, id: 'one', area: null, content: { ...WORDS[kind]('one'), id: 'one', state: 'approved', approved: { by: 'person:x' } } as unknown as FiledEntry['content'] }))
    const files = filesOfMap(entries)
    expect([...files.keys()]).toEqual([HEAD, ...COMPANY_MAP_KINDS.map((kind) => (kind === 'match' ? 'ontology/matches/one.yaml' : `ontology/${kind}s/one.yaml`))])
    expect([...files.keys()].slice(1).map((path) => keyOfFile(path)?.kind)).toEqual([...COMPANY_MAP_KINDS])
    expect([...files.values()].map(text).join('').match(/^(state|approved):/m)).toBeNull()
    expect(back(files).map(({ content }) => content)).toEqual(COMPANY_MAP_KINDS.map((kind) => ({ ...WORDS[kind]('one'), id: 'one' })) as never)
  })

  test('the areas: a line each, in the order of their names, and the comments of the head stay', () => {
    const of = (...areas: Array<[string, string | null]>) => areas.map(([id, area]) => ({ kind: 'number', id, area, content: { id } }) as FiledEntry)
    expect(text(headOf(of(['b', 'Sales'], ['a', 'no'], ['c', null])))).toBe(`format: nexgile.company-map/v1\nareas:\n  number/a: "no"\n  number/b: Sales\n`)
    expect(text(headOf(of(['c', null])))).toBe('format: nexgile.company-map/v1\n')
    const mine = '# ours\nformat: nexgile.company-map/v1\nareas:\n  number/b: Sales # since May\n'
    expect(text(headOf(of(['a', 'Stock'], ['b', 'Sales']), bytes(mine)))).toBe('# ours\nformat: nexgile.company-map/v1\nareas:\n  number/a: Stock\n  number/b: Sales # since May\n')
  })

  test('an entry that is larger than a file can be is named', () => {
    const large = { kind: 'word', id: 'long', area: null, content: { ...WORDS.word('long'), id: 'long', description: 'x'.repeat(1024 * 1024) } } as unknown as FiledEntry
    expect(() => filesOfMap([large])).toThrow(NoFile)
  })

  test('a large map: no difference', () => {
    const entries = entriesOf(99, Number(process.env.COMPANY_MAP_TEST_ENTRIES ?? 2_000))
    expect(back(filesOfMap(entries))).toEqual(entries)
  }, 60_000)
})

describe('mistakes', () => {
  const GOOD = text(bytesOfEntry({ kind: 'word', content: { ...WORDS.word('client'), id: 'client', source: { kind: 'person', ref: 'Sales' }, owner: 'role:sales', valid: { from: '2026-05-01', until: null } } as never }))
  const FILE = 'ontology/words/client.yaml'
  const wrong = (files: Record<string, string>) => { const { mistakes, entries } = readMap(filesOf(files)); return [...mistakes, ...entries.flatMap((entry) => entry.mistakes)].map(({ file, line, field, message }) => [file, line, field, message] as const) }
  const inFile = (words: string, path = FILE) => wrong({ [path]: words }).map(([, line, field, message]) => [line, field, message])

  test('a good file has none', () => expect(inFile(GOOD)).toEqual([]))

  test.each<[string, string, number | null, string, RegExp]>([
    ['a field without an end', `${GOOD}more: "no end\n`, 8, '', /quotation mark that stands here is never closed/],
    ['two fields of one name', `${GOOD}title: Twice\n`, 8, '', /"title" is there twice/],
    ['a name for a part, as it is used for bombs', 'id: client\ntitle: &a Client\ndescription: *a\n', 2, 'title', /gives a name to this part/],
    ['a tab', 'id: client\n\ttitle: x\n', 2, '', /tab/i],
    ['a list instead of fields', '- id: client\n', 1, '', /has fields/],
    ['only a text', 'client\n', 1, '', /has fields/],
    ['an empty file', '', 1, '', /is empty/],
    ['a field that no word has', `${GOOD}colour: red\n`, 8, 'colour', /no field "colour"/],
    ['a field that is missing', GOOD.replace(/^title: .*\n/m, ''), 1, 'title', /"title" is missing/],
    ['a wrong type', GOOD.replace(/^title: .*$/m, 'title: [a, b]'), 2, 'title', /text/],
    ['a day that is none', GOOD.replace('2026-05-01', '2026-02-31'), 7, 'valid.from', /no day 2026-02-31/],
    ['another id', GOOD.replace('id: client', 'id: buyer'), 1, 'id', /This is "buyer", but the file is called "client"/],
    ['a number with a point', `${GOOD}colour: { red: [1, 1.5] }\n`, 8, 'colour.red.1', /number with a point/],
    ['a sign that turns the text around', GOOD.replace('What people', 'What \u202Epeople'), 1, '', /turns the direction/],
  ])('%s', (_, words, line, field, message) => {
    const found = inFile(words)
    expect(found[0]).toEqual([line, field, expect.stringMatching(message)])
  })

  test('the head', () => {
    const inHead = (words: string) => inFile(words, HEAD)
    expect(inHead('format: nexgile.company-map/v2\n')).toEqual([[1, 'format', 'These files have the format "nexgile.company-map/v2", and this version knows "nexgile.company-map/v1".']])
    expect(inHead('areas:\n  number/a: Sales\n')[0]).toEqual([1, 'format', expect.stringContaining('format')])
    expect(inHead('format: nexgile.company-map/v1\nareas:\n  number/a: Sales\n  turnover: Sales\n  thing/a/b: x\n  page/a: x\n').map(([line]) => line)).toEqual([4, 5, 6])
    expect(inHead(`format: nexgile.company-map/v1\nareas:\n  number/a: ${'x'.repeat(200)}\n`)[0]!.slice(0, 2)).toEqual([3, 'areas.number/a'])
    expect(inHead('format: nexgile.company-map/v1\nmore: 1\n')[0]!.slice(0, 2)).toEqual([2, 'more'])
  })

  test('where a file stands, and two that are one on Windows', () => {
    expect(wrong({ 'ontology/figures/a.yaml': GOOD, 'ontology/words/a/b.yaml': GOOD, 'ontology/a.yaml': GOOD, 'ontology/words/a.txt': 'x', 'ontology/README.md': '# What is here', 'ontology/words/Not-Good!.yaml': GOOD, 'ontology/words/b.yaml': GOOD.replace('id: client', 'id: b'), 'ontology/words/B.yaml': GOOD.replace('id: client', 'id: b') }).map(([file, , , message]) => [file, message.slice(0, 48)])).toEqual([
      ['ontology/figures/a.yaml', 'There is no folder "ontology/figures/". Possible'], ['ontology/words/a/b.yaml', 'An entry has its file in a folder of its kind: "'], ['ontology/a.yaml', 'An entry has its file in a folder of its kind: "'],
      ['ontology/words/a.txt', 'The file of an entry ends with ".yaml".'], ['ontology/words/Not-Good!.yaml', 'An id has only small letters a to z, digits and '], ['ontology/words/B.yaml', '"ontology/words/b.yaml" is there as well. The tw'],
    ])
    expect(wrong({ [FILE]: GOOD, 'ontology/words/client.yml': GOOD }).map(([file, , , message]) => [file, message])).toEqual([['ontology/words/client.yml', '"ontology/words/client.yaml" is there as well. The two are one file on Windows and on macOS.']])
  })
})
