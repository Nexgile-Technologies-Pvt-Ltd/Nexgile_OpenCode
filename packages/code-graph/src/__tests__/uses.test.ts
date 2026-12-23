/**
 * What uses a table, a routine or a program, as data for people (`../host/uses.cjs`), from graphs that the packed engine
 * built of a small system: Oracle tables and packages, COBOL programs, a job that runs them, a script and some TypeScript.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { UsesArguments, UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const cobol = (...lines: string[]) => lines.map(line => `       ${line}\n`).join('')

const FILES: Record<string, string> = {
  'db/tables.sql': `CREATE TABLE hr.employees (id NUMBER PRIMARY KEY, name VARCHAR2(80), salary NUMBER);
CREATE TABLE salary_log (id NUMBER, old_salary NUMBER);
CREATE VIEW well_paid AS SELECT id, salary FROM hr.employees WHERE salary > 1000;
`,
  'db/check_salary.trg.sql': `CREATE OR REPLACE TRIGGER check_salary BEFORE UPDATE ON hr.employees FOR EACH ROW
BEGIN
  IF :new.salary > 9000 THEN raise_application_error(-20001, 'too much'); END IF;
END;
/
`,
  'db/payroll_api.pks': `CREATE OR REPLACE PACKAGE payroll_api AS
  PROCEDURE raise_salary(p_id NUMBER);
  FUNCTION pay_of(p_id NUMBER) RETURN NUMBER;
  PROCEDURE yearly;
  PROCEDURE rename(p_id NUMBER);
END payroll_api;
/
`,
  'db/payroll_api.pkb': `CREATE OR REPLACE PACKAGE BODY payroll_api AS
  PROCEDURE raise_salary(p_id NUMBER) IS
  BEGIN
    INSERT INTO salary_log VALUES (p_id, 1);
    UPDATE hr.employees
       SET salary = salary + 1 WHERE id = p_id;
  END;
  FUNCTION pay_of(p_id NUMBER) RETURN NUMBER IS n NUMBER;
  BEGIN
    SELECT salary INTO n FROM hr.employees WHERE id = p_id;
    RETURN n;
  END;
  PROCEDURE yearly IS
  BEGIN
    raise_salary(pay_of(1));
  END;
  PROCEDURE rename(p_id NUMBER) IS
  BEGIN
    UPDATE hr.employees SET name = 'x' WHERE id = p_id;
  END;
END payroll_api;
/
`,
  'reports/report_api.pkb': `CREATE OR REPLACE PACKAGE BODY report_api AS
  PROCEDURE yearly IS n NUMBER;
  BEGIN
    n := payroll_api.pay_of(2);
    DELETE FROM archive.old_pay;
  END;
END report_api;
/
`,
  'reports/nightly.sql': 'exec payroll_api.yearly;\n',
  'cobol/PAYROLL.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. PAYROLL.', 'DATA DIVISION.', 'WORKING-STORAGE SECTION.', '01 WS-SALARY PIC 9(9).', 'PROCEDURE DIVISION.', 'MAIN-PARA.',
    '    CALL "TAXCALC".', '    STOP RUN.'),
  'cobol/TAXCALC.cbl': cobol('IDENTIFICATION DIVISION.', 'PROGRAM-ID. TAXCALC.', 'DATA DIVISION.', 'WORKING-STORAGE SECTION.', '01 WS-SALARY PIC 9(9).', 'PROCEDURE DIVISION.', 'MAIN-PARA.',
    '    PERFORM READ-EMP.', '    STOP RUN.', 'READ-EMP.', '    EXEC SQL', '      SELECT COUNT(*) INTO :WS-SALARY', '        FROM EMPLOYEES', '    END-EXEC.'),
  'jobs/PAYJOB.jcl': ["//PAYJOB   JOB (ACCT),'PAY',CLASS=A", '//STEP010  EXEC PGM=PAYROLL', '//STEP020  EXEC PGM=TAXCALC', '//OUTFILE  DD DSN=PROD.PAY.OUTPUT,DISP=(NEW,CATLG)', '//STEP030  EXEC PGM=IEFBR14', '//INFILE   DD DSN=PROD.PAY.OUTPUT,DISP=SHR', ''].join('\n'),
  'web/pay.ts': `export function payOf(id: number): number {
  return id
}
export class PayService {
  pay(id: number) { return payOf(id) }
}
`,
  'web/page.ts': `import { payOf, PayService } from './pay'
export type Unused = typeof payOf
export function page() { return new PayService().pay(1) }
`,
  'web/__tests__/pay.test.ts': "import { payOf } from '../pay'\ntest('pay', () => { expect(payOf(1)).toBe(1) })\n",
}

describe.skipIf(!hasNode)('what uses a thing', () => {
  let dir: string
  let root: string
  let store: string
  const uses = async (...questions: UsesArguments[]) => (await ask(store, root, questions.map(question => ['uses', { ...question }]))).map(text => JSON.parse(text) as UsesOfThing)
  /** `steps how what name file:line through`, without what says nothing. */
  const lines = (answer: UsesOfThing) => answer.rows.map(row => `${row.steps} ${row.how} ${row.what} ${row.in ? `${row.in}.` : ''}${row.name} ${row.file}:${row.line}${row.through ? ` through ${row.through}` : ''}`).sort()

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-uses-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('a table: its readers, its writers, what calls those, and the job steps that run them', async () => {
    const [table] = await uses({ symbol: 'employees' })
    expect(table!.target).toEqual({ match: 'db/tables.sql:1', name: 'employees', what: 'table', file: 'db/tables.sql', line: 1, in: null, places: 1 })
    expect(lines(table!)).toEqual([
      '1 reads function PAYROLL_API.PAY_OF db/payroll_api.pkb:10',
      '1 reads paragraph TAXCALC.READ-EMP cobol/TAXCALC.cbl:13',
      '1 uses trigger CHECK_SALARY db/check_salary.trg.sql:1',
      '1 uses view well_paid db/tables.sql:3',
      '1 writes procedure PAYROLL_API.RAISE_SALARY db/payroll_api.pkb:5',
      '1 writes procedure PAYROLL_API.RENAME db/payroll_api.pkb:19',
      '2 calls paragraph PAYROLL.MAIN-PARA cobol/PAYROLL.cbl:8 through TAXCALC',
      '2 calls paragraph TAXCALC.MAIN-PARA cobol/TAXCALC.cbl:8 through READ-EMP',
      '2 calls procedure PAYROLL_API.YEARLY db/payroll_api.pkb:15 through PAY_OF',
      '2 calls procedure REPORT_API.YEARLY reports/report_api.pkb:4 through PAY_OF',
      '2 runs step PAYJOB.STEP020 jobs/PAYJOB.jcl:3 through TAXCALC',
      '3 runs step PAYJOB.STEP010 jobs/PAYJOB.jcl:2 through PAYROLL',
    ])
    // Names, files and lines: nothing of what the code says
    const text = JSON.stringify(table)
    for (const source of ['SELECT', 'UPDATE', 'NUMBER', 'VARCHAR2', ':new', 'COUNT']) expect(text).not.toContain(source)
  }, 60_000)

  it('goes as far as asked, and answers only code that names the thing for one step', async () => {
    const [one, two] = await uses({ symbol: 'employees', steps: 1 }, { symbol: 'employees', steps: 2 })
    expect([...new Set(one!.rows.map(row => row.steps))]).toEqual([1])
    expect(one!.rows).toHaveLength(6)
    expect(two!.rows).toHaveLength(11)
  }, 60_000)

  it('a name that two routines have asks which one, and takes the answer', async () => {
    const [two, , first, second, moved, longer] = await uses(
      { symbol: 'yearly' }, { symbol: 'yearly', match: 'nothing.sql:1' }, { symbol: 'yearly', match: 'db/payroll_api.pkb:13' }, { symbol: 'yearly', match: 'reports/report_api.pkb:2' },
      { symbol: 'yearly', match: 'reports/report_api.pkb:99' }, { symbol: 'payroll_api.yearly' })
    expect(two!.target).toBeNull()
    expect(two!.rows).toEqual([])
    // The package's specification and its body are one thing; a script that writes the whole name counts
    expect(two!.matches).toEqual([
      { match: 'db/payroll_api.pkb:13', name: 'YEARLY', what: 'procedure', file: 'db/payroll_api.pkb', line: 13, in: 'PAYROLL_API', places: 2, uses: 1 },
      { match: 'reports/report_api.pkb:2', name: 'YEARLY', what: 'procedure', file: 'reports/report_api.pkb', line: 2, in: 'REPORT_API', places: 1, uses: 0 },
    ])
    expect(lines(first!)).toEqual(['1 calls file nightly.sql reports/nightly.sql:1'])
    expect(first!.matches).toHaveLength(2)
    expect(second).toMatchObject({ target: { in: 'REPORT_API' }, rows: [] })
    // A line that moved since still names the one thing of that file
    expect(moved!.target?.match).toBe('reports/report_api.pkb:2')
    expect(longer).toMatchObject({ target: { match: 'db/payroll_api.pkb:13' }, matchesTotal: 1 })
  }, 60_000)

  it('a column: its table\'s uses whose own lines name it, and how many do not', async () => {
    const [column, dotted, narrowed, none] = await uses({ symbol: 'salary', steps: 1 }, { symbol: 'employees.salary', steps: 1 }, { symbol: 'employees', column: 'NAME' }, { symbol: 'employees', column: 'birthday' })
    expect(column!.target?.name).toBe('employees')
    // SELECT COUNT(*) into WS-SALARY names a field of the program, not the column
    expect(column!.column).toEqual({ name: 'salary', without: 2, cut: false })
    expect(lines(column!)).toEqual([
      '1 reads function PAYROLL_API.PAY_OF db/payroll_api.pkb:10',
      '1 uses trigger CHECK_SALARY db/check_salary.trg.sql:3',
      '1 uses view well_paid db/tables.sql:3',
      '1 writes procedure PAYROLL_API.RAISE_SALARY db/payroll_api.pkb:6',
    ])
    expect(lines(dotted!)).toEqual(lines(column!))
    expect(lines(narrowed!)).toEqual(['1 writes procedure PAYROLL_API.RENAME db/payroll_api.pkb:19'])
    expect(none).toMatchObject({ rows: [], column: { name: 'birthday', without: 6 } })
  }, 60_000)

  it('a data file, a program that is not here, and a table that no file declares', async () => {
    const [file, program, table, column] = await uses({ symbol: 'PROD.PAY.OUTPUT' }, { symbol: 'iefbr14' }, { symbol: 'old_pay' }, { symbol: 'archive.old_pay.amount' })
    expect(file!.target?.what).toBe('data_set')
    expect(lines(file!)).toEqual(['1 reads step PAYJOB.STEP030 jobs/PAYJOB.jcl:6', '1 writes step PAYJOB.STEP020 jobs/PAYJOB.jcl:4'])
    expect(program!.target).toEqual({ match: '=IEFBR14', name: 'IEFBR14', what: 'undeclared', file: null, line: null, in: null, places: 1 })
    expect(lines(program!)).toEqual(['1 runs step PAYJOB.STEP030 jobs/PAYJOB.jcl:5'])
    expect(table!.target?.name).toBe('ARCHIVE.OLD_PAY')
    expect(lines(table!)).toEqual(['1 writes procedure REPORT_API.YEARLY reports/report_api.pkb:5'])
    expect(column!.column).toEqual({ name: 'amount', without: 1, cut: false })
  }, 60_000)

  it('code: a function, what calls it over a method, and its tests marked', async () => {
    const [fn] = await uses({ symbol: 'payOf' })
    expect(lines(fn!)).toEqual([
      '1 calls file pay.test.ts web/__tests__/pay.test.ts:2',
      '1 calls method PayService.pay web/pay.ts:5',
      '1 uses type Unused web/page.ts:2',
      '2 calls function page web/page.ts:3 through pay',
    ])
    expect(fn!.rows.filter(row => row.test).map(row => row.file)).toEqual(['web/__tests__/pay.test.ts'])
  }, 60_000)

  it('a name nothing has: names like it, or nothing', async () => {
    const [part, typo, none, blank] = await uses({ symbol: 'emplo' }, { symbol: 'emplyoees' }, { symbol: 'zzzzzz' }, { symbol: '  ' })
    expect(part!.similar.map(thing => thing.name)).toEqual(['employees'])
    expect(typo!.similar).toEqual([{ match: 'db/tables.sql:1', name: 'employees', what: 'table', file: 'db/tables.sql', line: 1, in: null, places: 1 }])
    expect(none).toMatchObject({ target: null, matches: [], similar: [], rows: [] })
    expect(blank).toMatchObject({ target: null, matches: [], similar: [], rows: [] })
  }, 60_000)

  it('what is in a hidden file is neither answered nor followed, nor told by a name', async () => {
    const files = JSON.parse((await ask(store, root, [['files', {}]]))[0]!) as string[]
    const hidden = ['db/payroll_api.pkb', 'db/payroll_api.pks', 'cobol/PAYROLL.cbl'].map(file => files.indexOf(file))
    const [table, routine, script] = await uses({ symbol: 'employees', hidden }, { symbol: 'raise_salary', hidden }, { symbol: 'pay_of', hidden })
    expect(JSON.stringify([table, routine, script])).not.toMatch(/PAYROLL_API|payroll_api|RAISE_SALARY|"PAYROLL"/)
    expect(lines(table!)).toEqual([
      '1 reads paragraph TAXCALC.READ-EMP cobol/TAXCALC.cbl:13',
      '1 uses trigger CHECK_SALARY db/check_salary.trg.sql:1',
      '1 uses view well_paid db/tables.sql:3',
      '2 calls paragraph TAXCALC.MAIN-PARA cobol/TAXCALC.cbl:8 through READ-EMP',
      '2 runs step PAYJOB.STEP020 jobs/PAYJOB.jcl:3 through TAXCALC',
    ])
    expect(routine).toMatchObject({ target: null, matches: [], similar: [] })
  }, 60_000)
})

it('knows tests by their names and folders, and nothing else', async () => {
  const { isTest } = await import('../../host/uses.cjs') as { isTest(file: string): boolean }
  for (const file of ['a/__tests__/x.ts', 'src/pay.test.ts', 'src/pay.spec.ts', 'spec/pay_spec.rb', 'tests/test_pay.py', 'src/test/java/Pay.java', 'src/PayTest.java', 'src/PayIT.java', 'Payroll.Tests/Pay.cs', 'PayrollTests/Pay.cs', 'db/ut_pay.pkb', 'pay.integration.ts', 'e2e/pay.ts', 'pkg/pay_test.go']) expect({ file, test: isTest(file) }).toEqual({ file, test: true })
  for (const file of ['src/specs/pay.ts', 'CREDIT.cbl', 'db/AUDIT.sql', 'src/latest.ts', 'src/contest/entry.ts', 'src/Attest.java', 'openapi-spec.yaml', 'sap-integration.ts', 'src/protest.py']) expect({ file, test: isTest(file) }).toEqual({ file, test: false })
})
