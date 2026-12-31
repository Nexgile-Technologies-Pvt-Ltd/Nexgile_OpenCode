import { describe, expect, test } from 'bun:test'
import { designNameOf, newPageNames, PAGE_NAME_CHARS, pageMeant, pageTitles, type NamedFeature, type OwnPage } from '../page-names.ts'
import { pageFinder, withoutLostLinks, withPageLinks } from '../page-links.ts'

const feature = (id: string, name: string, over: Partial<NamedFeature> = {}): NamedFeature => ({ id, name, code: id.toUpperCase(), parentId: null, ...over })

describe('what the pages of a run are called (WHL-3)', () => {
  test('a name is made of the name of the feature, and nobody has it: no page, no design, no other feature', () => {
    const names = newPageNames([feature('a', 'Orders and returns'), feature('b', 'Orders & returns'), feature('c', 'Orders, and returns!'), feature('d', 'Stock')], new Set(['stock']))
    expect([...names]).toEqual([['a', 'orders-and-returns'], ['b', 'orders-returns'], ['c', 'orders-and-returns-2'], ['d', 'stock-2']])
  })

  test('a name whose design would have the name of something else is not free, and the other way round', () => {
    expect(newPageNames([feature('a', 'Stock')], new Set(['stock-design'])).get('a')).toBe('stock-2')
    const names = newPageNames([feature('a', 'Stock'), feature('b', 'Stock design')], new Set())
    expect([...names.values()]).toEqual(['stock', 'stock-design-2'])
  })

  test('a name in another script gets the code of its feature', () => {
    const names = newPageNames([feature('ord', '注文'), feature('ret', '返品'), feature('mix', '注文 2')], new Set(['ret']))
    expect([...names.values()]).toEqual(['ord', 'ret-2', '2'])
  })

  test('a long name leaves room for its design, also with a number behind it', () => {
    const long = 'A feature with a name that is so long that nobody would ever want to read it to its end'
    const names = [...newPageNames([feature('a', long), feature('b', long), feature('c', long)], new Set()).values()]
    expect(new Set(names).size).toBe(3)
    for (const name of names) {
      expect(name.length).toBeLessThanOrEqual(PAGE_NAME_CHARS)
      expect(designNameOf(name)).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
      expect(name).not.toMatch(/-$/)
    }
  })

  test('a name with a bar in it has none in its title, else a table or a link would end there', () => {
    const f = (id: string, name: string) => ({ id, parentId: null, code: id.toUpperCase(), name })
    expect([...pageTitles([f('a', 'Yes | no'), f('b', 'Yes / no'), f('c', '|Orders|')]).values()].sort()).toEqual(['/ Orders /', 'Yes / no', 'Yes / no (B)'])
  })

  test('two features with one name: the one below another says whose it is', () => {
    const titles = pageTitles([feature('ord', 'Orders'), feature('s1', 'Settings', { parentId: 'ord' }), feature('set', 'settings '), feature('ret', 'Returns'), feature('s2', 'Settings', { parentId: 'ret' }), feature('s3', 'SETTINGS', { parentId: 'ret' })])
    expect(Object.fromEntries(titles)).toEqual({ ord: 'Orders', ret: 'Returns', s1: 'Settings (Orders)', set: 'settings', s2: 'Settings (Returns)', s3: 'SETTINGS (S3)' })
  })

  const own: OwnPage[] = [
    { featureId: '1', title: 'Orders', name: 'orders' },
    { featureId: '2', title: 'Orders export', name: 'orders-export' },
    { featureId: '3', title: 'Rückgaben', name: 'ruckgaben' },
    { featureId: '4', title: '注文', name: 'ord' },
  ]
  const meant = (kind: 'feature' | 'system_design', title: string, name?: string): string | null => pageMeant(own, { kind, title, ...(name ? { name } : {}) })?.featureId ?? null

  test('a feature is found by its title, else by its name', () => {
    expect(meant('feature', 'orders')).toBe('1')
    expect(meant('feature', ' Orders  Export')).toBe('2')
    expect(meant('feature', 'Export of the orders', 'orders-export')).toBe('2')
    expect(meant('feature', 'Orders-Export')).toBe('2')
    expect(meant('feature', '注文')).toBe('4')
    expect(meant('feature', 'Orders', 'ruckgaben')).toBe('1')
  })

  test('a design is found by its name, else by the longest title in its own', () => {
    expect(meant('system_design', 'Anything', 'orders-design')).toBe('1')
    expect(meant('system_design', 'Orders export design')).toBe('2')
    expect(meant('system_design', 'Entwurf: Rückgaben')).toBe('3')
    expect(meant('system_design', '注文の設計')).toBe('4')
  })

  test('a page of nobody else is meant: a branch cannot write one that is not its own', () => {
    expect(meant('feature', 'Payments')).toBeNull()
    expect(meant('feature', 'Payments', 'payments')).toBeNull()
    expect(meant('feature', 'Orders of the week')).toBeNull()
    expect(meant('system_design', 'Payments design', 'payments-design')).toBeNull()
    expect(pageMeant([], { kind: 'feature', title: 'Orders' })).toBeNull()
  })
})

describe('the links between the pages of a run (WHL-3)', () => {
  const base = 'https://app.example.test/o/acme/specs/SHOP'
  const find = pageFinder([
    { title: 'Returns', name: 'returns', address: `${base}/features/returns` },
    { title: 'Lists [A] and B', name: 'lists', address: `${base}/features/lists` },
    { title: 'Yes | no', name: 'yes-no', address: `${base}/features/yes-no` },
  ])

  test('a page in double brackets becomes a link, by its title or its name', () => {
    expect(withPageLinks('See [[Returns]], [[returns|what comes back]] and [[RETURNS]].', find)).toBe(`See [Returns](${base}/features/returns), [what comes back](${base}/features/returns) and [Returns](${base}/features/returns).`)
    expect(withPageLinks('[[lists]]', find)).toBe(`[Lists \\[A\\] and B](${base}/features/lists)`)
  })

  test('a title with brackets or a line of its own', () => {
    const link = `[Lists \\[A\\] and B](${base}/features/lists)`
    expect(withPageLinks('See [[Lists [A] and B]], [[Lists [A] and B|all]] and [[Yes | no]].', find)).toBe(`See ${link}, [all](${base}/features/lists) and [Yes | no](${base}/features/yes-no).`)
    expect(withPageLinks('[[Gone [x]]] and x[[1]][2]', find)).toBe('Gone [x] and x1[2]')
  })

  test('what is no page stays as words', () => {
    expect(withPageLinks('See [[Payments]] and [[Payments|the money]].', find)).toBe('See Payments and the money.')
  })

  test('code stays as it is: references, spans and fences', () => {
    const text = ['#[[file:src/returns.ts]] and `a[[Returns]]`, [[Returns]]', '```ts', 'const x = rows[[Returns]]', '```', '~~~', '[[Returns]]', '```', '~~~', '[[Returns]]'].join('\n')
    const link = `[Returns](${base}/features/returns)`
    expect(withPageLinks(text, find)).toBe(['#[[file:src/returns.ts]] and `a[[Returns]]`, ' + link, '```ts', 'const x = rows[[Returns]]', '```', '~~~', '[[Returns]]', '```', '~~~', link].join('\n'))
  })

  test('a link to a page that never came is plain words, and every other link stays', () => {
    // the addresses hold the origin of the web app, and its pages are looked up by their path: the app may have moved since
    const project = new URL(base).pathname
    const there = new Set([`${project}/features/returns`])
    const text = [
      `[Returns](${base}/features/returns), [Stock \\[A\\] \`x\`](${base}/features/stock) and [its design](${base}/design/stock-design#part)`,
      `[Returns](${base}/features/returns?tab=1#REQ-RET-001) [plan](${base}/s/plan/tasks) [out](https://example.test/features/stock)`,
      `\`[Stock](${base}/features/stock)\``,
    ].join('\n')
    expect(withoutLostLinks(text, project, (path) => there.has(path))).toBe(
      [
        `[Returns](${base}/features/returns), Stock [A] \`x\` and its design`,
        `[Returns](${base}/features/returns?tab=1#REQ-RET-001) [plan](${base}/s/plan/tasks) [out](https://example.test/features/stock)`,
        `\`[Stock](${base}/features/stock)\``,
      ].join('\n'),
    )
    expect(withoutLostLinks('nothing', project, () => false)).toBe('nothing')
  })

  test('a long text of brackets takes no time', () => {
    const began = performance.now()
    withPageLinks('[['.repeat(100_000), find)
    withPageLinks('`['.repeat(50_000), find)
    withoutLostLinks(`](${base}/${'['.repeat(100_000)}${'](a'.repeat(50_000)}`, base, () => false)
    expect(performance.now() - began).toBeLessThan(2_000)
  })
})
