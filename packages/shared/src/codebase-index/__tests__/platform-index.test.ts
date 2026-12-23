/**
 * CIX-7: a made-up order desk on Salesforce and one on SAP in the index (`made-up-platforms.ts`): the rules of their
 * configuration are found by their words and numbers, the names of XML elements are no hits, and what holds no rule is
 * left out and said to be.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, type CodebaseSearchHit } from '../codebase-index.ts'
import { METADATA_LABEL } from '../file-rules.ts'
import { contentFactsOf, RepositoryRules } from '../repository-rules.ts'
import { ABAPGIT_FILES, OTHER_CLASSES, SALESFORCE_FILES } from './made-up-platforms.ts'

const SOURCE = 'force-app/main/default'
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
const best = (hits: readonly CodebaseSearchHit[]) => hits.reduce((a, b) => (b.score > a.score ? b : a))
const found = async (index: CodebaseIndex, query: string) => {
  const { hits } = await index.search(query)
  return hits.length > 0 ? best(hits).path.replace(`${SOURCE}/`, '') : null
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'platform-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'platform-cache-'))
  for (const [path, text] of Object.entries({ ...SALESFORCE_FILES, ...ABAPGIT_FILES })) write(path, text)
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('the rules in the configuration of Salesforce', () => {
  it("a validation rule's error message finds its rule, with the formula in the hit's symbols", async () => {
    const hit = best((await open().search('why does the customer get a rebate above fifteen per cent')).hits)
    expect(hit.path).toBe(`${SOURCE}/objects/Order__c/validationRules/Discount_Needs_Reason.validationRule-meta.xml`)
    expect(hit.symbols).toEqual(['Discount_Needs_Reason (Order__c): AND( Discount__c > 0.15, ISBLANK(Discount_Reason__c) ) → "Please say why the customer gets a rebate above fifteen per cent."'])
    // what is shown is the file as it is
    expect(hit.text).toContain('<errorConditionFormula>AND(\n  Discount__c &gt; 0.15,')
  })

  it('a decision "Amount greater than 10,000" is found by "amount 10000", however the number is written', async () => {
    const index = open()
    for (const query of ['amount 10000', 'amount 10,000', 'amount 10.000', 'Amount > 10000.00']) {
      const hit = best((await index.search(query)).hits)
      expect(hit.path).toBe(`${SOURCE}/flows/Order_Approval.flow-meta.xml`)
      expect(hit.symbols.join('\n')).toContain("Amount greater than 10,000 (Order_Approval): Large order: $Record.Amount__c > 10000 and ($Record.Region__c = 'EMEA' or $Record.Approver__c is empty) → Ask_Manager; otherwise Everyday order → Set_Approved")
      // where the designer drew the step is not shown
      expect(hit.text).not.toContain('location')
    }
    // by the number alone, and by one that no file has
    expect(await found(index, '10000')).toBe('flows/Order_Approval.flow-meta.xml')
    expect(await found(index, '10001')).toBeNull()
  })

  it.each([
    ['net amount formula', 'objects/Order__c/fields/Net_Amount__c.field-meta.xml'],
    ['waiting for the credit desk status', 'objects/Order__c/fields/Status__c.field-meta.xml'],
    ['depot is closed', 'objects/Order__c/fields/Warehouse__c.field-meta.xml'],
    ['handling fee of express orders', 'flows/Order_Approval.flow-meta.xml'],
    ['healthcare priority', 'workflows/Order__c.workflow-meta.xml'],
    ['who approves 50,000 finance', 'approvalProcesses/Order__c.Big_Orders.approvalProcess-meta.xml'],
    ['broken goods refund', 'assignmentRules/Case.assignmentRules-meta.xml'],
    ['company known already tax number', 'duplicateRules/Account.Same_Tax_Number.duplicateRule-meta.xml'],
    ['order clerk may create edit', 'permissionsets/Order_Clerk.permissionset-meta.xml'],
    ['customs officer export', 'sharingRules/Order__c.sharingRules-meta.xml'],
    ['express weight 31.5', 'customMetadata/Limit.Express.md-meta.xml'],
    ['credit line used up', 'labels/CustomLabels.labels-meta.xml'],
    ['rebate desk may approve MAX_CLERK_DISCOUNT', 'classes/OrderService.cls'],
    ['negative order trigger', 'triggers/OrderTrigger.trigger'],
    ['Approve_Rebate permission button page', 'pages/OrderApproval.page'],
    ['button to ask the manager', 'aura/OrderPanel/OrderPanel.cmp'],
    ['settled bill changed', 'src/objects/Invoice__c.object'],
    ['who may delete invoices', 'src/profiles/Sales %26 Service.profile'],
  ])('%s: %s', async (query, path) => {
    expect(await found(open(), query)).toBe(path)
  })

  it('the names of XML elements are no hits', async () => {
    const index = open()
    for (const name of ['fullName', 'errorConditionFormula', 'leftValueReference', 'restricted', 'precision', 'locationX', 'DOMVALUE_L', 'DDTEXT', 'SPRSL', 'abapGit', 'objectPermissions']) {
      // `name` is also an attribute in a page, and code says `addError`
      const { hits, otherFiles } = await index.search(name, { maxHits: 50 })
      expect({ name, found: [...hits.map(h => h.path), ...otherFiles].filter(path => /\.(?:xml|object|profile)$/.test(path)) }).toEqual({ name, found: [] })
    }
  })

  it('other XML is found by its elements as before', async () => {
    write('config/beans.xml', '<?xml version="1.0"?>\n<beans>\n  <transactionManager ref="orders"/>\n</beans>\n')
    expect(await found(open(), 'transactionManager')).toBe('config/beans.xml')
  })

  it('a rule that is off says so, and is found by it', async () => {
    const hit = best((await open().search('partner desk not active')).hits)
    expect(hit.symbols[0]).toEndWith('(not active)')
  })

  it('never shows, keeps or stores a secret of a record or a flow', async () => {
    const index = open({ cacheDir })
    for (const query of ['Carrier_Api_Key express', 'Api_Token']) {
      const { hits } = await index.search(query)
      expect(hits.length).toBeGreaterThan(0)
      expect(JSON.stringify(hits)).not.toMatch(/made-up-(?:key|token)/)
    }
    expect(JSON.stringify(await index.searchSymbols('Limit.Express'))).not.toContain('made-up')
    await index.save()
    for (const file of readdirSync(cacheDir)) expect(readFileSync(join(cacheDir, file), 'utf8')).not.toMatch(/made-up-(?:key|token)|7654321/)
  })

  it('a rule keeps its text across a restart, and nothing is read again', async () => {
    const first = open({ cacheDir })
    const before = await first.search('customer rebate above fifteen')
    await first.save()
    first.dispose()
    const second = open({ cacheDir })
    expect(await second.search('customer rebate above fifteen')).toEqual(before)
    expect(second.filesRead).toBe(0)
  })
})

describe('the objects of SAP that abapGit exports', () => {
  it.each([
    ['order desk trading company', 'src/zorder/package.devc.xml'],
    ['who may go over the credit limit', 'src/zorder/zorder.msag.xml'],
    ['Z_ORDER authority 25000', 'src/zorder/zcl_order.clas.abap'],
    ['sales order with its credit check', 'src/zorder/zcl_order.clas.xml'],
    ['goods leave the yard next working day', 'src/zorder/zorder_entry.prog.xml'],
    ['stopped by the credit desk', 'src/zorder/zorder_status.doma.xml'],
    ['depot check table', 'src/zorder/zorder.tabl.xml'],
    ['freight charge zone', 'src/zorder/zorder_tools.fugr.xml'],
    ['checkCreditLimit', 'src/zorder/zi_order.bdef.asbdef'],
    ['pfcg_auth depot', 'src/zorder/zi_order.dcls.asdcls'],
  ])('%s: %s', async (query, path) => {
    expect(await found(open(), query)).toBe(path)
  })

  it('names the object and its text in the hit, with its namespace', async () => {
    const hit = best((await open().search('log of the freight interface')).hits)
    expect(hit).toMatchObject({ path: 'src/#acme#tools/#acme#cl_log.clas.xml', symbols: ['/ACME/CL_LOG: Log of the freight interface'] })
  })

  it('a translation inside an object is no text of it, and still a word of its file', async () => {
    const hit = best((await open().search('Kreditwesen angehalten')).hits)
    expect(hit.path).toBe('src/zorder/zorder_status.doma.xml')
    expect(hit.symbols.join()).not.toContain('Kreditwesen')
  })
})

describe('what is left out', () => {
  const tracked = () => Object.entries({ ...SALESFORCE_FILES, ...ABAPGIT_FILES }).map(([path, text]) => ({ path, size: Buffer.byteLength(text) }))

  it('page layouts, translations and the lines beside a class, under a label of their own; every other file is counted', async () => {
    const index = open()
    await index.ensureReady()
    const files = tracked()
    expect(await index.leftOut(files)).toEqual({ files: 5, groups: [{ reason: 'ignored', label: METADATA_LABEL, files: 5 }] })
    expect(index.status().fileCount).toBe(files.length - 5)
    const rules = new RepositoryRules({ files: files.map(f => f.path) })
    const left = files.map(f => ({ path: f.path, ...rules.verdict(f.path, f.size) })).filter(f => f.verdict !== 'indexed')
    expect(left.map(f => f.path.slice(f.path.lastIndexOf('/') + 1)).sort()).toEqual([
      'Invoice__c-Invoice Layout.layout', 'OrderService.cls-meta.xml', 'Order__c-Order Layout.layout-meta.xml', 'Order__c-de.objectTranslation-meta.xml', 'de.translation-meta.xml',
    ])
    expect(new Set(left.map(f => `${f.verdict} ${f.label} ${f.cause}`))).toEqual(new Set([`ignored ${METADATA_LABEL} type`]))
  })

  it("a file with such an ending that is another program's counts as an unknown type, on the runner and by its report", async () => {
    write('tex/letter.cls', OTHER_CLASSES[0]!)
    write('src/index.js.flow', '// @flow\nexport type Id = string\n')
    write('ios/Main.page', 'just some text\n')
    write('erl/orders.app', '{application, orders, []}.\n')
    const index = open()
    await index.ensureReady()
    const others = ['tex/letter.cls', 'src/index.js.flow', 'ios/Main.page', 'erl/orders.app']
    expect((await index.leftOut([...tracked(), ...others.map(path => ({ path, size: 40 }))])).groups).toEqual([
      { reason: 'ignored', label: METADATA_LABEL, files: 5 },
      { reason: 'unknown_type', label: '.app', files: 1 },
      { reason: 'unknown_type', label: '.cls', files: 1 },
      { reason: 'unknown_type', label: '.flow', files: 1 },
      { reason: 'unknown_type', label: '.page', files: 1 },
    ])
    const { report } = index.contentReport([...tracked(), ...others.map(path => ({ path, size: 40 }))], 100)
    const rules = new RepositoryRules({ files: [...tracked().map(f => f.path), ...others], content: contentFactsOf(report) })
    for (const path of others) expect(rules.verdict(path, 40)).toMatchObject({ verdict: 'unknown_type', cause: 'type' })
    expect(rules.verdict(`${SOURCE}/classes/OrderService.cls`, 40).verdict).toBe('indexed')
  })
})
