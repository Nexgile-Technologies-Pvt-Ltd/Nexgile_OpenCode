/** KNW-2 (#1941): where pages and files stand in an export, without a database. */
import { describe, expect, test } from 'bun:test'
import { byEitherId, exportPaths, linksInExport, relativeAddress, type ExportedFile, type ExportedFolder } from '../export-paths.ts'

/** Ids that sort in the order they were made. */
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`
const folder = (n: number, title: string, parent: number | null = null, page: number | null = null): ExportedFolder => ({ id: id(n), title, parentId: parent === null ? null : id(parent), pageId: page === null ? null : id(page) })
const page = (n: number, name: string, at: number | null = null): ExportedFile => ({ id: id(n), name, folderId: at === null ? null : id(at), isPage: true })
const file = (n: number, name: string, at: number | null = null): ExportedFile => ({ ...page(n, name, at), isPage: false })
/** The paths in the order of the files. */
const paths = (folders: ExportedFolder[], files: ExportedFile[], write?: (name: string) => string) => {
  const of = exportPaths(folders, files, write)
  expect(of.size).toBe(files.length)
  return files.map((f) => of.get(f.id)!)
}
const one = (name: string, isPage = true) => paths([], [{ ...page(1, name), isPage }])[0]!

describe('where a page stands', () => {
  test('a page with others below it is the index of its folder, in a folder as deep as it is; a file keeps its name', () => {
    const folders = [folder(1, 'Research', null, 10), folder(2, 'Interviews', 1), folder(3, 'Interview 7', 2, 11)]
    expect(paths(folders, [page(10, 'Research', 1), page(11, 'Interview 7', 3), page(12, 'Answers', 3), file(13, 'plan.v2.xlsx', 2), page(14, 'Prices')])).toEqual([
      'Research/index.md',
      'Research/Interviews/Interview 7/index.md',
      'Research/Interviews/Interview 7/Answers.md',
      'Research/Interviews/plan.v2.xlsx',
      'Prices.md',
    ])
  })

  test('the ending of a page is written once', () => {
    expect([one('Prices.md'), one('Prices.MD'), one('Prices.md.md'), one('v1.2'), one('.md')]).toEqual(['Prices.md', 'Prices.md', 'Prices.md.md', 'v1.2.md', 'md'])
  })

  test('what is asked for without the folder above it stands at the top', () => {
    expect(paths([folder(2, 'Interviews', 1)], [page(11, 'Ann', 2), page(12, 'Bo', 1)])).toEqual(['Interviews/Ann.md', 'Bo.md'])
  })
})

describe('two of the same name', () => {
  test('the older one keeps it, also when only capitals differ, a folder before a file', () => {
    expect(paths([folder(5, 'plan'), folder(4, 'Plan')], [page(1, 'Plan'), file(2, 'PLAN.md'), file(3, 'plan'), page(6, 'x', 5)])).toEqual(['Plan.md', 'PLAN-2.md', 'plan-3', 'plan-2/x.md'])
    // the same number is not given twice
    expect(paths([], [page(1, 'a-2'), page(2, 'a'), page(3, 'A'), page(4, 'a')])).toEqual(['a-2.md', 'a.md', 'A-3.md', 'a-4.md'])
  })

  test('nothing takes the place of the page of a folder, or of the pictures', () => {
    const folders = [folder(1, 'Research', null, 10), folder(2, 'assets', 1), folder(3, 'index.md', 1)]
    expect(paths(folders, [page(9, 'Index', 1), page(10, 'Research', 1), file(11, 'Assets', 1), page(12, 'a', 2), page(13, 'b', 3)])).toEqual([
      'Research/Index-3.md',
      'Research/index.md',
      'Research/Assets-3',
      'Research/assets-2/a.md',
      'Research/index-2.md/b.md',
    ])
    expect(one('index')).toBe('index-2.md')
  })

  test('in another order it is the same', () => {
    const folders = [folder(1, 'A'), folder(2, 'a'), folder(3, 'B', 2)]
    const files = [page(4, 'x', 1), page(5, 'X', 1), page(6, 'x', 3)]
    expect(exportPaths(folders.toReversed(), files.toReversed())).toEqual(exportPaths(folders, files))
  })
})

describe('a name', () => {
  test('cannot leave its folder, and holds nothing that a computer refuses', () => {
    expect([one('../../.github/workflows/x.yml', false), one('a/b\\c:d*e?f"g<h>i|j', false), one('tab\tand\nline', false)]).toEqual(['-..-.github-workflows-x.yml', 'a-b-c-d-e-f-g-h-i-j', 'tab-and-line'])
    expect([one('..', false), one('   ', false), one('. hidden .', false), one('.git', false)]).toEqual(['_', '_', 'hidden', 'git'])
    // what turns the direction of writing would show another ending than the file has
    expect(one('bill\u202egnp.exe', false)).toBe('billgnp.exe')
    expect([one('con'), one('CON.txt', false), one('lpt1', false), one('console', false)]).toEqual(['_con.md', '_CON.txt', '_lpt1', 'console'])
  })

  test('keeps the letters of every language', () => {
    expect([one('Größe & Maße'), one('価格表'), one('Prix (été)')]).toEqual(['Größe & Maße.md', '価格表.md', 'Prix (été).md'])
    // the same letter in two spellings is the same name
    expect(paths([], [page(1, 'e\u0301te\u0301'), page(2, '\u00e9t\u00e9')])).toEqual(['été.md', 'été-2.md'])
  })

  test('that is long is cut before its ending, never inside a letter, and five levels stay a path that Git and the export take', () => {
    expect(one(`${'a'.repeat(300)}.pdf`, false)).toBe(`${'a'.repeat(96)}.pdf`)
    expect(one('b'.repeat(200))).toBe(`${'b'.repeat(97)}.md`)
    const flags = one('🇩🇪'.repeat(80))
    expect(Buffer.byteLength(flags)).toBeLessThanOrEqual(240)
    expect(flags).toMatch(/^(?:🇩|🇪)+\.md$/u)
    expect(Buffer.byteLength(one('格'.repeat(200)))).toBeLessThanOrEqual(240)
    const long = 'c'.repeat(200)
    const folders = [1, 2, 3, 4, 5].map((n) => folder(n, long, n === 1 ? null : n - 1))
    const [deepest] = paths(folders, [page(10, long, 5)])
    expect(deepest!.split('/').map((s) => s.length)).toEqual([50, 50, 50, 50, 50, 100])
    expect(`.nexgile/knowledge/${deepest}`.length).toBeLessThan(400)
  })

  test('is written as the archive wants it, and two that are the same there are told apart', () => {
    const ascii = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '_')
    expect(paths([folder(1, '価格'), folder(2, '計画')], [page(3, 'a', 1), page(4, 'a', 2), page(5, 'Größe', 2)], ascii)).toEqual(['_/a.md', '_-2/a.md', '_-2/Gr_e.md'])
  })
})

describe('links between pages', () => {
  const folders = [folder(1, 'Research', null, 10), folder(2, 'Interviews (2027)', 1)]
  const files = [page(10, 'Research', 1), page(11, 'Ann', 2), page(12, 'Prices'), file(13, 'plan 1.xlsx', 1)]
  const at = exportPaths(folders, files)
  const pathOf = byEitherId(files.map((f) => ({ id: f.id, documentId: f.isPage ? f.id.replace('7000', '7001') : null })), at)
  const from = (n: number, text: string) => linksInExport(text, at.get(id(n))!, pathOf)
  const app = (n: number, more = '') => `/o/acme/specs/SHOP/knowledge/${id(n)}${more}`

  test('lead to the other page as it stands in the export', () => {
    expect(from(10, `See [Ann](${app(11)}) and [prices](${app(12)}).`)).toBe('See [Ann](Interviews%20%282027%29/Ann.md) and [prices](../Prices.md).')
    expect(from(11, `[up](${app(10)}) [table](${app(13)}) [me](${app(11)})`)).toBe('[up](../index.md) [table](../plan%201.xlsx) [me](Ann.md)')
    expect(from(12, `[in](${app(11)})`)).toBe('[in](Research/Interviews%20%282027%29/Ann.md)')
  })

  test('whatever form the address has', () => {
    const forms = [app(12), app(12, '?version=2&passage=14'), app(12, '#prices'), `https://app.example.test${app(12)}`, `/o/acme/specs/knowledge/file/${id(12)}`, `/o/acme/specs/SHOP/knowledge?file=${id(12)}`, `/o/acme/specs/SHOP/knowledge?q=x&file=${id(12)}&tab=1`, `/o/acme/specs/knowledge/${id(12).replace('7000', '7001')}`, app(12).toUpperCase().replace('/O/ACME/SPECS/SHOP/KNOWLEDGE/', '/o/acme/specs/SHOP/knowledge/')]
    for (const address of forms) expect(from(12, `[x](${address})`)).toBe('[x](Prices.md)')
    expect(from(12, `[x](${app(12)} "Our prices")`)).toBe('[x](Prices.md "Our prices")')
  })

  test('stay as they are when they lead to something else', () => {
    for (const text of [`[x](${app(99)})`, `[x](/o/acme/specs/SHOP/design/${id(12)})`, `the page ${app(12)}`, `[x](https://example.test/?next=${app(12)})`, `[x](${app(12)}`]) expect(from(12, text)).toBe(text)
  })

  test('a way through folders', () => {
    expect(relativeAddress('a/b/c.md', 'a/b/d.md')).toBe('d.md')
    expect(relativeAddress('a/b/c.md', 'x.md')).toBe('../../x.md')
    expect(relativeAddress('c.md', 'a/a.md')).toBe('a/a.md')
    // a folder and a file of one name are not the same step
    expect(relativeAddress('a/b.md', 'a')).toBe('../a')
  })
})
