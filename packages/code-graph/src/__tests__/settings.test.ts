/** Tables that look like settings (`../host/settings.cjs`, DBR-2), from graphs that the packed engine built of made-up systems. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { SettingTables } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'
import { SHOP_SYSTEM, SHOP_TABLES } from './shop-system.ts'

const OTHER: Record<string, string> = {
  // No file makes it: a program reads it, and names it like settings
  'cobol/LIMCHK.cbl': [
    '       IDENTIFICATION DIVISION.', '       PROGRAM-ID. LIMCHK.', '       DATA DIVISION.', '       WORKING-STORAGE SECTION.', '       01 WS-MAX PIC 9(9).', '       PROCEDURE DIVISION.', '       READ-LIMIT.',
    '           EXEC SQL', '             SELECT MAX_AMOUNT INTO :WS-MAX FROM BANK.T_LIMITS', '           END-EXEC.', '           GOBACK.', '',
  ].join('\n'),
  // An administrator changes these in the program: still settings, by name and columns
  'db/app.sql': 'CREATE TABLE app_parameters (\n  param_name VARCHAR2(50),\n  param_value VARCHAR2(200)\n);\nCREATE TABLE visits (\n  id NUMBER,\n  page VARCHAR2(200)\n);\n',
  'db/app_api.pkb': `CREATE OR REPLACE PACKAGE BODY app_api AS
  PROCEDURE change(p_name VARCHAR2, p_value VARCHAR2) IS
  BEGIN
    UPDATE app_parameters SET param_value = p_value WHERE param_name = p_name;
    INSERT INTO visits (page) VALUES (p_name);
  END;
  FUNCTION get(p_name VARCHAR2) RETURN VARCHAR2 IS
    v VARCHAR2(200);
  BEGIN
    SELECT param_value INTO v FROM app_parameters WHERE param_name = p_name;
    SELECT page INTO v FROM visits;
    RETURN v;
  END;
END app_api;
/
`,
}

/** What programs ask the database about itself, in the ways of Db2 and Oracle; and a table of the company that is called like one. */
const OF_THE_DATABASE: Record<string, string> = {
  'cobol/PRIME.cbl': [
    '       IDENTIFICATION DIVISION.', '       PROGRAM-ID. PRIME.', '       DATA DIVISION.', '       WORKING-STORAGE SECTION.', '       01 WS-ONE PIC 9.', '       PROCEDURE DIVISION.', '       PRIMING-QUERY.',
    '           EXEC SQL', '             SELECT 1 INTO :WS-ONE FROM SYSIBM.SYSDUMMY1', '           END-EXEC.', '           GOBACK.', '',
  ].join('\n'),
  'db/users.sql': 'CREATE TABLE sysusers (\n  code VARCHAR2(10),\n  value VARCHAR2(20)\n);\n',
  'db/api.pkb': `CREATE OR REPLACE PACKAGE BODY api AS
  FUNCTION today RETURN DATE IS
    v DATE;
    n NUMBER;
  BEGIN
    SELECT SYSDATE INTO v FROM dual;
    SELECT COUNT(*) INTO n FROM user_tab_columns WHERE table_name = 'T_FEES';
    SELECT COUNT(*) INTO n FROM information_schema.columns;
    SELECT COUNT(*) INTO n FROM all_directories WHERE directory_name = 'IMPORT_DIR';
    SELECT COUNT(*) INTO n FROM all_nested_tables WHERE parent_table_name = 'T_FEES';
    SELECT COUNT(*) INTO n FROM all_registry_banners WHERE banner LIKE 'JServer%';
    SELECT COUNT(*) INTO n FROM nls_session_parameters WHERE parameter = 'NLS_DATE_FORMAT';
    SELECT COUNT(*) INTO n FROM dba_profiles WHERE limit = 'UNLIMITED';
    SELECT value INTO n FROM v$parameter WHERE name = 'processes';
    SELECT value INTO n FROM sysusers WHERE code = 'A';
    SELECT fee INTO n FROM user_fees;
    SELECT max_days INTO n FROM user_directories WHERE code = 'A';
    RETURN v;
  END;
END api;
/
`,
}

describe.skipIf(!hasNode)('tables that look like settings', () => {
  let dir: string
  const settings = async (name: string, hidden: number[] = []) => JSON.parse((await ask(join(dir, `${name}-store`), join(dir, name), [['settings', { hidden }]]))[0]!) as SettingTables
  const files = async (name: string) => JSON.parse((await ask(join(dir, `${name}-store`), join(dir, name), [['files', {}]]))[0]!) as string[]

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-settings-')))
    for (const [name, system] of [['shop', SHOP_SYSTEM], ['other', OTHER], ['database', OF_THE_DATABASE]] as const) {
      for (const [path, text] of Object.entries(system)) {
        mkdirSync(dirname(join(dir, name, path)), { recursive: true })
        writeFileSync(join(dir, name, path), text)
      }
      expect(build({ root: join(dir, name), store: join(dir, `${name}-store`) }).last.type).toBe('done')
    }
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('of the 30 tables of the shop, the two that hold limits and rates', async () => {
    const answer = await settings('shop')
    expect(SHOP_TABLES).toBe(30)
    expect(answer.tables).toBe(30)
    expect(answer.more).toBe(0)
    expect(answer.candidates).toEqual([
      {
        name: 't_limits', why: ['never_written', 'name', 'columns'], file: 'db/tables.sql', line: expect.any(Number), columns: ['customer_type', 'country', 'max_amount', 'valid_from'],
        readers: 1, readBy: [{ name: 'MAY_ORDER', file: 'db/order_check.pkb', line: 6 }],
      },
      {
        name: 't_shipping_rates', why: ['never_written', 'name'], file: 'db/tables.sql', line: expect.any(Number), columns: ['zone', 'weight_class', 'fee'],
        readers: 1, readBy: [{ name: 'SHIPPING', file: 'db/order_check.pkb', line: 13 }],
      },
    ])
    // Nothing of what the code or the scripts say
    expect(JSON.stringify(answer)).not.toMatch(/SELECT|5000|VARCHAR2/)
  }, 60_000)

  it('one that no file makes, and one that the program itself changes', async () => {
    const { candidates, tables } = await settings('other')
    expect(tables).toBe(3)
    expect(candidates.map(c => [c.name, c.why.join(' '), c.file, c.columns.length])).toEqual([
      ['BANK.T_LIMITS', 'never_written name', null, 0],
      ['app_parameters', 'name columns', 'db/app.sql', 2],
    ])
    expect(candidates[0]!.readBy).toEqual([{ name: 'READ-LIMIT', file: 'cobol/LIMCHK.cbl', line: expect.any(Number) }])
  }, 60_000)

  it('hidden files are not there: neither the table they make nor the code that reads it', async () => {
    const at = async (name: string, file: string) => [(await files(name)).indexOf(file)]
    // Name and columns still say it of one that nothing reads any more
    expect((await settings('shop', await at('shop', 'db/order_check.pkb'))).candidates).toEqual([expect.objectContaining({ name: 't_limits', why: ['name', 'columns'], readers: 0, readBy: [] })])
    const noTables = await settings('shop', await at('shop', 'db/tables.sql'))
    expect(noTables.candidates.every(c => c.file === null && c.columns.length === 0)).toBe(true)
    expect((await settings('other', await at('other', 'cobol/LIMCHK.cbl'))).candidates.map(c => c.name)).toEqual(['app_parameters'])
  }, 60_000)

  it('none of the database itself: its dummy table and its catalogue', async () => {
    const { candidates, tables } = await settings('database')
    expect(candidates.map(c => c.name).sort()).toEqual(['USER_DIRECTORIES', 'USER_FEES', 'sysusers'])
    expect(tables).toBe(3)
  }, 60_000)
})
