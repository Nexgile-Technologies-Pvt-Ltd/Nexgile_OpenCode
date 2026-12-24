/**
 * DBR-9: a made-up company's exports of ServiceNow, Power Platform and SAP in the index
 * (`infra/dev/fixtures/exports-demo`): a rule is found by its condition, its field or its value and is shown in words, and
 * who created or changed something is in no hit, no symbol and no kept copy.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { zipSync, strToU8 } from 'fflate'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, searchKeptIndex, type CodebaseSearchHit } from '../codebase-index.ts'
import { exportedObject, readRules, textOfFile } from '../readers/index.ts'
import { contentFactsOf, RepositoryRules } from '../repository-rules.ts'
import { CONDITION, idOf, LIMITS_JSON, MANDATORY, PEOPLE, PURCHASING_SOLUTION, record, THREE_RULES, TOLERANCES_JSON, updateSet } from './made-up-exports.ts'

const DEMO = join(import.meta.dir, '../../../../../infra/dev/fixtures/exports-demo')
const UPDATE_SET = 'servicenow/sys_remote_update_set_purchasing.xml'
const SOLUTION = 'power-platform/Purchasing_1_2_0_5.zip'
const NAMES = new RegExp([...PEOPLE, 'mara', 'okafor', 'northwind-mills.test'].map(name => name.replaceAll('.', '\\.')).join('|'), 'i')

let root: string
let cacheDir: string
const indexes: CodebaseIndex[] = []

function write(rel: string, content: string | Uint8Array) {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}
const wordsOf = (rel: string): string => {
  const bytes = new Uint8Array(readFileSync(join(root, rel)))
  return textOfFile(rel, bytes, b => new TextDecoder().decode(b))!
}
function open(options: ConstructorParameters<typeof CodebaseIndex>[1] = {}): CodebaseIndex {
  const index = new CodebaseIndex(root, { watch: false, cacheDir: null, ...options })
  indexes.push(index)
  return index
}
const tracked = () =>
  (readdirSync(root, { recursive: true, withFileTypes: true }))
    .filter(e => e.isFile())
    .map(e => ({ path: join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/'), size: statSync(join(e.parentPath, e.name)).size }))
const best = (hits: readonly CodebaseSearchHit[]): CodebaseSearchHit => hits.reduce((a, b) => (b.score > a.score ? b : a))
const lineOf = (text: string, needle: string): number => text.slice(0, text.indexOf(needle)).split('\n').length

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'exports-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'exports-index-cache-'))
  cpSync(DEMO, root, { recursive: true })
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  for (const dir of [root, cacheDir]) rmSync(dir, { recursive: true, force: true })
})

describe('exports of platforms in the index', () => {
  it('the files of the demo are the made-up exports that the readers are tested with', () => {
    const say = (path: string, bytes: Uint8Array) => textOfFile(path, bytes, b => new TextDecoder().decode(b))
    expect(readFileSync(join(root, UPDATE_SET), 'utf8')).toBe(THREE_RULES)
    expect(wordsOf(SOLUTION)).toBe(say(SOLUTION, PURCHASING_SOLUTION())!)
    expect(readFileSync(join(root, 'sap/data/t169g.tabu.json'), 'utf8')).toBe(TOLERANCES_JSON)
    expect(readFileSync(join(root, 'sap/data/zpur_limits.tabu.json'), 'utf8')).toBe(LIMITS_JSON)
  })

  it('a rule is found by its condition, its field and its message, as words at its own lines', async () => {
    const index = open()
    const words = wordsOf(UPDATE_SET)
    for (const query of ['u_amount > 10000', 'large requests without a cost center', 'is empty not saved', idOf('amount limit')]) {
      const hit = best((await index.search(query)).hits)
      expect(hit).toMatchObject({ path: UPDATE_SET, inWords: 'ServiceNow' })
      expect(hit.text).toContain('and Amount (u_amount) > 10000 and Cost center (u_cost_center) is empty\nThen: the change is not saved; a message is shown')
      expect(hit.text).not.toMatch(/<sys_script|CDATA|\^/)
      expect(hit.startLine).toBeLessThanOrEqual(lineOf(words, 'When: a record of Purchase request (u_purchase_request) is created or updated'))
      expect(hit.endLine).toBeGreaterThanOrEqual(lineOf(words, 'Then: the change is not saved'))
    }
    const flow = best((await index.search('ask the manager large request approval', { maxHits: 20 })).hits.filter(h => h.path === SOLUTION))
    expect(flow).toMatchObject({ inWords: 'Power Platform' })
    expect(flow.text).toContain('- If Amount (nwm_amount) > 10000 and State (nwm_state) = 2 ("Waits for approval"): step 1.1.1')
    const tolerance = best((await index.search('invoice price tolerance company code 1000')).hits)
    expect(tolerance).toMatchObject({ path: 'sap/data/t169g.tabu.json', inWords: 'SAP' })
    expect(tolerance.text).toContain('Then: what is more than 50 EUR above or 5 % above is outside the tolerance')
  })

  it('the table that a program reads is found with the program', async () => {
    const index = open()
    const paths = (await index.search('zpur_limits', { maxHits: 12 })).hits.map(h => h.path)
    expect(paths).toEqual(expect.arrayContaining(['sap/data/zpur_limits.tabu.json', 'sap/src/zcl_pur_release.clas.abap']))
    expect((await index.search('release_code M1 10000', { maxHits: 12 })).hits.map(h => h.path)).toContain('sap/data/zpur_limits.tabu.json')
  })

  it('an object is a symbol of its file, and the lines of a hit are the ones that the evidence names', async () => {
    const index = open()
    const symbols = await index.searchSymbols('Stop large requests')
    expect(symbols.map(s => `${s.path}:${s.line}`)).toContain(`${UPDATE_SET}:${lineOf(wordsOf(UPDATE_SET), '## Business rule "Stop large')}`)
    const { hits } = await index.search('Ask for a reason', { excerpt: 3, maxHits: 12 })
    const hit = best(hits.filter(h => h.path === SOLUTION))
    const rules = readRules(SOLUTION, wordsOf(SOLUTION))!
    if ('problem' in rules) throw new Error(rules.problem)
    expect(exportedObject(rules.rules, hit.line!)).toMatch(/^Business rule "Ask for a reason" \(workflow [0-9a-f-]{36}, export of 2026-11-03\)$/)
  })

  it('no hit, no symbol and no kept copy says who made or changed something, damaged or not', async () => {
    write('servicenow/sys_remote_update_set_cut.xml', THREE_RULES.slice(0, -80))
    write('servicenow/sys_remote_update_set_conflict.xml', `<<<<<<< HEAD\n${THREE_RULES}`)
    write('sap/data/tcurr.tabu.json', TOLERANCES_JSON.slice(0, -9))
    write('power-platform/Purchasing_1_2_0_6.zip', PURCHASING_SOLUTION().slice(0, -90))
    const index = open({ cacheDir, tracked: true })
    for (const query of ['mara lindqvist', 'tom okafor', 'LINDQVISTM', 'northwind-mills.test', 'sys_created_by', 'sys_updated_by', 'assignedTo', 'purchase request', 'AENAM', 'approval', 'manager']) {
      const { hits } = await index.search(query, { maxHits: 50 })
      expect([query, JSON.stringify(hits)]).toEqual([query, expect.not.stringMatching(NAMES)])
      expect(JSON.stringify(await index.searchSymbols(query))).not.toMatch(NAMES)
    }
    for (const word of ['lindqvist', 'okafor', 'AENAM']) expect((await index.search(word)).hits).toEqual([])
    await index.save()
    expect(readFileSync(join(cacheDir, readdirSync(cacheDir)[0]!), 'utf8')).not.toMatch(NAMES)
    const kept = await searchKeptIndex(cacheDir, root, 'purchase request approval', { maxHits: 50 })
    expect(kept!.hits.length).toBeGreaterThan(0)
    expect(JSON.stringify(kept)).not.toMatch(NAMES)

    // the damaged ones are left out, not searched as plain text; platform-api, with the files' list and the report, counts the same
    const files = tracked()
    const left = await index.leftOut(files)
    expect(left.asText).toBeUndefined()
    expect(left.files + index.status().fileCount).toBe(files.length)
    const { report } = index.contentReport(files, 100)
    const rules = new RepositoryRules({ files: files.map(f => f.path), content: contentFactsOf(report) })
    const out = files.filter(f => rules.verdict(f.path, f.size).verdict !== 'indexed').map(f => f.path).sort()
    expect(out).toEqual(['power-platform/Purchasing_1_2_0_6.zip', 'sap/data/tcurr.tabu.json', 'servicenow/sys_remote_update_set_conflict.xml', 'servicenow/sys_remote_update_set_cut.xml'])
    expect(files.filter(f => !index.has(f.path)).map(f => f.path).sort()).toEqual(out)
  })

  it('what looks like a credential in the program of a rule is masked in the hit, its symbols and the kept copy', async () => {
    const script = "(function executeRule(current, previous) {\n  var password = 'made-up-Tr0ub4dor';\n  current.u_sent = send(current.u_amount, password);\n})(current, previous);"
    write('servicenow/sys_remote_update_set_send.xml', updateSet('Send', [record('sys_script', 'send', { name: 'Send large requests', collection: 'u_purchase_request', active: true, action_insert: true, when: 'after', script })]))
    const index = open({ cacheDir })
    const { hits } = await index.search('send large requests', { maxHits: 50 })
    const found = JSON.stringify([hits, await index.searchSymbols('Send large requests')])
    expect(found).toContain('u_sent = send(current.u_amount, password)')
    expect(found).not.toContain('Tr0ub4dor')
    await index.save()
    const kept = readFileSync(join(cacheDir, readdirSync(cacheDir)[0]!), 'utf8')
    expect(kept).toContain('Send large requests')
    expect(kept).not.toContain('Tr0ub4dor')
  })

  it('a package of something else is none of its files, and no other name of one is opened', async () => {
    const other = zipSync({ 'readme.txt': strToU8('unicornword in a package') })
    write('dist/Shop_1_2_0_5.zip', other)
    write('releases/shop_1_2.zip', other)
    write('downloads/Purchasing.zip', PURCHASING_SOLUTION())
    write('downloads/Purchasing_1_2_0_5_managed.zip', PURCHASING_SOLUTION())
    const index = open({ tracked: true })
    expect((await index.search('unicornword')).hits).toEqual([])
    expect(index.has('downloads/Purchasing_1_2_0_5_managed.zip')).toBe(true)
    for (const path of ['releases/shop_1_2.zip', 'downloads/Purchasing.zip', 'dist/Shop_1_2_0_5.zip']) expect([path, index.has(path)]).toEqual([path, false])
    const files = tracked()
    expect((await index.leftOut(files)).files + index.status().fileCount).toBe(files.length)
  })

  it('an update set of 3 MB is read; a newer export takes the place of the older one', async () => {
    const many = Array.from({ length: 1_500 }, (_, i) => CONDITION.replace('Stop large requests', `Stop requests number ${i}`).replaceAll(idOf('amount limit'), idOf(`limit ${i}`)))
    write('servicenow/sys_remote_update_set_large.xml', updateSet('Large', [...many, MANDATORY]))
    expect(statSync(join(root, 'servicenow/sys_remote_update_set_large.xml')).size).toBeGreaterThan(1_500_000)
    const index = open()
    const hit = best((await index.search('requests number 1234')).hits)
    expect(hit).toMatchObject({ path: 'servicenow/sys_remote_update_set_large.xml', inWords: 'ServiceNow' })
    expect(hit.text).toContain(`sys_script ${idOf('limit 1234')}`)
    write(UPDATE_SET, updateSet('Purchasing 4.3', [CONDITION.replace('u_amount&gt;10000', 'u_amount&gt;25000')], '2026-12-01 10:00:00'))
    await index.refresh()
    expect((await index.search('u_amount 10000', { maxHits: 50 })).hits.filter(h => h.path === UPDATE_SET && h.text.includes('10000'))).toEqual([])
    expect(best((await index.search('25000')).hits)).toMatchObject({ path: UPDATE_SET })
  })
})
