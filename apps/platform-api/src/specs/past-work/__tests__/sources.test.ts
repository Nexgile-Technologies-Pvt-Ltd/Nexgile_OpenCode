/** PAS-1: what is kept of a commit's words: a title that says something, tickets, a day that can be; never a person or a secret. */
import { describe, expect, test } from 'bun:test'
import { leftOutWithoutReading } from '../left-out.ts'
import { daysOf, kept, People, saysNothing, textOf } from '../sources.ts'

const of = (message: string, subjects: string[] = [], request: { title: string; body: string; people?: string[] } | null = null, people: string[] = []) =>
  textOf({ message, subjects }, request, request ? [...people, ...(request.people ?? [])] : people)

describe('the title', () => {
  test('behind what each host writes', () => {
    const titles = [
      'Merge pull request #12 from acme/basket\n\nBasket with a sum\n\nMore',
      "Merge branch 'basket' into 'main'\n\nBasket with a sum\n\nSee merge request acme/shop!31",
      'Merged PR 41: Basket with a sum',
      'Merged in feature/basket (pull request #5)\n\nBasket with a sum\n\nApproved-by: Kim Lee',
      'Pull request #8: Basket with a sum\n\nMerge in SHOP/web from basket to main',
      'Basket with a sum (#7)\n\n* wip',
      'Basket with a sum (pull request #6)',
      'Basket with a sum\n\ngit-svn-id: https://svn.acme.test/repos/shop/trunk@123 4f9c-ab',
      'fixup! Basket with a sum',
    ].map((m) => of(m).title)
    expect(new Set(titles)).toEqual(new Set(['Basket with a sum']))
  })

  test('from the commits or the branch when the merge says nothing itself', () => {
    expect(of("Merge branch 'feature/SHOP-12-basket-sum' into 'main'").title).toBe('basket sum')
    expect(of("Merge branch 'patch-1'", ['wip', 'Sum in the basket', 'fix']).title).toBe('Sum in the basket')
    expect(of('Merge pull request #3 from acme/dev', ['wip', 'fix']).title).toBe('wip')
    expect(of('fix (#9)', [], { title: 'fix', body: 'The sum was wrong with two vouchers.' })).toMatchObject({ title: 'fix', note: 'The sum was wrong with two vouchers.' })
    expect(of('Merge pull request #3 from acme/dev', [], { title: 'Ship abroad', body: '' }).title).toBe('Ship abroad')
    expect(of('')).toEqual({ title: '', note: '', tickets: [] })
  })

  test('words that say that something was done, and not what', () => {
    for (const title of ['fix', 'Fix.', 'wip', 'WIP!!', 'asdf', 'aaaa', '.', '', '...', 'fixes and improvements', 'some more changes', 'chore: updates', 'Address review comments', 'fix bug', 'SHOP-12', 'SHOP-12: fix', 'test', 'Kleine Korrekturen', '修正', '修正しました', 'バグ修正', '更新', '测试', '123', 'final final 2', 'fix '.repeat(50)]) expect([title, saysNothing(title)]).toEqual([title, true])
    for (const title of ['Fix basket', 'fix: sum of the basket', 'Update prices', 'Login', 'feat: PayPal', 'Test accounts for shops', '決済を追加', '配送料の修正', '修复登录', 'Ads', 'Salad bar', 'Add 3D view', 'Ébauche du panier', 'Rückgaben']) expect([title, saysNothing(title)]).toEqual([title, false])
  })

  test('small steps on the way are not told beside it', () => {
    expect(of('Merge pull request #4 from harbor/menu\n\nPrint the menu of the week', ['The menu of the week', 'wip', 'typo', 'fix typos', 'fix lint', 'prettier'])).toMatchObject({ title: 'Print the menu of the week', note: 'The menu of the week' })
    expect(of('Fix a typo in the menu').title).toBe('Fix a typo in the menu')
    expect(of('Menu\n\nFormat the prices as euros').note).toBe('Format the prices as euros')
  })

  test('a very long title is cut and no text takes long', () => {
    expect(of(`Basket ${'with everything '.repeat(400)}`).title.length).toBeWithin(190, 201)
    const began = performance.now()
    for (const line of ['='.repeat(2_000), 'fix'.repeat(600), "Merge branch '".repeat(140), '('.repeat(2_000), ' '.repeat(1_999), 'a-'.repeat(1_000), '\u3000'.repeat(1_000)]) of(line, Array(12).fill(line.slice(0, 200)), { title: line.slice(0, 200), body: line })
    expect(performance.now() - began).toBeLessThan(500)
  })
})

describe('the tickets', () => {
  test('of the title and the branch first, else of the text, and issues only where it closes them', () => {
    expect(of('SHOP-12 Basket\n\nas in SHOP-99').tickets).toEqual(['SHOP-12'])
    expect(of("Merge branch 'feature/SHOP-12-basket' into main\n\nBasket").tickets).toEqual(['SHOP-12'])
    expect(of('Basket\n\nSHOP-1, SHOP-2 and SHOP-3').tickets).toEqual(['SHOP-1', 'SHOP-2'])
    expect(of('Basket (#7)\n\nSee #4. Fixes #5, #6. Closes !8').tickets).toEqual(['#5', '#6', '!8'])
    expect(of('カート SHOP-12 を追加').tickets).toEqual(['SHOP-12'])
    expect(of('Read UTF-8 and SHA-256').tickets).toEqual([])
  })
})

describe('what is never kept', () => {
  test('the name of a customer whose address stands beside it', () => {
    const { title, note } = of('Fix the bill of Rosalind Quist, rosalind.quist@guest-mail.test (#16)\n\nQuist, Rosalind paid twice. Rosalind called again.')
    expect(`${title} ${note}`).not.toMatch(/rosalind|quist/i)
    expect(title).toStartWith('Fix the bill of ')
    expect(note).toContain('paid twice')
    // an address that names no person takes nothing away
    expect(of('Fix the order service, order.desk@shop.test').title).toStartWith('Fix the order service, ')
  })

  test('names, addresses, telephone numbers and keys', () => {
    const key = ['AKIA', 'IOSFODNN7', 'EXAMPLQ'].join('')
    const { title, note } = of(
      `Refund for Erika Musterfrau, erika@example.test\n\nShe lives in Hauptstraße 12 and called from +49 30 1234567.\nAsked by @kim-lee and Kim Lee.\npassword=hunter2-${key}\nCo-authored-by: Bo Berg <bo@acme.test>\nSigned-off-by: Kim Lee <kim@acme.test>`,
      [], null, ['Kim Lee', 'kim@acme.test', 'Erika Musterfrau'],
    )
    const all = `${title} ${note}`
    for (const secret of ['Erika', 'Musterfrau', 'erika@', 'Hauptstraße 12', '1234567', 'kim-lee', 'Kim', 'Bo Berg', 'bo@', key]) expect(all).not.toContain(secret)
    expect(title).toStartWith('Refund for')
  })
})

describe('the day', () => {
  const now = Date.UTC(2026, 11, 30)
  const day = (iso: string) => `${iso}T12:00:00Z`
  const days = (...given: Array<[written: string, at?: string]>) => daysOf(given.map(([written, at = written]) => ({ writtenAt: day(written), at: day(at) })), now).map((d) => d.toISOString().slice(0, 10))

  test('when it was written, also when the whole history came in during one night', () => {
    expect(days(['2021-05-03', '2024-01-01'], ['2020-02-01', '2024-01-01'], ['2019-08-01', '2024-01-01'])).toEqual(['2021-05-03', '2020-02-01', '2019-08-01'])
  })

  test('a day in the future or years before the others gives way to the day it came in, or to the one next to it', () => {
    expect(days(['2024-03-03'], ['2038-01-19', '2024-03-02'], ['2024-03-01'])).toEqual(['2024-03-03', '2024-03-02', '2024-03-01'])
    expect(days(['2024-03-03'], ['1970-01-01'], ['2024-03-01'])[1]).toMatch(/^2024-03-0[13]$/)
    expect(days(['2024-03-03'], ['2001-01-01', '2024-03-02'], ['2024-03-01'])[1]).toBe('2024-03-02')
    expect(days(['2038-01-19'])).toEqual(['2026-12-30'])
  })

  test('a project that slept for years, and one single commit', () => {
    expect(days(['2024-03-03'], ['2015-01-02'], ['2015-01-01'])).toEqual(['2024-03-03', '2015-01-02', '2015-01-01'])
    expect(days(['2012-06-01'])).toEqual(['2012-06-01'])
    expect(days()).toEqual([])
  })
})

describe('what is not told without asking an agent', () => {
  const work = (title: string, over: Partial<Parameters<typeof leftOutWithoutReading>[0]> = {}) => leftOutWithoutReading({ title, message: title, files: ['src/a.ts'], fileCount: 1, joins: 0, commits: 1, isMerge: false, isHidden: false, ...over })

  test('versions that a robot raised, and releases', () => {
    for (const title of ['Bump lodash from 4.17.20 to 4.17.21', 'build(deps): bump the npm group across 1 directory with 4 updates', 'chore(deps): update dependency vite to v6', 'Update actions/checkout digest to 1af3b93', 'Update node Docker tag to v22', 'chore(deps): lock file maintenance', '[maven-release-plugin] prepare release shop-1.4', 'chore(release): 2.3.0', 'Release 1.2.3', 'v2.0.1', 'Bump version to 3.1.0-SNAPSHOT', 'prepare for next version 1.5.0-rc1']) expect([title, work(title)]).toEqual([title, 'versions'])
    expect(work('Upgrade everything', { files: ['package.json', 'web/yarn.lock'], fileCount: 2 })).toBe('versions')
    for (const title of ['Release notes in the app', 'Update prices from 5 to 10 percent', 'Upgrade to the premium plan', 'Bump into the wall sound', 'Update dependency graph of orders on the page', 'Version history of a document']) expect([title, work(title)]).toEqual([title, null])
    expect(work('Upgrade everything', { files: ['package.json', 'src/a.ts'], fileCount: 2 })).toBeNull()
  })

  test('formatting and typing mistakes', () => {
    for (const title of ['Run prettier', 'style: format code', 'Reformat', 'fix lint errors', 'Fix whitespace', 'chore: apply eslint fixes', 'Remove trailing whitespace', 'Sort imports', 'formatting']) expect([title, work(title)]).toEqual([title, 'formatting'])
    for (const title of ['Fix typo', 'fix: typos in the readme', 'Tippfehler korrigiert', 'Correct spelling mistakes', 'docs: fix a small typo']) expect([title, work(title)]).toEqual([title, 'typo'])
    for (const title of ['Format of dates in the invoice', 'Fix format of prices', 'Search finds words with a typo', 'Sort orders by day', 'Lint for recipes']) expect([title, work(title)]).toEqual([title, null])
  })

  test('merges that only join, commits without a change, and hidden files', () => {
    expect(work("Merge branch 'develop'", { joins: 7, isMerge: true })).toBe('joins')
    expect(work("Merge branch 'main' of github.com:acme/shop", { fileCount: 0, files: [], isMerge: true })).toBe('joins')
    expect(work('Trigger the build', { fileCount: 0, files: [] })).toBe('empty')
    expect(work('', { isHidden: true })).toBe('hidden')
    // more files than could be counted
    expect(work('The whole shop', { fileCount: null, files: [] })).toBeNull()
  })
})

test('many names cost no more than few, and take the same words out', () => {
  const names = ['Ada Lovelace', 'j.doe-x', 'Jean-Luc Picard', 'kim@example.test', '123+octo@users.example.test', 'Müller, Eva', 'O’Brien Sean', 'ghost']
  const many = new People([...names, ...Array.from({ length: 5_000 }, (_, i) => `Person${i} Surname${i}`)])
  const texts = ['Thanks Ada for the basket', 'As J.Doe-x said', 'Jean-Luc wants a list, and Picard too', 'ask kim or octo', 'Eva Müller, Eva', 'lovelace in lower case', 'by Surname42', 'O’Brien', 'a ghost in the shell', 'nobody here']
  for (const text of texts) expect(kept(text, many)).toBe(kept(text, many.names))
  expect(kept(texts[0]!, many)).toBe('Thanks [name] for the basket')
  const from = performance.now()
  for (let i = 0; i < 20_000; i++) kept(`Change number ${i} of the basket and its sum for the shop`, many)
  expect(performance.now() - from).toBeLessThan(4_000)
})
