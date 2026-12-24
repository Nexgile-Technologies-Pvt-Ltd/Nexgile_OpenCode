/**
 * CIX-4: a made-up Oracle repository in the index: a procedure deep in a package body, a trigger by its table, both
 * halves of a package, what Oracle encoded, and `.sql` files as they have always been.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CodebaseIndex, indexCacheFileName } from '../codebase-index.ts'
import { ENCODED_NOTE } from '../sql-symbols.ts'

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

/** A package body of `lines` lines whose procedure `settle_overtime` starts at the line it answers. */
function bigBody(lines: number, schema = 'hr.'): { text: string; line: number } {
  const out = [`CREATE OR REPLACE PACKAGE BODY ${schema}payroll_api AS`]
  let line = 0
  for (let n = 1; out.length < lines - 30; n++) {
    if (line === 0 && out.length > lines * 0.62) {
      line = out.length + 1
      out.push('  PROCEDURE settle_overtime(p_employee NUMBER) IS', '    v_hours NUMBER;', '  BEGIN', ...Array.from({ length: 14 }, (_, i) => `    v_hours := v_hours + ${i};`), '    UPDATE overtime_hours SET settled = 1 WHERE employee_id = p_employee;', '  END settle_overtime;')
    }
    out.push(`  PROCEDURE step_${n}(p_id NUMBER) IS`, '  BEGIN', ...Array.from({ length: 11 }, (_, i) => `    UPDATE ledger_${n % 7} SET amount = ${i} WHERE id = p_id;`), n % 9 === 0 ? '    settle_overtime(p_id);' : '    NULL;', '  END;')
  }
  while (out.length < lines - 2) out.push('')
  out.push('END payroll_api;', '/')
  return { text: `${out.join('\n')}\n`, line }
}

const SPEC = `CREATE OR REPLACE PACKAGE hr.payroll_api AS
  PROCEDURE settle_overtime(p_employee NUMBER);
END payroll_api;
/
`
const TRIGGER = `CREATE OR REPLACE TRIGGER hr.keep_history
  BEFORE UPDATE ON hr.salary_grades
  FOR EACH ROW
BEGIN
  INSERT INTO hr.history (what) VALUES (:old.grade);
END;
/
`
const ENCODED = `CREATE OR REPLACE PACKAGE BODY hr.secret_api wrapped 
a000000
1f
abcd
nK9hq0pXG8R0a1xPq1dPj9d2T0gwg0xK3wXWfC9Amv8Yv3mC1xJkbU0Tn6yBq9Vd3m0x7Q
overtimeZZ quixotic+salary/grades==

/
`

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'database-index-'))
  cacheDir = mkdtempSync(join(tmpdir(), 'database-index-cache-'))
})
afterEach(() => {
  for (const index of indexes.splice(0)) index.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(cacheDir, { recursive: true, force: true })
})

describe('an Oracle repository', () => {
  it('finds a procedure inside a package body of 5,000 lines, at its line, and says where the other half is', async () => {
    const body = bigBody(5_000)
    expect(body.text.split('\n')).toHaveLength(5_001)
    write('hr/payroll_api.pkb', body.text)
    write('hr/payroll_api.pks', SPEC)
    const index = open()
    for (const query of ['settle_overtime', 'where is SETTLE_OVERTIME defined?', 'payroll_api.settle_overtime']) {
      const { hits } = await index.search(query, { maxHits: 5 })
      const hit = hits.find(h => h.path === 'hr/payroll_api.pkb' && h.symbols.includes('settle_overtime'))!
      expect(hit.startLine).toBe(body.line)
      expect(hit.text.split('\n')[0]).toBe('  PROCEDURE settle_overtime(p_employee NUMBER) IS')
      expect(hit.related).toEqual([{ name: 'payroll_api', half: 'spec', path: 'hr/payroll_api.pks', line: 1 }])
      expect(hits.find(h => h.path === 'hr/payroll_api.pks')?.related).toEqual([{ name: 'payroll_api', half: 'body', path: 'hr/payroll_api.pkb', line: 1 }])
    }
    expect(await index.searchSymbols('settle_overtime')).toEqual([
      { name: 'settle_overtime', kind: 'procedure', path: 'hr/payroll_api.pkb', line: body.line, of: 'payroll_api' },
      { name: 'settle_overtime', kind: 'procedure', path: 'hr/payroll_api.pks', line: 2, of: 'payroll_api' },
    ])
    expect((await index.searchSymbols('PAYROLL_API.settle_over')).map(s => s.path)).toEqual(['hr/payroll_api.pkb', 'hr/payroll_api.pks'])
    expect((await index.searchSymbols('payroll_api')).slice(0, 2).map(s => s.half)).toEqual(['body', 'spec'])
  })

  it('finds a trigger by its table', async () => {
    write('hr/keep_history.trg', TRIGGER)
    write('hr/salary_grades.tab', 'CREATE TABLE hr.salary_grades (grade NUMBER);\n')
    for (let i = 0; i < 30; i++) write(`hr/report_${i}.prc`, `CREATE PROCEDURE report_${i} IS BEGIN SELECT grade INTO v FROM salary_grades; SELECT grade INTO v FROM salary_grades; END;\n/\n`)
    const index = open()
    for (const query of ['salary_grades', 'what happens when SALARY_GRADES change?', 'which trigger is on the salary grades']) {
      const { hits } = await index.search(query, { maxHits: 3 })
      expect(hits.map(h => h.path)).toContain('hr/keep_history.trg')
      expect(hits.find(h => h.path === 'hr/keep_history.trg')!.symbols).toEqual(['keep_history on salary_grades'])
    }
    expect(await index.searchSymbols('salary_grades')).toEqual([
      { name: 'salary_grades', kind: 'type', path: 'hr/salary_grades.tab', line: 1 },
      { name: 'keep_history', kind: 'trigger', path: 'hr/keep_history.trg', line: 1, of: 'salary_grades' },
    ])
  })

  it('leaves encoded code out as that, reports it, and takes a file again whose code became readable', async () => {
    write('hr/secret_api.pks', 'CREATE OR REPLACE PACKAGE hr.secret_api AS\n  PROCEDURE calc;\nEND;\n/\n')
    write('hr/secret_api.plb', ENCODED)
    write('hr/open_api.plb', 'CREATE OR REPLACE PACKAGE BODY hr.open_api AS\n  PROCEDURE calc IS BEGIN NULL; END;\nEND;\n/\n')
    const tracked = ['hr/secret_api.pks', 'hr/secret_api.plb', 'hr/open_api.plb'].map(path => ({ path, size: 100 }))
    const index = open({ tracked: true })
    await index.ensureReady()
    expect(index.status().fileCount).toBe(2)
    expect(await index.leftOut(tracked)).toEqual({ files: 1, groups: [{ reason: 'generated', label: 'wrapped', files: 1 }] })
    expect(index.contentReport(tracked, 10)).toEqual({ report: { generated: ['hr/secret_api.plb'] }, cut: false })
    expect((await index.search('quixotic')).hits).toEqual([])
    expect((await index.search('secret')).hits.map(h => h.path)).toEqual(['hr/secret_api.pks'])

    // counting the folder does not make it readable
    index.setCodeRules({ choices: [{ folder: 'hr', choice: 'count' }] })
    await index.refresh()
    expect(index.status().fileCount).toBe(2)

    write('hr/secret_api.plb', 'CREATE OR REPLACE PACKAGE BODY hr.secret_api AS\n  PROCEDURE calc IS BEGIN NULL; END;\nEND;\n/\n')
    await index.refresh()
    expect(await index.leftOut(tracked)).toEqual({ files: 0, groups: [] })
    expect((await index.search('secret')).hits.map(h => h.path).sort()).toEqual(['hr/secret_api.pks', 'hr/secret_api.plb'])
  })

  it('searches the readable half beside an encoded one and never shows the encoded lines', async () => {
    write('hr/secret_api.pck', `CREATE OR REPLACE PACKAGE hr.secret_api AS\n  PROCEDURE settle_it;\nEND;\n/\n${ENCODED}`)
    const index = open()
    const { hits } = await index.search('settle_it')
    expect(hits).toHaveLength(1)
    expect(hits[0]!.text).toContain(ENCODED_NOTE)
    expect(hits[0]!.text).not.toContain('abcd')
    expect((await index.search('quixotic')).hits).toEqual([])
  })

  it('names the nearest other half: of the same schema, in the same file, in the nearest folder; several when equally near', async () => {
    const spec = (name: string) => `CREATE PACKAGE ${name} AS\n  c_mark CONSTANT NUMBER := 1;\nEND;\n/\n`
    const body = (name: string) => `CREATE PACKAGE BODY ${name} AS\n  v_mark NUMBER;\nEND;\n/\n`
    write('hr/pay.pks', spec('hr.pay'))
    write('all/pay_hr.pkb', body('HR."PAY"'))
    write('hr/pay_fin.pkb', body('fin.pay'))
    write('one/both.pck', `${spec('both')}${'\n'.repeat(100)}${body('both')}`)
    write('one/small.pck', `${spec('small')}${body('small')}`)
    write('other/both.pkb', body('both'))
    write('app/v1/spec/tax.pks', spec('tax'))
    write('app/v1/body/tax.pkb', body('tax'))
    write('app/v2/body/tax.pkb', body('tax'))
    write('lib/rate.pks', spec('rate'))
    write('x/rate.pkb', body('rate'))
    write('y/rate.pkb', body('rate'))
    write('types/addr.tps', 'CREATE TYPE pay AS OBJECT (a NUMBER);\n/\n')
    const index = open()
    const related = async (query: string, path: string) => (await index.search(query, { maxHits: 20 })).hits.filter(h => h.path === path).flatMap(h => h.related ?? []).map(r => `${r.half} ${r.path}:${r.line}`)
    expect(await related('pay', 'hr/pay.pks')).toEqual(['body all/pay_hr.pkb:1'])
    expect(await related('pay', 'hr/pay_fin.pkb')).toEqual([])
    expect(await related('both', 'one/both.pck')).toEqual(['body one/both.pck:105', 'spec one/both.pck:1'])
    expect(await related('small', 'one/small.pck')).toEqual([])
    expect(await related('tax', 'app/v1/spec/tax.pks')).toEqual(['body app/v1/body/tax.pkb:1'])
    expect(await related('rate', 'lib/rate.pks')).toEqual(['body x/rate.pkb:1', 'body y/rate.pkb:1'])
    expect(await related('pay', 'types/addr.tps')).toEqual([])
    // a deleted file is no other half
    rmSync(join(root, 'x/rate.pkb'))
    await index.applyChanges(['x/rate.pkb'])
    expect(await related('rate', 'lib/rate.pks')).toEqual(['body y/rate.pkb:1'])
  })

  it('a unit after a package is not taken for a part of it', async () => {
    write('hr/mixed.ddl', `CREATE PACKAGE tools AS\n${'  c NUMBER;\n'.repeat(15)}END;\n/\nCREATE PROCEDURE lonely_one IS\n${'  v NUMBER;\n'.repeat(15)}BEGIN NULL; END;\n/\n`)
    write('hr/tools.pkb', 'CREATE PACKAGE BODY tools AS\nEND;\n/\n')
    const { hits } = await open().search('lonely_one')
    expect(hits[0]).toMatchObject({ path: 'hr/mixed.ddl', symbols: ['lonely_one'] })
    expect(hits[0]!.related).toBeUndefined()
  })

  it('answers the same from the kept copy after a restart, and reads an older copy’s files again', async () => {
    write('hr/payroll_api.pkb', bigBody(600).text)
    write('hr/payroll_api.pks', SPEC)
    write('hr/keep_history.trg', TRIGGER)
    write('hr/secret_api.plb', ENCODED)
    const first = open({ cacheDir })
    const [one, table] = [await first.search('settle_overtime'), await first.searchSymbols('salary_grades')]
    await first.save()
    const second = open({ cacheDir })
    expect(await second.search('settle_overtime')).toEqual(one)
    expect(await second.searchSymbols('salary_grades')).toEqual(table)
    expect(second.filesRead).toBe(0)

    const file = join(cacheDir, indexCacheFileName(root))
    expect(existsSync(file)).toBe(true)
    const [header, ...files] = readFileSync(file, 'utf8').split('\n')
    writeFileSync(file, [JSON.stringify({ ...JSON.parse(header!), version: 2 }), ...files].join('\n'))
    const third = open({ cacheDir })
    expect(await third.search('settle_overtime')).toEqual(one)
    expect(third.filesRead).toBe(4)
  })
})

describe('.sql files', () => {
  it('are found as before: the same places, names and scores', async () => {
    write('db/001_shop.sql', `CREATE TABLE shop.orders (\n  id bigint PRIMARY KEY\n);\n${'-- a note\n'.repeat(20)}CREATE FUNCTION shop.touch_orders() RETURNS trigger LANGUAGE plpgsql AS $$\nBEGIN\n  RETURN NEW;\nEND $$;\n${'-- a note\n'.repeat(20)}CREATE TRIGGER orders_touch BEFORE UPDATE ON shop.orders FOR EACH ROW EXECUTE FUNCTION shop.touch_orders();\n`)
    write('db/002_items.sql', 'create table items (order_id bigint);\ncreate unique index items_order on items (order_id);\n')
    const { hits } = await open().search('touch_orders on orders')
    // taken from the index of 22 December 2026, before this change
    expect(hits.map(({ text: _text, symbolLines: _lines, ...h }) => h)).toMatchInlineSnapshot(`
      [
        {
          "endLine": 23,
          "path": "db/001_shop.sql",
          "score": 0.11,
          "startLine": 1,
          "symbols": [
            "shop.orders",
          ],
        },
        {
          "endLine": 48,
          "path": "db/001_shop.sql",
          "score": 4.17,
          "startLine": 24,
          "symbols": [
            "shop.touch_orders",
          ],
        },
        {
          "endLine": 2,
          "path": "db/002_items.sql",
          "score": 0.19,
          "startLine": 1,
          "symbols": [
            "items",
          ],
        },
      ]
    `)
  })
})
