import { describe, expect, test } from 'bun:test'
import type { KnownRepository } from '../../../code-index/hosted/search/service.ts'
import { lookUp, placesIn } from '../references.ts'
import { type FileRead, namesOf } from '../tools.ts'

const found = (answer: string) => placesIn(answer).map(({ at: _, ...place }) => Object.values(place).join(' '))

describe('places in an answer', () => {
  test('as models write them', () => {
    expect(found('`shop/src/a.ts:5`')).toEqual(['shop/src/a.ts 5'])
    expect(found('`a.ts:5-9` `b.ts:5–9` `c.ts:L5-L9` `d.ts#L5-L9` `e.ts:5, 9` `f.ts:9-5`')).toEqual(['a.ts 5 9', 'b.ts 5 9', 'c.ts 5 9', 'd.ts 5 9', 'e.ts 5', 'f.ts 9'])
    expect(found('Look at shop/src/a.ts:5, then (shop/src/b.ts:7-8).')).toEqual(['shop/src/a.ts 5', 'shop/src/b.ts 7 8'])
    expect(found('[shop/src/b.ts:7] ((shop/src/c.ts:8)) (app)/a/page.tsx:2 ((app)/b/page.tsx:3)')).toEqual(['shop/src/b.ts 7', 'shop/src/c.ts 8', '(app)/a/page.tsx 2', '(app)/b/page.tsx 3'])
    expect(found('**`shop/src/a.ts:5`** and [`shop/b.ts:1`](x)')).toEqual(['shop/src/a.ts 5', 'shop/b.ts 1'])
    expect(found('`shop/src/größe/日本.ts:5` `shop/a file (1).ts:3` `app/[id]/page.tsx:2` app/[id]/page.tsx:4')).toEqual(['shop/src/größe/日本.ts 5', 'shop/a file (1).ts 3', 'app/[id]/page.tsx 2', 'app/[id]/page.tsx 4'])
    expect(found('`shop/Dockerfile:3`')).toEqual(['shop/Dockerfile 3'])
  })

  test('each once, in the order of the answer, and never out of a piece of code', () => {
    expect(found('`a/b.ts:5` and `a/b.ts:5` and `a/b.ts:6`')).toEqual(['a/b.ts 5', 'a/b.ts 6'])
    expect(found('Before `a/b.ts:1`\n```ts\n`a/c.ts:2` a/d.ts:3\n```\nafter `a/e.ts:4`\n~~~\na/f.ts:5\n~~~')).toEqual(['a/b.ts 1', 'a/e.ts 4'])
    expect(found('An open one\n```\na/c.ts:2')).toEqual([])
  })

  test('what only looks like one', () => {
    for (const text of ['`localhost:3000`', '`http://127.0.0.1:4100`', '`https://acme.test/a.ts:5`', '12:30', '`12:30`', '`ratio:5`', 'at 10.0.0.1:80', '`a.ts`', '`a.ts:`', '`a.ts:five`', '`:5`', 'word:5', 'http://acme.test/a/b.ts:5'])
      expect([text, found(text)]).toEqual([text, []])
  })

  test('a long answer of nothing but slashes takes no time', () => {
    const started = performance.now()
    placesIn(`${'a/'.repeat(50_000)} ${'`'.repeat(50_000)} ${'(['.repeat(20_000)} ${'a.b:'.repeat(20_000)}`)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

const repository = (id: string, fullName: string, provider = 'github'): KnownRepository => ({
  id, fullName, provider, htmlUrl: `https://git.acme.test/${fullName}`, defaultBranch: 'main', state: 'ready', why: null, index: { commit: 'c'.repeat(40), builtAt: new Date(0), files: 1, filesTotal: 1, isBehind: false },
}) as KnownRepository

describe('looking them up', () => {
  const [shop, api] = [repository('1', 'acme/shop'), repository('2', 'acme/shop/api')]
  const FILES: Record<string, string[] | null> = { '1:src/a.ts': Array.from({ length: 100 }, (_, i) => `line ${i + 1}`), '1:api/x.ts': ['of shop'], '2:x.ts': ['of the api'], '1:big.bin': null, '1:wide.ts': ['w'.repeat(5_000)], '2:src/only.ts': ['1', '2'] }
  const seen: Record<string, string[]> = { 'src/only.ts': ['2'], 'src/both.ts': ['1', '2'] }
  const look = (answer: string) => lookUp(placesIn(answer), {
    repositories: [{ name: 'shop', repository: shop }, { name: 'api', repository: api }], seen: (path) => seen[path] ?? [],
    file: async (r, path): Promise<FileRead | null> => (`${r.id}:${path}` in FILES ? { repository: r, commit: 'c'.repeat(40), lines: FILES[`${r.id}:${path}`]! } : null),
  })

  test('a place has the lines around it, its commit and the page of its host', async () => {
    const { places: [one], lost } = await look('`shop/src/a.ts:50-52`')
    expect(one).toMatchObject({ at: 'shop/src/a.ts:50-52', repositoryId: '1', path: 'src/a.ts', line: 50, to: 52, from: 42, commit: 'c'.repeat(40), branch: 'main' })
    expect(one!.text.split('\n')).toEqual(Array.from({ length: 23 }, (_, i) => `line ${42 + i}`))
    expect(one!.url).toStartWith('https://git.acme.test/acme/shop/blob/')
    expect(one!.url).toContain('L50')
    expect(lost).toEqual([])
  })

  test('at the ends of a file, of a wide line, of very many lines', async () => {
    const { places } = await look('`shop/src/a.ts:1` `shop/src/a.ts:100` `shop/src/a.ts:95-900` `shop/wide.ts:1` `shop/src/a.ts:1-100`')
    expect(places.map((p) => [p.from, p.text.split('\n').length, p.to ?? null])).toEqual([[1, 13, null], [92, 9, null], [87, 14, 100], [1, 1, null], [1, 60, 100]])
    expect(places[3]!.text).toHaveLength(502)
  })

  test('the whole name before the short one, a path without its repository, and one of two', async () => {
    const { places, lost } = await look('`acme/shop/api/x.ts:1` `shop/api/x.ts:1` `API/x.ts:1` `src/only.ts:2` `src/both.ts:1`')
    expect(places.map((p) => [p.at, p.repositoryId])).toEqual([['acme/shop/api/x.ts:1', '2'], ['shop/api/x.ts:1', '1'], ['API/x.ts:1', '2'], ['src/only.ts:2', '2']])
    expect(lost).toEqual(['src/both.ts:1'])
  })

  test('what is not there is lost: a file, a line behind the end, line 0, a file without text', async () => {
    const { places, lost } = await look('`shop/no.ts:1` `shop/src/a.ts:101` `shop/src/a.ts:0` `shop/big.bin:1` `shop/../../etc/passwd.txt:1`')
    expect(places).toEqual([])
    expect(lost).toEqual(['shop/no.ts:1', 'shop/src/a.ts:101', 'shop/src/a.ts:0', 'shop/big.bin:1', 'shop/../../etc/passwd.txt:1'])
  })

  test('a name without a folder that nobody has is no place of this code, and is left as it is', async () => {
    expect(await look('`index.ts:5` and `node.js:18`')).toEqual({ places: [], lost: [] })
  })

  test('no more than forty with their lines', async () => {
    const { places, lost } = await look(Array.from({ length: 60 }, (_, i) => `\`shop/src/a.ts:${i + 1}\``).join(' '))
    expect([places.length, lost.length]).toEqual([40, 0])
  })
})

describe('the names of repositories', () => {
  const names = (...list: Array<[string, string?]>) => [...namesOf(list.map(([fullName, provider = 'github'], i) => ({ id: String(i), fullName, provider }))).values()]
  test('short where only one has it, and each once', () => {
    expect(names(['acme/shop'], ['acme/mail'])).toEqual(['shop', 'mail'])
    expect(names(['acme/shop'], ['other/Shop'], ['acme/mail'])).toEqual(['acme/shop', 'other/Shop', 'mail'])
    expect(names(['group/sub/shop'], ['shop'])).toEqual(['group/sub/shop', 'shop'])
    expect(names(['acme/shop'], ['acme/shop', 'gitlab'], ['acme/shop', 'gitlab'])).toEqual(['github:acme/shop', 'gitlab:acme/shop', 'gitlab:acme/shop#2'])
    expect(names()).toEqual([])
  })
})
