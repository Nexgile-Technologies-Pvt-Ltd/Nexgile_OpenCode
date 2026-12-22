/**
 * CIX-2: an older .NET system in the index, on the made-up shop (`infra/dev/fixtures/dotnet-demo`): one question finds
 * the rule in the page, in its code file and in the settings; the designer's file is counted as generated; a page and
 * its code file name each other; no password is in a hit, in the words the index keeps or in its file on disk.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, type CodebaseSearchHit } from '../codebase-index.ts'

const SHOP = join(import.meta.dir, '../../../../../infra/dev/fixtures/dotnet-demo')
const SECRET = /example-only/

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

function write(rel: string, content: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}
function open(options: ConstructorParameters<typeof CodebaseIndex>[1] = {}) {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, ...options })
  indexes.push(index)
  return index
}
const at = (hits: readonly CodebaseSearchHit[], path: string) => hits.filter(h => h.path === path)
const textAt = (hits: readonly CodebaseSearchHit[], path: string) => at(hits, path).map(h => h.text).join('\n')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dotnet-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'dotnet-cache-'))
  cpSync(SHOP, root, { recursive: true })
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('an older .NET shop', () => {
  it('finds the discount rule in the page, in its code and the limit in Web.config', async () => {
    const { hits } = await open().search('discount')
    expect(textAt(hits, 'Shop.Web/Orders/Order.aspx')).toContain('A discount of more than 25 percent')
    expect(textAt(hits, 'Shop.Web/Orders/Order.aspx.vb')).toContain('If discount > MaxDiscount()')
    expect(textAt(hits, 'Shop.Web/Web.config')).toContain('<add key="MaxDiscountPercent" value="15" />')
  })

  it('counts every file but the one the designer wrote', async () => {
    const index = open({ tracked: true })
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).map(f => f.replaceAll('\\', '/')).filter(f => statSync(join(root, f)).isFile())
    await index.ensureReady()
    expect(index.status().fileCount).toBe(files.length - 1)
    expect(await index.leftOut(files.map(path => ({ path, size: statSync(join(root, path)).size })))).toEqual({ files: 1, groups: [{ reason: 'generated', label: null, files: 1 }] })
    expect((await index.search('txtDiscount WithEvents')).hits.map(h => h.path)).not.toContain('Shop.Web/Orders/Order.aspx.designer.vb')
  })

  it('finds a Visual Basic name in any case', async () => {
    const index = open()
    for (const query of ['MaxDiscount', 'maxdiscount', 'MAXDISCOUNT']) {
      const [first] = await index.searchSymbols(query)
      expect(first).toMatchObject({ name: 'MaxDiscount', kind: 'method', path: 'Shop.Web/Orders/Order.aspx.vb', line: 30 })
      const best = (await index.search(query)).hits.reduce((a, b) => (b.score > a.score ? b : a))
      expect(best).toMatchObject({ path: 'Shop.Web/Orders/Order.aspx.vb' })
      expect(best.symbols).toContain('MaxDiscount')
    }
  })

  it('never shows, keeps or stores a password', async () => {
    const index = open({ cacheDir })
    const { hits } = await index.search('connection string password smtp carrier api key discount data source shop', { maxHits: 100, maxHitsPerFile: 100, maxChars: 1_000_000 })
    const text = hits.map(h => h.text).join('\n')
    expect(text).toContain('Password=[REDACTED];MultipleActiveResultSets=True')
    // its name is on the line above
    expect(text).toContain('value="[REDACTED]" />')
    expect(text).toContain('User ID=shop_web;Password=[REDACTED]"')
    expect(text).toContain('<Value Profile="(Default)">[REDACTED]</Value>')
    expect(text).toContain('Data Source=sql.shop.test')
    expect(text).not.toMatch(SECRET)
    await index.save()
    const stored = readdirSync(cacheDir).map(f => readFileSync(join(cacheDir, f), 'utf8')).join('')
    expect(stored).toContain('MaxDiscountPercent')
    expect(stored).not.toMatch(SECRET)
  })

  it('masks a value whose name is in the passage above', async () => {
    const entries = Array.from({ length: 60 }, (_, i) => `    <add key="Setting${i}Password"\n         value="example-only-${i}" />`)
    write('Big.config', `<configuration>\n  <appSettings>\n${entries.join('\n')}\n  </appSettings>\n</configuration>\n`)
    // no name of a setting at the cut: a passage can begin with the value alone
    write('Long.config', `<configuration>\n  <appSettings>\n${'    <!-- line -->\n'.repeat(57)}    <add key="FtpPassword"\n         value="example-only-9" />\n${'    <!-- line -->\n'.repeat(60)}  </appSettings>\n</configuration>\n`)
    const index = open()
    const { hits } = await index.search('setting password ftp line configuration', { maxHits: 100, maxHitsPerFile: 100, maxChars: 1_000_000 })
    expect(at(hits, 'Big.config').length).toBeGreaterThan(1)
    expect(at(hits, 'Long.config').length).toBeGreaterThan(1)
    expect(hits.map(h => h.text).join('\n')).not.toMatch(SECRET)
  })

  it('masks a connection string in a file of another language too', async () => {
    write('Shop.Data/Db.cs', 'public class Db\n{\n    private const string Shop = "Server=sql.shop.test;Uid=sa;Pwd=example-only-7;";\n}\n')
    const { hits } = await open().search('Db Server Uid')
    expect(at(hits, 'Shop.Data/Db.cs')).toHaveLength(1)
    expect(hits.map(h => h.text).join('\n')).toContain('Server=sql.shop.test;Uid=sa;Pwd=[REDACTED];')
  })
})

describe('a page and its code file', () => {
  it('name each other, at the routine that both have', async () => {
    const { hits } = await open().search('btnSave_Click')
    expect(at(hits, 'Shop.Web/Orders/Order.aspx').at(-1)!.related).toEqual([{ name: 'Order.aspx', half: 'code', path: 'Shop.Web/Orders/Order.aspx.vb', line: 16 }])
    expect(at(hits, 'Shop.Web/Orders/Order.aspx.vb')[0]!.related).toEqual([{ name: 'Order.aspx.vb', half: 'page', path: 'Shop.Web/Orders/Order.aspx', line: 39 }])
  })

  it('also a window, a component, and a service whose code is in App_Code', async () => {
    const index = open()
    const related = async (query: string, path: string) => at((await index.search(query)).hits, path)[0]?.related
    expect(await related('btnPack_Click', 'Shop.Desktop/PackingWindow.xaml')).toEqual([{ name: 'PackingWindow.xaml', half: 'code', path: 'Shop.Desktop/PackingWindow.xaml.cs', line: 9 }])
    expect(await related('DaysToReturn', 'Shop.Portal/Components/Returns.razor.cs')).toEqual([{ name: 'Returns.razor.cs', half: 'page', path: 'Shop.Portal/Components/Returns.razor', line: 1 }])
    expect(await related('PriceService', 'Shop.Web/Services/Prices.asmx')).toEqual([{ name: 'Prices.asmx', half: 'code', path: 'Shop.Web/App_Code/PriceService.vb', line: 4 }])
    expect(await related('PriceOf', 'Shop.Web/App_Code/PriceService.vb')).toEqual([{ name: 'PriceService.vb', half: 'page', path: 'Shop.Web/Services/Prices.asmx', line: 1 }])
    // a page with its code in it has none
    expect(await related('InvoiceHandler', 'Shop.Web/Handlers/Invoice.ashx')).toBeUndefined()
  })

  it('whatever the case of the names, and only while both files are there; after a restart too', async () => {
    write('old/BASKET.ASPX', '<%@ Page Inherits="Basket" %>\n<asp:Button ID="btnClear" runat="server" OnClick="btnClear_Click" />\n')
    write('old/Basket.aspx.vb', 'Partial Class Basket\n  Sub btnClear_Click(s As Object, e As EventArgs)\n  End Sub\nEnd Class\n')
    const first = open({ cacheDir })
    const related = async (index: CodebaseIndex) => at((await index.search('btnClear_Click')).hits, 'old/BASKET.ASPX')[0]?.related
    const both = [{ name: 'BASKET.ASPX', half: 'code' as const, path: 'old/Basket.aspx.vb', line: 2 }]
    expect(await related(first)).toEqual(both)
    await first.save()
    const second = open({ cacheDir })
    expect(await related(second)).toEqual(both)
    expect(second.filesRead).toBe(0)
    rmSync(join(root, 'old/Basket.aspx.vb'))
    await second.refresh()
    expect(await related(second)).toBeUndefined()
    write('old/Basket.aspx.vb', 'Partial Class Basket\n\n  Sub btnClear_Click(s As Object, e As EventArgs)\n  End Sub\nEnd Class\n')
    await second.refresh()
    expect(await related(second)).toEqual([{ ...both[0]!, line: 3 }])
  })

  it('names at most three pages of one code file', async () => {
    for (const n of [1, 2, 3, 4, 5]) write(`site/p${n}.aspx`, '<%@ Page CodeFile="Shared.vb" Inherits="SharedPage" %>\n')
    write('site/Shared.vb', 'Partial Class SharedPage\n  Sub OnlyHere()\n  End Sub\nEnd Class\n')
    const [hit] = at((await open().search('OnlyHere')).hits, 'site/Shared.vb')
    expect(hit!.related).toEqual([1, 2, 3].map(n => ({ name: 'Shared.vb', half: 'page' as const, path: `site/p${n}.aspx`, line: 1 })))
  })
})
