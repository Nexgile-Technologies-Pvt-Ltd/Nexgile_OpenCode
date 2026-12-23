/**
 * CIX-8: made-up processes, decision tables and rules in the index (`made-up-rules.ts`): they are found by their values and
 * conditions and shown in words, at their own lines of the file; one that cannot be read is searched as plain text and
 * counted as such.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, searchKeptIndex, type CodebaseSearchHit } from '../codebase-index.ts'
import { contentFactsOf, RepositoryRules } from '../repository-rules.ts'
import {
  DAMAGED, DECISION_CSV, DECISION_WORKBOOK, DISCOUNT_TABLE, HOSTILE, ORDER_APPROVAL, RULES_DRL, TWO_PROCESSES, workbook,
} from './made-up-rules.ts'

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

const FILES: Record<string, string | Uint8Array> = {
  'processes/approval.bpmn': ORDER_APPROVAL,
  'processes/purchase.xml': TWO_PROCESSES,
  'decisions/discount.dmn': DISCOUNT_TABLE,
  'rules/src/main/resources/META-INF/kmodule.xml': '<kmodule xmlns="http://www.drools.org/xsd/kmodule"/>\n',
  'rules/src/main/resources/pay/surcharge.drl': RULES_DRL,
  'rules/src/main/resources/pay/Returns.xlsx': DECISION_WORKBOOK(),
  'rules/src/main/resources/pay/Budget.xlsx': workbook([['Month', 'Cost'], ['May', 12]]),
  'rules/src/main/resources/pay/people.csv': 'name,age\nAda,36\n',
  'rules/freight.drl.csv': DECISION_CSV,
  'docs/Plan.xlsx': DECISION_WORKBOOK(),
  'broken/cut.bpmn': DAMAGED,
  'broken/hostile.dmn': HOSTILE,
  'broken/also-cut.xml': DAMAGED,
}

function write(rel: string, content: string | Uint8Array) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), content)
}
function open(options: ConstructorParameters<typeof CodebaseIndex>[1] = {}) {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, ...options })
  indexes.push(index)
  return index
}
const best = (hits: readonly CodebaseSearchHit[]) => hits.reduce((a, b) => (b.score > a.score ? b : a))
const tracked = () => Object.keys(FILES).map(path => ({ path, size: statSync(join(root, path)).size }))
const lineOf = (text: string, needle: string): number => text.slice(0, text.indexOf(needle)).split('\n').length

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rules-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'rules-cache-'))
  for (const [path, text] of Object.entries(FILES)) write(path, text)
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('files of rules in the index', () => {
  it('a decision table with 12 rows is found by a value in it, as a table, with its id and its lines', async () => {
    const index = open()
    for (const query of ['platinum', 'which customers get 17.5 percent', 'discount gold customer']) {
      const hit = best((await index.search(query)).hits)
      expect(hit).toMatchObject({ path: 'decisions/discount.dmn', inWords: 'DMN', symbols: ['Discount of an order'] })
      expect(hit.startLine).toBe(lineOf(DISCOUNT_TABLE, '<decision id="discount"'))
      expect(hit.endLine).toBe(lineOf(DISCOUNT_TABLE, '</decision>'))
      expect(hit.text).toStartWith('## Decision "Discount of an order" (id discount)\nNeeds: Order.\nHit policy FIRST')
      expect(hit.text.split('\n').filter(l => /^\| \d+ \|/.test(l))).toHaveLength(12)
      expect(hit.text).not.toContain('<inputEntry')
    }
  })

  it('a process is found by a condition of a gateway, and by the id that code names it by', async () => {
    const index = open()
    for (const query of ['amount > 25000', 'orderApproval', 'who asks the manager before a large order is shipped']) {
      const hit = best((await index.search(query)).hits)
      expect(hit).toMatchObject({ path: 'processes/approval.bpmn', inWords: 'BPMN', startLine: 3 })
      expect(hit.text).toContain('3. Decision: Large order? [isLarge]\n   - If amount > 25000 ("Yes"): go to 4. Ask the manager\n   - If amount <= 25000 ("No"): go to 7. Time to pay')
      expect(hit.symbols).toContain('Large order? (Order approval): If amount > 25000 ("Yes"): go to 4. Ask the manager; If amount <= 25000 ("No"): go to 7. Time to pay')
    }
  })

  it('two processes of one `.xml` are two entries', async () => {
    const index = open()
    const supply = (await index.search('supply the goods purchase order arrives')).hits.filter(h => h.path === 'processes/purchase.xml')
    expect(supply.map(h => h.text.split('\n')[0])).toEqual(['## Process "Shop" (id shopSide, not executable)', '## Process "Supply" (id supplierSide, pool Supplier, not executable)'])
    expect(supply[0]!.endLine).toBeLessThan(supply[1]!.startLine)
    expect((await index.searchSymbols('Supply')).map(s => [s.kind, s.path, s.line])).toContainEqual(['process', 'processes/purchase.xml', lineOf(TWO_PROCESSES, '<bpmn:process id="supplierSide"')])
  })

  it("Drools' rules are shown as they are written, and its tables in words", async () => {
    const index = open()
    const rule = best((await index.search('night surcharge hour 22')).hits)
    expect(rule.path).toBe('rules/src/main/resources/pay/surcharge.drl')
    expect(rule).not.toHaveProperty('inWords')
    expect(rule.text).toContain('  when\n    $s : Shift( hour >= 22,')
    expect(rule.symbols[0]).toStartWith('Night surcharge: when $s : Shift( hour >= 22,')
    const returns = best((await index.search('refund broken 730 days')).hits)
    expect(returns).toMatchObject({ path: 'rules/src/main/resources/pay/Returns.xlsx', inWords: 'Drools decision table', startLine: 4, endLine: 11 })
    expect(returns.text).toContain('| 1 | Broken | 730 | broken | 100 | 5 |')
    const freight = best((await index.search('freight switzerland CH 89.5')).hits)
    expect(freight).toMatchObject({ path: 'rules/freight.drl.csv', inWords: 'Drools decision table' })
  })

  it('an excerpt starts one line before the word, and says which line of the file has it', async () => {
    const { hits } = await open().search('platinum', { excerpt: 3, maxHits: 1 })
    expect(hits[0]!.text).toBe('| 10 | [1000..5000[ | "gold" | 9.5 | Agreed at the 2024 fair |\n| 11 | >= 5000 | "platinum" | 17.5 | Framework contract |\n| 12 | >= 5000 | any | 12 |  |')
    expect(hits[0]).toMatchObject({ line: lineOf(DISCOUNT_TABLE, '<rule id="row11">'), matched: 1 })
    // the kept copy answers the same without having the index in memory
    const index = open({ cacheDir })
    await index.search('platinum')
    await index.save()
    const kept = await searchKeptIndex(cacheDir, root, 'platinum', { excerpt: 3, maxHits: 1 })
    expect(kept!.hits).toEqual(hits)
    expect((await searchKeptIndex(cacheDir, root, '17.5', { excerpt: 3 }))!.hits[0]).toMatchObject({ path: 'decisions/discount.dmn', line: hits[0]!.line })
  })

  it('a table that changed since is not shown under the old lines', async () => {
    const index = open()
    await index.search('platinum')
    write('decisions/discount.dmn', '<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"/>')
    expect((await index.searchNow('platinum')).hits).toEqual([])
    await index.refresh()
    expect((await index.search('platinum')).hits).toEqual([])
  })

  it('credentials in a process are masked', async () => {
    write('processes/secret.bpmn', ORDER_APPROVAL.replace('Every order of a new customer goes through here.', `Call it with password=${'Tr0ub4dor'}${'-9931'} please, unicornword`))
    const hit = best((await open().search('unicornword')).hits)
    expect(hit.path).toBe('processes/secret.bpmn')
    expect(hit.text).not.toContain('Tr0ub4dor')
  })
})

describe('a file that cannot be read as what it is', () => {
  it('is searched as plain text, is counted, and says so to who counts the files', async () => {
    const index = open({ tracked: true })
    const hit = best((await index.search('carrier attacker harmless')).hits)
    expect(hit).toMatchObject({ path: 'broken/hostile.dmn', startLine: 1 })
    expect(hit).not.toHaveProperty('inWords')
    expect(hit.text).toContain('<!DOCTYPE definitions [')
    const cut = (await index.search('askManager last three orders', { maxHits: 12 })).hits.filter(h => h.path.startsWith('broken/'))
    expect(cut.map(h => [h.path, h.inWords])).toContainEqual(['broken/cut.bpmn', undefined])

    const files = tracked()
    const left = await index.leftOut(files)
    expect(left.asText).toEqual([{ label: 'BPMN', files: 1 }, { label: 'DMN', files: 1 }, { label: 'XML', files: 1 }])
    // Plan.xlsx is in no project of Drools and has another name; Budget.xlsx is no decision table, people.csv neither
    expect(left.groups).toEqual([{ reason: 'binary', label: null, files: 2 }, { reason: 'unknown_type', label: '.csv', files: 1 }])
    expect(left.files + index.status().fileCount).toBe(files.length)

    // platform-api has the list of files and the report, and comes to the same
    const { report, cut: some } = index.contentReport(files, 100)
    expect(some).toBe(false)
    expect(report).toEqual({ damaged: ['broken/'], binary: ['rules/src/main/resources/pay/Budget.xlsx'], unknown_type: ['rules/src/main/resources/pay/people.csv'] })
    const content = contentFactsOf(report)
    const rules = new RepositoryRules({ files: files.map(f => f.path), content })
    expect(files.filter(f => rules.verdict(f.path, f.size).verdict === 'indexed').map(f => f.path).sort()).toEqual(files.filter(f => index.has(f.path)).map(f => f.path).sort())
    expect(files.filter(f => content.reasonOf(f.path) === 'damaged').map(f => f.path)).toEqual(['broken/cut.bpmn', 'broken/hostile.dmn', 'broken/also-cut.xml'])
  })

  it('stays marked after a restart, and is read in words once it is mended', async () => {
    const first = open({ cacheDir, tracked: true })
    await first.search('order')
    await first.save()
    expect(readdirSync(cacheDir)).toHaveLength(1)
    expect(readFileSync(join(cacheDir, readdirSync(cacheDir)[0]!), 'utf8')).toContain('"d":1')
    const second = open({ cacheDir, tracked: true })
    const hits = (await second.search('platinum')).hits
    expect(hits[0]).toMatchObject({ inWords: 'DMN' })
    expect(second.filesRead).toBe(0)
    expect((await second.leftOut(tracked())).asText).toHaveLength(3)
    write('broken/cut.bpmn', ORDER_APPROVAL.replace('orderApproval', 'mendedApproval'))
    await second.refresh()
    expect((await second.leftOut(tracked())).asText).toEqual([{ label: 'DMN', files: 1 }, { label: 'XML', files: 1 }])
    expect(best((await second.search('mendedApproval')).hits)).toMatchObject({ path: 'broken/cut.bpmn', inWords: 'BPMN' })
  })

  it('a process and a workbook kept in Git LFS are the pointers of large files, not damaged ones (RPO-11)', async () => {
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'ab'.repeat(32)}\nsize 81234\n`
    write('processes/approval.bpmn', pointer)
    write('rules/src/main/resources/pay/Returns.xlsx', pointer)
    const index = open({ tracked: true })
    await index.search('order')
    const left = await index.leftOut(tracked())
    expect(left.groups).toContainEqual({ reason: 'too_large', label: 'Git LFS', files: 2 })
    expect(left.asText).toEqual([{ label: 'BPMN', files: 1 }, { label: 'DMN', files: 1 }, { label: 'XML', files: 1 }])
    expect(index.contentReport(tracked(), 100).report.pointer).toEqual(['processes/approval.bpmn', 'rules/src/main/resources/pay/Returns.xlsx'])
  })

  it('a workbook is one of rules only in a project of Drools, or by its name', () => {
    const verdict = (files: string[], path: string) => new RepositoryRules({ files }).verdict(path, 1_000)
    expect(verdict(['a/B.xlsx'], 'a/B.xlsx')).toMatchObject({ verdict: 'binary' })
    expect(verdict(['a/META-INF/kmodule.xml', 'a/x/B.xlsx'], 'a/x/B.xlsx')).toMatchObject({ verdict: 'indexed' })
    expect(verdict(['META-INF/kmodule.xml'], 'x/B.csv')).toMatchObject({ verdict: 'indexed' })
    expect(verdict(['a/META-INF/kmodule.xml'], 'ab/B.xlsx')).toMatchObject({ verdict: 'binary' })
    expect(verdict(['a/META-INF/kmodule.xml'], 'a/B.docx')).toMatchObject({ verdict: 'binary' })
    // Excel's older format cannot be read
    expect(verdict(['a/META-INF/kmodule.xml'], 'a/B.xls')).toMatchObject({ verdict: 'binary' })
    expect(verdict([], 'B.drl.xlsx')).toMatchObject({ verdict: 'indexed' })
    expect(new RepositoryRules({ files: ['a/META-INF/kmodule.xml'], rules: { choices: [], off: true } }).verdict('a/B.xlsx', 1)).toMatchObject({ verdict: 'binary' })
    expect(new RepositoryRules({ files: [] }).isSign('a/META-INF/kmodule.xml')).toBe(true)
  })
})
