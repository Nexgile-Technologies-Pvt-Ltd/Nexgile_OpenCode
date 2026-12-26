/**
 * `#codebase` resolver (issue #55, KR-51): the local codebase index of the session's project
 * folder, reached through the chat-context switch like `#folder` and `#docs`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureCodebaseIndexes, disposeAllCodebaseIndexes } from '@nexgile/shared/codebase-index'
import { largeSource } from '../../../../shared/src/codebase-index/__tests__/made-up-large-file.ts'
import {
  chatContextStatus,
  codebaseFolder,
  codebaseQueryFromMessage,
  resolveChatContext,
  suggestChatContextArguments,
} from './index'
import { resolveCodebaseContext, suggestCodebaseArguments } from './codebase'
import type { ContextIgnore } from './ignore'

/** The made-up .NET shop (CIX-2). */
const SHOP = join(import.meta.dir, '../../../../../infra/dev/fixtures/dotnet-demo')

let base: string
let project: string

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'codebase-context-'))
  project = join(base, 'shop')
  mkdirSync(join(project, 'src', 'cart'), { recursive: true })
  mkdirSync(join(project, 'dist'), { recursive: true })
  writeFileSync(join(project, '.gitignore'), 'dist/\n')
  writeFileSync(join(project, 'src', 'cart', 'discount.ts'), [
    'export interface Cart { total: number }',
    '',
    '/** Applies a discount code to the cart total. */',
    'export function applyDiscountCode(cart: Cart, code: string): number {',
    "  const rate = code === 'WELCOME10' ? 0.1 : 0",
    '  return cart.total * (1 - rate)',
    '}',
  ].join('\n'))
  writeFileSync(join(project, 'src', 'cart', 'shipping.ts'), [
    'export function computeShippingRate(weightKg: number): number {',
    '  return 4.99 + weightKg * 1.25',
    '}',
  ].join('\n'))
  writeFileSync(join(project, 'dist', 'bundle.js'), 'function applyDiscountCode() { /* IGNORED_BUILD_OUTPUT */ }\n')
  configureCodebaseIndexes({ cacheDir: null, watch: false })
})

afterAll(() => {
  disposeAllCodebaseIndexes()
  rmSync(base, { recursive: true, force: true })
})

describe('#codebase in an Oracle repository (CIX-4)', () => {
  let oracle: string
  beforeAll(() => {
    oracle = join(base, 'ledger')
    mkdirSync(join(oracle, 'hr'), { recursive: true })
    writeFileSync(join(oracle, 'hr', 'pay_api.pks'), 'CREATE OR REPLACE PACKAGE hr.pay_api AS\n  PROCEDURE settle_overtime(p NUMBER);\nEND;\n/\n')
    writeFileSync(join(oracle, 'hr', 'pay_api.pkb'), 'CREATE OR REPLACE PACKAGE BODY hr.pay_api AS\n  PROCEDURE settle_overtime(p NUMBER) IS\n  BEGIN NULL; END;\nEND;\n/\n')
    writeFileSync(join(oracle, 'hr', 'hours_bi.trg'), 'CREATE OR REPLACE TRIGGER hr.hours_bi BEFORE INSERT ON hr.overtime_hours FOR EACH ROW\nBEGIN NULL; END;\n/\n')
  })

  it('shows a specification and its body as related, and a trigger with its table', async () => {
    const { body } = await resolveCodebaseContext('settle_overtime', undefined, oracle)
    expect(body).toContain('### hr/pay_api.pkb:1-5 (line 1: pay_api, line 2: settle_overtime)\nThe specification of pay_api: hr/pay_api.pks:1\n```sql\n1: CREATE OR REPLACE PACKAGE BODY')
    expect(body).toContain('### hr/pay_api.pks:1-4 (line 1: pay_api, line 2: settle_overtime)\nThe body of pay_api: hr/pay_api.pkb:1\n```sql\n')
    expect((await resolveCodebaseContext('overtime_hours', undefined, oracle)).body).toContain('### hr/hours_bi.trg:1-3 (line 1: hours_bi on overtime_hours)\n```sql')
  })

  it('shows a JSP page as HTML with the rule and the form in it, and offers both by name (CIX-3)', async () => {
    const desk = join(import.meta.dir, '../../../../../infra/dev/fixtures/jsp-demo')
    const { body } = await resolveCodebaseContext('approve manager', undefined, desk)
    expect(body).toMatch(/### src\/main\/webapp\/WEB-INF\/views\/orders\/approve\.jsp:\d+-\d+ \(line 18: if hasRole\('MANAGER'\), line 19: form \/orders\/\{order\.id\}\/approve, line 23: if order\.total > 5000, line 30: if !hasRole\('MANAGER'\)\)\n```html\n/)
    expect(body).toContain('Only managers can approve an order.')
    expect((await suggestCodebaseArguments(desk, 'hasRole')).map(s => [s.value, s.detail])).toContainEqual(["hasRole('MANAGER')", 'condition · src/main/webapp/WEB-INF/views/orders/approve.jsp:18'])
    expect((await suggestCodebaseArguments(desk, 'returnForm')).map(s => s.detail)).toEqual(['form · src/main/webapp/returns.xhtml:7'])
  })

  it('shows a rule of Salesforce and a message of SAP in words, and offers both by name (CIX-7)', async () => {
    const desk = join(import.meta.dir, '../../../../../infra/dev/fixtures/platforms-demo')
    const { body } = await resolveCodebaseContext('why does an order need a reason for its rebate?', undefined, desk)
    expect(body).toContain('/Discount_Needs_Reason.validationRule-meta.xml:1-11 (line 2: Discount_Needs_Reason (Order__c): AND( Discount__c > 0.15, ISBLANK(Discount_Reason__c) ) → "Please say why the customer gets a rebate above fifteen per cent.")\n```xml\n')
    expect((await suggestCodebaseArguments(desk, 'Discount_Needs')).map(s => [s.value, s.detail])).toEqual([
      ['Discount_Needs_Reason', 'rule in Order__c · force-app/main/default/objects/Order__c/validationRules/Discount_Needs_Reason.validationRule-meta.xml:2'],
    ])
    expect((await resolveCodebaseContext('release_order', undefined, desk)).body).toContain("AUTHORITY-CHECK OBJECT 'Z_CREDIT'")
    // where the metadata places a box on the screen says nothing to a reader
    expect((await resolveCodebaseContext('amount 10000', undefined, desk)).body).not.toContain('locationX')
  })

  it('shows a process and a decision table in words, says so, and gives the lines of the file (CIX-8)', async () => {
    const shop = join(import.meta.dir, '../../../../../infra/dev/fixtures/rules-demo')
    const { body } = await resolveCodebaseContext('framework contract platinum', undefined, shop)
    expect(body).toMatch(/### decisions\/discount\.dmn:\d+-\d+ \([^\n]*\)\nThis says in words what the file holds \(DMN\); the lines are those of the file\.\n```markdown\n/)
    expect(body).toContain('| 11 | >= 5000 | "platinum" | 17.5 | Framework contract |')
    expect(body).not.toContain('<inputEntry')
    const large = (await resolveCodebaseContext('large order amount 25000', undefined, shop)).body
    expect(large).toContain('(BPMN); the lines are those of the file.')
    expect(large).toContain('If amount > 25000 ("Yes"): go to 4. Ask the manager')
    // a damaged file and one that names other documents are as they were written, and nothing says otherwise
    const old = (await resolveCodebaseContext('old-approval', undefined, shop)).body
    expect(old).toContain('### processes/old-approval.bpmn:')
    expect(old.split('### ').find(part => part.startsWith('processes/old-approval.bpmn'))).not.toContain('in words')
    expect((await suggestCodebaseArguments(shop, 'Discount of an order')).map(s => s.detail)).toContain('decision · decisions/discount.dmn:4')
  })

  it('shows what was set up on a platform in words, whose lines are not those of the file, and names nobody (DBR-9)', async () => {
    const purchasing = join(import.meta.dir, '../../../../../infra/dev/fixtures/exports-demo')
    const { body } = await resolveCodebaseContext('purchase request without a cost center', undefined, purchasing)
    expect(body).toMatch(/### servicenow\/sys_remote_update_set_purchasing\.xml:\d+-\d+ \([^\n]*\)\nThis says in words what the file holds \(ServiceNow\); the lines are those of these words, not of the file\.\n```markdown\n/)
    expect(body).toContain('Amount (u_amount) > 10000 and Cost center (u_cost_center) is empty')
    expect(body).not.toMatch(/<unload|<payload|sys_created_by/)
    const flow = (await resolveCodebaseContext('Approve large purchase requests', undefined, purchasing)).body
    expect(flow).toMatch(/### power-platform\/Purchasing_1_2_0_5\.zip:\d+-\d+ [^\n]*\nThis says in words what the file holds \(Power Platform\); the lines are those of these words, not of the file\./)
    expect(flow).toContain('If Amount (nwm_amount) > 10000')
    expect((await suggestCodebaseArguments(purchasing, 'Stop large requests')).map(s => s.detail)).toEqual([expect.stringContaining('servicenow/sys_remote_update_set_purchasing.xml:')])
    // who made and changed it, and whom a flow asks
    for (const text of [body, flow]) expect(text).not.toMatch(/lindqvist|okafor|northwind\b/i)
  })

  it('shows a page of .NET with its code file, in the language of each, without the password of a connection string (CIX-2)', async () => {
    const { body } = await resolveCodebaseContext('btnSave_Click', undefined, SHOP)
    expect(body).toContain('The code file of Order.aspx: Shop.Web/Orders/Order.aspx.vb:16\n```html\n')
    expect(body).toContain('The page of Order.aspx.vb: Shop.Web/Orders/Order.aspx:39\n```vb\n')
    const settings = (await resolveCodebaseContext('ShopDb', undefined, SHOP)).body
    expect(settings).toMatch(/### Shop\.Web\/Web\.config:1-\d+ \(line 4: ShopDb, [^\n]*\n```xml\n/)
    expect(settings).toContain('Password=[REDACTED];MultipleActiveResultSets=True')
    expect(settings).not.toContain('example-only')
    expect((await suggestCodebaseArguments(SHOP, 'btnSave_Click')).map(s => s.detail).sort()).toEqual([
      'handler of btnSave · Shop.Web/Orders/Order.aspx:39', 'method · Shop.Web/Orders/Order.aspx.vb:16',
    ])
  })

  it('says that a file is not in UTF-8, and finds what lies deep in a large one (CIX-9)', async () => {
    const old = join(base, 'old-forms')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'Maße.vb'), Buffer.from('Public Class Maße\r\n  Public Function Größe() As Integer\r\n    Return 1\r\n  End Function\r\nEnd Class\r\n', 'latin1'))
    writeFileSync(join(old, 'Plain.vb'), 'Public Class Plain\n  Public Function Weight() As Integer\n    Return 1\n  End Function\nEnd Class\n')
    const large = largeSource('java', 900_000, 300)
    writeFileSync(join(old, 'Large.java'), large)
    const { body } = await resolveCodebaseContext('Größe', undefined, old)
    expect(body).toContain('### Maße.vb:1-5 (line 1: Maße, line 2: Größe)\nThe file is in Windows-1252, not in UTF-8. Keep that when you change it.\n```vb\n1: Public Class Maße\n2:   Public Function Größe() As Integer')
    expect((await resolveCodebaseContext('Weight', undefined, old)).body).not.toContain('UTF-8')
    const line = large.split('\n').findIndex(l => l.includes('premiumOfTariff291x(')) + 1
    expect(line).toBeGreaterThan(5_000)
    const found = (await resolveCodebaseContext('premiumOfTariff291x', undefined, old)).body
    expect(found).toMatch(new RegExp(`### Large\\.java:${line}-\\d+ \\(line ${line}: premiumOfTariff291x\\)\\n`))
  })

  it('gives each line its number in the file, also where lines are left out, and none to words', async () => {
    const folder = join(base, 'pictures')
    mkdirSync(folder, { recursive: true })
    const picture = '<data name="Logo" type="System.Drawing.Bitmap, System.Drawing" mimetype="application/x-microsoft.net.object.bytearray.base64">'
    const file = ['<root>', picture, '<value>', 'iVBORw0KGgoAAAANSUhEUgAA', 'AABJRU5ErkJggg==', '</value>', '</data>', '<data name="LogoText" xml:space="preserve">', '<value>Our shop</value>', '</data>', '</root>']
    writeFileSync(join(folder, 'Texts.resx'), file.join('\r\n'))
    const { body } = await resolveCodebaseContext('LogoText', undefined, folder)
    expect(body).toContain('The number before each line of code is its line in the file')
    // the picture's own lines are not shown, and the lines after it keep their numbers
    expect(body).toContain(`\n2: ${picture}\n8: <data name="LogoText" xml:space="preserve">\n9: <value>Our shop</value>\n`)
    const rules = (await resolveCodebaseContext('framework contract platinum', undefined, join(import.meta.dir, '../../../../../infra/dev/fixtures/rules-demo'))).body
    expect(rules).not.toMatch(/^\d+: /m)
  })

  it('does not name a half that the ignore rules hide', async () => {
    const ignore: ContextIgnore = {
      active: true,
      check: path => (path.endsWith('.pkb') ? { relativePath: 'hr/pay_api.pkb', pattern: '*.pkb', source: 'global' } : null),
      checkRead(path) { return this.check(path, false) },
      withRoot() { return this },
    }
    const { body } = await resolveCodebaseContext('settle_overtime', undefined, oracle, { ignore })
    expect(body).toContain('hr/pay_api.pks')
    expect(body).not.toContain('pay_api.pkb')
  })

  it('suggests them with what they are', async () => {
    const all = async (query: string) => (await suggestCodebaseArguments(oracle, query)).map(s => `${s.value}: ${s.detail}`)
    expect(await all('settle')).toEqual(['settle_overtime: procedure in pay_api · hr/pay_api.pkb:2', 'settle_overtime: procedure in pay_api · hr/pay_api.pks:2'])
    expect((await all('pay_api')).slice(0, 2)).toEqual(['pay_api: package body · hr/pay_api.pkb:1', 'pay_api: package specification · hr/pay_api.pks:1'])
    expect(await all('overtime_hours')).toEqual(['hours_bi: trigger on overtime_hours · hr/hours_bi.trg:1'])
  })
})

describe('#codebase', () => {
  it('adds the code matching the message, and nothing from ignored files', async () => {
    const result = await resolveChatContext(
      { provider: 'codebase', message: 'How is a discount code applied to the cart? #codebase' },
      { workingDirectory: project, sessionId: 's1' },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.item.body).toContain('### src/cart/discount.ts:1-7 (line 1: Cart, line 4: applyDiscountCode)')
    expect(result.item.body).toContain("const rate = code === 'WELCOME10' ? 0.1 : 0")
    expect(result.item.body).not.toContain('IGNORED_BUILD_OUTPUT')
    expect(result.item.label).toMatch(/^codebase \(\d+ snippets?, \d+ files?\)$/)
    expect(result.item.attrs?.path).toBe(project)
  })

  it('searches for the argument only when one is given', async () => {
    const result = await resolveChatContext(
      { provider: 'codebase', argument: 'computeShippingRate', message: 'explain #codebase computeShippingRate and discounts' },
      { workingDirectory: project },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.item.body.indexOf('src/cart/shipping.ts')).toBeGreaterThan(-1)
    expect(result.item.label.startsWith('codebase: computeShippingRate')).toBe(true)
    expect(result.item.attrs?.query).toBe('computeShippingRate')
  })

  it('reports why it adds nothing', async () => {
    const noFolder = await resolveChatContext({ provider: 'codebase', message: 'discount #codebase' }, {})
    expect(noFolder).toEqual({ ok: false, error: expect.stringContaining('no project folder') })
    const noQuery = await resolveChatContext({ provider: 'codebase', message: '#codebase' }, { workingDirectory: project })
    expect(noQuery).toEqual({ ok: false, error: expect.stringContaining('Write what to look for') })
    const noMatch = await resolveChatContext({ provider: 'codebase', argument: 'zzzQuxNothing' }, { workingDirectory: project })
    expect(noMatch).toEqual({ ok: false, error: expect.stringContaining('No code in shop matches') })
  })

  it('never indexes the session data folder of a session without a project folder', () => {
    expect(codebaseFolder(join(base, 'workspace', 'sessions', 's1'), 's1')).toBeUndefined()
    expect(codebaseFolder(project, 's1')).toBe(project)
    expect(codebaseFolder(undefined, 's1')).toBeUndefined()
  })

  it('searches with the message without its #tokens', () => {
    expect(codebaseQueryFromMessage('Review #codebase and #git diff: how are (#url) totals computed?')).toBe('Review and diff: how are () totals computed?')
  })

  it('reports index status for the # menu and suggests symbols', async () => {
    expect(await chatContextStatus({ provider: 'codebase' }, {})).toEqual({ state: 'unavailable', reason: 'no-working-directory' })
    // A search builds the index: in a random order (`bun test --randomize`) no other test may have run yet (DSK-13)
    await resolveChatContext({ provider: 'codebase', argument: 'computeShippingRate' }, { workingDirectory: project })
    const status = await chatContextStatus({ provider: 'codebase' }, { workingDirectory: project })
    expect(status?.state).toBe('ready')
    expect(status?.itemCount).toBe(2)
    expect(await chatContextStatus({ provider: 'folder' }, { workingDirectory: project })).toBeNull()

    const suggestions = await suggestChatContextArguments({ provider: 'codebase', query: 'computeShip' }, { workingDirectory: project })
    expect(suggestions[0]).toEqual({ value: 'computeShippingRate', label: 'computeShippingRate', detail: 'function · src/cart/shipping.ts:1' })
    expect(await suggestChatContextArguments({ provider: 'url', query: 'x' }, { workingDirectory: project })).toEqual([])
  })
})
