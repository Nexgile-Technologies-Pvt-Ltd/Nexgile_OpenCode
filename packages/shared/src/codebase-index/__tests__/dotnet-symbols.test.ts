/**
 * CIX-2: what the index finds in the files of an older .NET system: Visual Basic in any case, the class, controls and
 * handlers of a page, XAML, settings, projects, models and resource files; the files of the made-up shop
 * (`infra/dev/fixtures/dotnet-demo`), then the cases that such code brings.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { codeFilesOf, isDotnetPage, readableResources } from '../dotnet-symbols.ts'
import { isIndexedPath } from '../file-rules.ts'
import { extractSymbols, hasSymbolRules } from '../symbols.ts'

const SHOP = join(import.meta.dir, '../../../../../infra/dev/fixtures/dotnet-demo')
/** `kind name@line`, with what it belongs to. */
const found = (path: string, text: string): string[] => extractSymbols(path, text.split(/\r?\n/)).map(s => `${s.kind} ${s.name}@${s.line}${s.of ? ` of ${s.of}` : ''}`)
const inShop = (path: string): string[] => found(path, readFileSync(join(SHOP, path), 'utf8'))

describe('the made-up shop', () => {
  test.each<[string, string[]]>([
    ['Shop.Web/Orders/Order.aspx', [
      'class OrderPage@1', 'control litNumber@7', 'control lines@9', 'handler lines_LineAdded@9 of lines', 'control txtDiscount@12', 'control valDiscount@13',
      'control chkApprove@18', 'control grdHistory@21', 'control dsHistory@31', 'control btnSave@35', 'handler btnSave_Click@39 of btnSave',
    ]],
    ['Shop.Web/Orders/Order.aspx.vb', [
      'class OrderPage@5', 'method Date@10', 'method Page_Load@12', 'method btnSave_Click@16', 'method lines_LineAdded@25', 'method MaxDiscount@30', 'method SaveOrder@36', 'method ShowOrder@43',
    ]],
    ['Shop.Web/App_Code/PriceService.vb', [
      'class PriceService@4', 'method PriceOf@7', 'method LoadPriceLists@11', 'module Lists@16', 'method Current@17', 'class PriceList@24', 'interface ISource@25', 'method Read@26', 'enum Kind@29',
    ]],
    ['Shop.Web/Site.Master', ['class SiteMaster@1', 'control form1@6', 'control mnuMain@7', 'handler mnuMain_MenuItemClick@7 of mnuMain', 'control Main@8']],
    ['Shop.Web/Global.asax', ['class Global_asax@1']],
    ['Shop.Web/Controls/OrderLines.ascx', ['class OrderLines@1', 'method btnAdd_Click@5', 'control txtQuantity@12', 'control btnAdd@13', 'handler btnAdd_Click@13 of btnAdd']],
    ['Shop.Web/Services/Prices.asmx', ['class PriceService@1']],
    ['Shop.Web/Handlers/Invoice.ashx', ['class InvoiceHandler@1', 'class InvoiceHandler@5', 'method ProcessRequest@7', 'method WriteInvoice@13']],
    ['Shop.Web/Web.config', ['setting ShopDb@4', 'setting MaxDiscountPercent@11', 'setting FreeShippingFrom@12', 'setting PasswordMinLength@13', 'setting SmtpPassword@14']],
    ['Shop.Web/My Project/Settings.settings', ['setting PriceListFolder@4', 'setting CarrierApiKey@7']],
    ['Shop.Web/App_GlobalResources/Texts.resx', ['text DiscountNeedsManager@10', 'text ForgotPassword@14', 'text Logo@17']],
    ['Shop.Web/Shop.Web.vbproj', ['module Shop.Web@6', 'function CopyPriceLists@15']],
    ['Shop.Data/Shop.Data.csproj', ['module Shop.Data@4']],
    ['Shop.Data/ShopModel.edmx', ['class ShopEntities@7', 'function usp_OrderHistory@9', 'class PurchaseOrder@11', 'type OrderChange@16']],
    ['Shop.sln', ['module Shop.Web@4', 'module Shop.Data@6']],
    ['Shop.Portal/Views/Order/Details.cshtml', ['type OrderDetailsModel@1', 'function Money@5', 'method CanReturn@9']],
    ['Shop.Portal/Components/Returns.razor', ['page /orders/{OrderId:int}/return@1', 'type ReturnsBase@2', 'method SendReturn@10']],
    ['Shop.Desktop/PackingWindow.xaml', ['class PackingWindow@1', 'control txtWeight@7', 'control btnPack@8', 'handler btnPack_Click@8 of btnPack']],
  ])('%s', (path, expected) => {
    expect(inShop(path)).toEqual(expected)
    expect(hasSymbolRules(path)).toBe(true)
  })
})

describe('what builds a .NET system', () => {
  test('the files that projects share are read too, with their targets (#1242)', () => {
    for (const path of ['Directory.Packages.props', 'Directory.Build.props', 'src/Directory.Build.targets', 'Shop.Web.slnf', 'db/Shop.Database.sqlproj', 'Shop.sln', 'src/Shop/Shop.csproj']) {
      expect([path, isIndexedPath(path)]).toEqual([path, true])
    }
    expect(found('Directory.Build.targets', '<Project>\n  <Target Name="CheckLicences" BeforeTargets="Build">\n  </Target>\n</Project>')).toEqual(['function CheckLicences@2'])
  })
})

describe('Visual Basic', () => {
  test('names are found whatever case the words have, with modifiers, attributes and brackets', () => {
    expect(found('a.vb', [
      'NAMESPACE Global.Shop.Orders', 'public notinheritable CLASS Basket', '  friend shared function Total(Of T)(x As T) as Decimal', '  <Obsolete("x"), DebuggerHidden()> Private Async Function LoadAsync() As Task',
      '  Default Public Overridable ReadOnly Property Item(i As Integer) As Line', '  Public [Select] As Integer', '  Public Sub [Stop]()', '  Public Delegate Function Rate(x As Decimal) As Decimal',
      '  Private Declare Auto Function MessageBeep Lib "user32" (x As Integer) As Boolean', '  Protected Structure Größe', '  Public Sub 注文()', 'END CLASS',
    ].join('\n'))).toEqual([
      'module Global.Shop.Orders@1', 'class Basket@2', 'method Total@3', 'method LoadAsync@4', 'method Item@5', 'method Stop@7', 'type Rate@8', 'method MessageBeep@9', 'class Größe@10', 'method 注文@11',
    ])
  })

  test('comments, ends, exits, lambdas, constructors and calls define nothing', () => {
    expect(found('a.vb', [
      "' Public Class Old", 'REM Sub Older()', "  ''' Function in a summary", 'End Sub', '  Exit Function', '  Dim f = Function(x) x + 1', '  Public Sub New(x As Integer)', '  Call Save()', '  Class', '', 'Imports Sub1', '  subtotal = 3', '  Functions.Run()',
    ].join('\n'))).toEqual([])
  })
})

describe('pages', () => {
  test('a tag is read whole: lines, quotes of either kind, `>` and code inside them', () => {
    expect(found('a.aspx', [
      '<asp:Button', "   Text='a > b'", '   ID = "btnA"', '   OnClick', '     = "go"', '   runat=\'server\' />',
      '<asp:Label Text=\'<%# "x" + Eval("Name") %>\' ID="lbl" runat="server"/><asp:Label ID="same" runat="server" />',
    ].join('\n'))).toEqual(['control btnA@3', 'handler go@4 of btnA', 'control lbl@7', 'control same@7'])
  })

  test('what is no control or no handler: other elements, JavaScript, expressions, comments', () => {
    expect(found('a.ascx', [
      '<div id="plain" onclick="save()">', '<input id="html" runat="server" onclick="save()" onserverclick="Save" />', '<asp:Button ID="b" runat="server" OnClientClick="check" />',
      '<asp:Label ID="<%# Container.ID %>" runat="server" />', '<%-- <asp:Button ID="old" runat="server" OnClick="old_Click" /> --%>', '<!-- <asp:Button ID="older" runat="server" /> -->', '<% if (a <b && c> d) { %>', '<asp:Broken ID="x" runat="server"',
    ].join('\n'))).toEqual(['control html@2', 'handler Save@2 of html', 'control b@3'])
  })

  test('the class of a directive, without its namespace and assembly; code of the page in Visual Basic', () => {
    expect(found('a.svc', '<%@ ServiceHost Service="Shop.Services.Orders, Shop" CodeBehind="Orders.svc.cs" %>')).toEqual(['class Orders@1'])
    expect(found('a.asax', '<%@ Application Language="VB" %>\n<script runat="server">\n  Sub Application_Start(s As Object)\n  End Sub\n</script>\n<script>\n  function Shown() {}\n</script>')).toEqual(['method Application_Start@3'])
    expect(found('a.aspx', 'no tag at all < 3')).toEqual([])
    expect(found('a.aspx', '')).toEqual([])
  })

  test('Razor: code blocks end where their braces do, also in Visual Basic; words that only look like one', () => {
    expect(found('a.razor', '@code\n{\n  private void A(int x)\n  {\n  }\n}\nclass B is a word here\n@code {\n  private void C(int x) {}\n}')).toEqual(['method A@3', 'method C@9'])
    expect(found('a.vbhtml', '@ModelType Shop.Models.Order\n@Functions\n  Public Function Twice(x As Integer) As Integer\n  End Function\nEnd Functions\nSub is a word here')).toEqual(['type Order@1', 'method Twice@3'])
    expect(found('a.cshtml', '@model IEnumerable<Shop.Models.Order>\n@page "{id:int}"\n@codeOwner\n@page\n@Functions.Run()')).toEqual(['type IEnumerable@1', 'page {id:int}@2'])
  })
})

describe('XAML, settings and resources', () => {
  test('a window without a class, attached names, and words with an underscore that are no handler', () => {
    expect(found('a.xaml', '<ResourceDictionary>\n<Style x:Key="Big_Button" TargetType="Button"/>\n<Button Name="ok" Click="ok_Click" Tag="plain"/>\n<Setter Property="_x" />\n</ResourceDictionary>')).toEqual(['control ok@3', 'handler ok_Click@3 of ok'])
  })

  test('settings by key or by name; elements that name nothing', () => {
    expect(found('app.config', '<configuration><appSettings><clear /><remove key="a"/><add value="1" key="Rate"/>\n<add name="Module" type="X"/><add/><add key=""/></appSettings></configuration>')).toEqual(['setting Rate@1', 'setting Module@2'])
  })

  test('a resource file is its names and texts: no schema, no layout, no embedded file', () => {
    const lines = readFileSync(join(SHOP, 'Shop.Web/App_GlobalResources/Texts.resx'), 'utf8').split('\n')
    const readable = readableResources(lines)
    expect(readable).toHaveLength(lines.length)
    expect(readable.map((l, i) => (l === null ? 0 : i + 1)).filter(Boolean)).toEqual([10, 11, 12, 13, 14, 15, 16, 17])
    expect(readable[10]).toContain('A discount of more than {0} percent')
    expect(readable[16]).toBe('  <data name="Logo" type="System.Drawing.Bitmap, System.Drawing" mimetype="application/x-microsoft.net.object.bytearray.base64">')
    // on one line, and a file beside the text that is only named
    expect(readableResources(['<data name="a" mimetype="x"><value>AAAA</value></data>', '<data name="b" type="System.Resources.ResXFileRef, System.Windows.Forms"><value>logo.png;x</value></data>', '<data name="c"><value>open'])).toEqual([
      '<data name="a" mimetype="x">', '<data name="b" type="System.Resources.ResXFileRef, System.Windows.Forms"><value>logo.png;x</value></data>', '<data name="c"><value>open',
    ])
  })
})

describe('a page and its code file', () => {
  test('by the name of the page, by the file its directive names, from the site’s root or the page’s folder', () => {
    expect(codeFilesOf('web/Order.aspx', undefined)).toEqual(['web/Order.aspx.vb', 'web/Order.aspx.cs'])
    expect(codeFilesOf('web/a/Order.aspx', 'Base.vb')[0]).toBe('web/a/Base.vb')
    expect(codeFilesOf('web/a/Order.aspx', '..\\Base.vb')[0]).toBe('web/Base.vb')
    expect(codeFilesOf('web/a/Order.asmx', '~/App_Code/Order.vb').slice(0, 3)).toEqual(['web/a/App_Code/Order.vb', 'web/App_Code/Order.vb', 'App_Code/Order.vb'])
    // never outside the repository
    expect(codeFilesOf('Order.aspx', '../../etc/passwd')).toEqual(['Order.aspx.vb', 'Order.aspx.cs'])
    expect(['a.aspx', 'A.ASPX', 'b.razor', 'w.xaml', 'x.vb', 'aspx', 'a.aspx.vb'].map(isDotnetPage)).toEqual([true, true, true, true, false, false, false])
  })
})

test('reading costs time in proportion to the size, whatever the file holds', () => {
  const units = ['<a ', '<a "', '<a b="', "<a b='\"", '<%@ ', '<%', '<!--', '<asp:x id="a" runat="server" ', '<data name="a">', '<data name="a"', '@code {', '{', '\n@code {\n', '<script runat="server">', '<script runat="server">\n', ' = ', 'a=', '<Setting Name="a" ', '<x>', 'public ', 'Public Function ', '<b>', '[']
  for (const path of ['a.vb', 'a.aspx', 'a.razor', 'a.xaml', 'a.config', 'a.csproj', 'a.edmx', 'a.resx']) {
    for (const unit of units) {
      const lines = unit.repeat(Math.ceil(300_000 / unit.length)).split('\n')
      const started = performance.now()
      extractSymbols(path, lines)
      if (path === 'a.resx') readableResources(lines)
      expect([path, unit, performance.now() - started < 1_500]).toEqual([path, unit, true])
    }
  }
}, 60_000)
