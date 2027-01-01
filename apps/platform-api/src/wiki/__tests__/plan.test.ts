import { describe, expect, test } from 'bun:test'
import { chooseFiles, rolesOf, type RepoFile } from '../choose.ts'
import { FileFinder, freeSlug, objectIn, pageOfNewFile, planPages, proposedPages, slugOf, treeOf } from '../plan.ts'
import { excerptOf, isShown, readFile, withoutSecrets } from '../reading.ts'

const file = (path: string, size = 2_000): RepoFile => ({ path, sha: path, size })
const shop = ['README.md', 'package.json', 'Dockerfile', 'src/main.ts', 'src/orders/order.ts', 'src/orders/routes.ts', 'src/orders/refund.ts', 'src/pay/pay.ts', 'src/pay/providers/index.ts', 'src/mail/templates.ts', 'db/migrations/001_orders.sql', 'src/pay/__tests__/pay.test.ts'].map((path) => file(path))
const plan = (proposed: string | null, over: Partial<Parameters<typeof planPages>[0]> = {}) =>
  planPages({ files: shop, chosen: chooseFiles(shop), language: 'en', proposed: proposed === null ? null : proposedPages(proposed), wanted: undefined, before: [], ...over })

describe('which files are read', () => {
  test('of a small repository all', () => {
    const chosen = chooseFiles(shop)
    expect(chosen.files).toHaveLength(shop.length)
    expect(chosen.unread).toBeNull()
    expect(chosen.files.slice(0, 2).map((one) => one.path)).toEqual(['README.md', 'package.json'])
  })

  test('of 30,000 files some of each part, what explains the whole first, and what is left out is said', () => {
    const many = [
      file('README.md'),
      ...Array.from({ length: 24_000 }, (_, i) => file(`apps/huge/src/area${i % 40}/file${i}.ts`)),
      ...Array.from({ length: 5_000 }, (_, i) => file(`packages/p${i % 25}/src/f${i}.ts`)),
      file('packages/p3/package.json'),
      file('services/small/main.go'),
      ...Array.from({ length: 900 }, (_, i) => file(`data/dump${i}.json`, 900_000)),
    ]
    const started = performance.now()
    const chosen = chooseFiles(many, 400)
    expect(performance.now() - started).toBeLessThan(2_000)
    const paths = chosen.files.map((one) => one.path)
    expect(paths).toHaveLength(400)
    expect(paths[0]).toBe('README.md')
    expect(paths).toContain('services/small/main.go')
    expect(paths).toContain('packages/p3/package.json')
    expect(new Set(paths.map((path) => path.split('/').slice(0, 2).join('/'))).size).toBeGreaterThan(20)
    expect(paths.some((path) => path.startsWith('data/'))).toBe(false)
    expect(chosen.unread!.files).toBe(29_003 - 400)
    expect(chosen.unread!.folders.length).toBeGreaterThan(5)
  })

  test('nothing there', () => {
    expect(chooseFiles([])).toEqual({ files: [], parts: [], unread: null })
  })

  test('what a file is for', () => {
    expect([...rolesOf('src/orders/routes.ts')]).toEqual(['code', 'interface'])
    expect([...rolesOf('.github/workflows/ci.yml')]).toEqual(['tool'])
    expect([...rolesOf('db/migrations/001_orders.sql')]).toEqual(['code', 'data'])
    expect([...rolesOf('src/pay/__tests__/pay.test.ts')]).toEqual(['test'])
  })
})

describe('which pages there are', () => {
  test('without a readable answer the usual ones, from the files that fit them', () => {
    const pages = plan(null)
    expect(pages.map((page) => [page.slug, page.title])).toEqual([
      ['start-here', 'Start here'], ['how-the-parts-fit', 'How the parts fit'], ['start-and-test-it', 'Start and test it'], ['ways-through-the-code', 'Ways through the code'], ['data', 'Data'], ['interfaces', 'Interfaces'], ['ten-usual-tasks', 'Ten usual tasks'],
    ])
    expect(pages[0]!.files[0]).toBe('README.md')
    expect(pages.find((page) => page.kind === 'data')!.files).toEqual(['db/migrations/001_orders.sql'])
    expect(pages.every((page) => page.files.length > 0)).toBe(true)
  })

  test('the first page is written from the README, or else the manifest, of every product', () => {
    const own = (paths: string[]) => paths.map((path) => ({ path, sha: '', size: 500 }))
    const files = own(['README.md', 'products/shop/README.md', 'products/shop/package.json', 'products/shop/apps/web/package.json', 'products/till/package.json', 'products/till/src/main.ts', 'products/help/README.md', 'products/help/test/README.md', 'src/main.ts'])
    const [start] = planPages({ files, chosen: chooseFiles(files), language: 'en', wanted: undefined, proposed: [{ kind: 'overview', title: 'Start here', about: '', under: '', files: ['README.md', 'products/shop/README.md', 'src/main.ts'] }], before: [] })
    expect(start!.files.slice(0, 5)).toEqual(['README.md', 'products/help/README.md', 'products/shop/README.md', 'products/till/package.json', 'src/main.ts'])
  })

  test('the ways through the code stand under their page, files that are not there are left out, one that is meant is found', () => {
    const pages = plan(
      `Here it is:\n\`\`\`json\n${JSON.stringify({
        pages: [
          { kind: 'flow', title: 'An order is paid', about: 'From the basket to the mail', files: ['src/pay/pay.ts', 'src/gone.ts', 'orders/order.ts', 'src/mail/'] },
          { kind: 'flow', title: 'A refund', files: ['src/orders/refund.ts'] },
          { kind: 'flow', title: 'Only files that are not there', files: ['x.ts'] },
          { kind: 'poem', title: 'Roses', files: ['README.md'] },
          { kind: 'overview', title: 'Ignored: we have a name for it', about: 'What it is', files: ['README.md'] },
        ],
      })}\n\`\`\`\nBye`,
    )
    const at = pages.findIndex((page) => page.kind === 'flows')
    expect(pages.slice(at, at + 4).map((page) => [page.slug, page.parent])).toEqual([['ways-through-the-code', null], ['an-order-is-paid', 'ways-through-the-code'], ['a-refund', 'ways-through-the-code'], ['data', null]])
    expect(pages[at + 1]!.files).toEqual(['src/pay/pay.ts', 'src/orders/order.ts', 'src/mail/templates.ts'])
    expect(pages[0]).toMatchObject({ title: 'Start here', about: 'What it is' })
    expect(pages.some((page) => page.title === 'Roses')).toBe(false)
  })

  test('the pages that the file names, in its order, with its own ones', () => {
    const pages = plan(null, { wanted: [{ usual: 'setup' }, { usual: 'overview' }, { own: { title: 'How refunds work', about: '', files: ['src/orders/refund.ts'] } }, { own: { title: 'Mail', about: 'The templates', files: [] } }] })
    expect(pages.map((page) => [page.kind, page.title])).toEqual([['setup', 'Start and test it'], ['overview', 'Start here'], ['own', 'How refunds work'], ['own', 'Mail']])
    expect(pages[2]!.files).toEqual(['src/orders/refund.ts'])
    expect(pages[3]!.files[0]).toBe('src/mail/templates.ts')
  })

  test('titles in German, and addresses that stay when the language changes', () => {
    expect(plan(null, { language: 'de-AT' }).map((page) => [page.slug, page.title]).slice(0, 2)).toEqual([['start-here', 'Hier anfangen'], ['how-the-parts-fit', 'Wie die Teile zusammenpassen']])
  })

  test('a page keeps its address when it is planned again', () => {
    const answer = JSON.stringify({ pages: [{ kind: 'flow', title: 'An order is paid', files: ['src/pay/pay.ts'] }] })
    const pages = plan(answer, { before: [{ slug: 'the-old-address', kind: 'flow', title: 'An order is paid' }] })
    expect(pages.find((page) => page.kind === 'flow')!.slug).toBe('the-old-address')
  })

  test('areas can stand under areas, in a large repository', () => {
    const files = Array.from({ length: 900 }, (_, i) => file(`apps/a${i % 9}/src/f${i}.ts`))
    const answer = { pages: [{ kind: 'area', title: 'The shop', files: ['apps/a1/'] }, { kind: 'area', title: 'Mail', files: ['apps/a3/'] }, { kind: 'area', title: 'Payment', under: 'The shop', files: ['apps/a2/'] }] }
    const pages = planPages({ files, chosen: chooseFiles(files), language: 'en', proposed: proposedPages(JSON.stringify(answer)), wanted: undefined, before: [] })
    expect(pages.filter((page) => page.kind === 'area').map((page) => [page.slug, page.parent])).toEqual([['the-shop', 'how-the-parts-fit'], ['payment', 'the-shop'], ['mail', 'how-the-parts-fit']])
    const alone = planPages({ files, chosen: chooseFiles(files), language: 'en', proposed: null, wanted: undefined, before: [] })
    expect(alone.filter((page) => page.kind === 'area').length).toBeGreaterThan(4)
  })
})

describe('addresses', () => {
  test('of every script, without what an address does not take', () => {
    expect(slugOf('  An order is paid!  ')).toBe('an-order-is-paid')
    expect(slugOf('Größe & Preis')).toBe('größe-preis')
    expect(slugOf('注文の支払い')).toBe('注文の支払い')
    expect(slugOf('<b>🎉</b>')).toBe('b-b')
    expect(slugOf('🎉')).toBe('page')
    expect(freeSlug('A', new Set(['a', 'a-2']))).toBe('a-3')
  })
})

describe('answers of a model', () => {
  test('an object is found in every kind of wrapping, and nothing else is one', () => {
    expect(objectIn('```json\n{"wrong":[1,],}\n```')).toEqual({ wrong: [1] })
    expect(objectIn('no')).toBeNull()
    expect(objectIn('{"a":')).toBeNull()
    expect(proposedPages('{"pages":[]}')).toBeNull()
    expect(proposedPages('{"pages":"x"}')).toBeNull()
    expect(proposedPages('{"pages":[1,null,{"kind":7,"files":[1,"a"]}]}')).toEqual([{ kind: '', title: '', about: '', under: '', files: ['a'] }])
  })

  test('orders in a title become words, and nothing leads out of the repository', () => {
    const pages = plan(JSON.stringify({ pages: [{ kind: 'flow', title: '[x](https://evil.example) \u202Eabc', files: ['../../etc/passwd', '/etc/passwd', 'src/pay/pay.ts'] }] }))
    expect(pages.find((page) => page.kind === 'flow')).toMatchObject({ title: 'x abc', files: ['src/pay/pay.ts'] })
  })
})

describe('where a new file belongs', () => {
  const pages = [
    { kind: 'overview' as const, slug: 'o', files: ['src/pay/pay.ts', 'src/pay/index.ts', 'src/pay/more.ts'] },
    { kind: 'flow' as const, slug: 'f', files: ['src/pay/pay.ts'] },
    { kind: 'interfaces' as const, slug: 'i', files: ['src/orders/routes.ts'] },
  ]
  test('the page from its folder, else from the folder above, else none', () => {
    expect(pageOfNewFile('src/pay/voucher.ts', pages)?.slug).toBe('f')
    expect(pageOfNewFile('src/pay/providers/new.ts', pages)?.slug).toBe('f')
    expect(pageOfNewFile('billing/a.ts', pages)).toBeNull()
  })
})

test('a tree without the page above, and one that goes round', () => {
  expect(treeOf([{ slug: 'b', parent: 'gone' }, { slug: 'a', parent: null }]).map((page) => page.slug)).toEqual(['b', 'a'])
  expect(treeOf([{ slug: 'b', parent: 'a' }, { slug: 'a', parent: 'b' }]).map((page) => page.slug)).toEqual(['b', 'a'])
})

describe('what a model sees', () => {
  test('numbers in front of each line; of a long file the beginning and the definitions', () => {
    const lines = Array.from({ length: 3_000 }, (_, i) => (i % 100 === 99 ? `export function step${i + 1}() {` : `  // line ${i + 1} is here and says a little`))
    const read = readFile('a.ts', 'x', lines.join('\n'))
    const excerpt = excerptOf(read, 12_000, [{ from: 2_050, to: 2_052 }])
    expect(excerpt.text.length).toBeLessThan(13_500)
    expect(excerpt.text).toContain('2051:   // line 2051 is here')
    expect(excerpt.text).toContain('2900: export function step2900() {')
    expect(excerpt.text).toContain('are not shown')
    expect(isShown({ path: 'a.ts', from: 2_050, to: 2_052 }, read, excerpt)).toBe(true)
    expect(isShown({ path: 'a.ts', from: 2_150, to: 2_152 }, read, excerpt)).toBe(false)
    expect(isShown({ path: 'a.ts', from: 2_999, to: 3_200 }, read, excerpt)).toBe(false)
    expect(isShown({ path: 'b.ts', from: 1, to: 1 }, undefined, undefined)).toBe(false)
  })

  test('no key and no password, and the numbers stay', () => {
    const lines = ['const a = 1', '-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA1234567890abcdefghijklmnop', 'qrstuvwxyz', '-----END RSA PRIVATE KEY-----', `const token = "ghp_${'a1B2'.repeat(9)}"`, 'const b = 2'] // gitleaks:allow: a test value, not a secret (OPS-05)
    const clean = withoutSecrets(lines)
    expect(clean).toHaveLength(lines.length)
    expect(clean.join('\n')).not.toContain('MIIEow')
    expect(clean.join('\n')).not.toContain('ghp_a1B2')
    expect([clean[0], clean[6]]).toEqual(['const a = 1', 'const b = 2'])
  })
})

test('finding files by what is meant', () => {
  const finder = new FileFinder(shop)
  expect(finder.find('`./src/pay/pay.ts:18-44`', 5)).toEqual(['src/pay/pay.ts'])
  expect(finder.find('src/orders', 2)).toHaveLength(2)
  expect(finder.find('src/**/*.sql', 5)).toEqual([])
  expect(finder.find('*.sql', 5)).toEqual(['db/migrations/001_orders.sql'])
})
