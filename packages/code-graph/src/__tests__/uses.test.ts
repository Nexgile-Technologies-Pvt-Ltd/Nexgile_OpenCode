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
import { LEDGER_SYSTEM } from './ledger-system.ts'
import { PAYROLL_SYSTEM } from './payroll-system.ts'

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
    for (const [path, text] of Object.entries(PAYROLL_SYSTEM)) {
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

  it('a procedure of a job that is not here is named as the job writes it', async () => {
    const [procedure] = await uses({ symbol: 'ELSEWHER' })
    expect(procedure!.target).toEqual({ match: '=ELSEWHER', name: 'ELSEWHER', what: 'undeclared', file: null, line: null, in: null, places: 1 })
    expect(lines(procedure!)).toEqual(['1 runs step SENDJOB.SEND jobs/SENDJOB.jcl:2'])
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

describe.skipIf(!hasNode)('the data files of batch jobs', () => {
  let dir: string
  let root: string
  let store: string
  const uses = async (...questions: UsesArguments[]) => (await ask(store, root, questions.map(question => ['uses', { ...question }]))).map(text => JSON.parse(text) as UsesOfThing)
  const lines = (answer: UsesOfThing) => answer.rows.map(row => `${row.steps} ${row.how} ${row.what} ${row.in ? `${row.in}.` : ''}${row.name} ${row.file}:${row.line}${row.through ? ` through ${row.through}` : ''}`).sort()

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-files-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(LEDGER_SYSTEM)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('one file is one thing, whichever jobs name it, and what is done with it the programs say, not the DISP', async () => {
    const [file] = await uses({ symbol: 'PROD.LEDGER.KSDS' })
    expect(file!.target).toEqual({ match: 'jobs/CLOSE.jcl:4', name: 'PROD.LEDGER.KSDS', what: 'data_set', file: 'jobs/CLOSE.jcl', line: 4, in: null, places: 3 })
    expect(file!.matchesTotal).toBe(1)
    expect(lines(file!)).toEqual([
      // OLD says that nobody else may have it, and the program only reads
      '1 reads program CLOSING cobol/CLOSING.cbl:17',
      '1 reads step CLOSE.S1 jobs/CLOSE.jcl:4',
      '1 reads step COPY.S2 jobs/COPY.jcl:9',
      // the program that the job starts opens nothing itself: it calls the one that does
      '1 writes program WRITER cobol/WRITER.cbl:15',
      '1 writes step COPY.S1 jobs/COPY.jcl:4',
      '1 writes step POST.S1 jobs/POST.jcl:3',
      '2 calls paragraph POSTING.A-PARA cobol/POSTING.cbl:5 through WRITER',
    ])
  }, 60_000)

  it('is found by the name that the programs know it by', async () => {
    const [card, chosen, old, sorted] = await uses({ symbol: 'ledger' }, { symbol: 'LEDGER', match: 'jobs/CLOSE.jcl:4' }, { symbol: 'LEDGER', match: 'jobs/POST.jcl:3' }, { symbol: 'SORTIN' })
    expect(card!.matches.map(({ name, what, places, uses: direct }) => [name, what, places, direct])).toEqual([['PROD.LEDGER.KSDS', 'data_set', 3, 6], ['LEDGER', 'job', 1, 0]])
    expect(chosen).toMatchObject({ name: 'LEDGER', target: { name: 'PROD.LEDGER.KSDS' }, matchesTotal: 2 })
    // an address from when each job's was a thing of its own
    expect(old!.target?.match).toBe('jobs/CLOSE.jcl:4')
    // every sort has one of these: it tells nothing of the file
    expect(sorted).toMatchObject({ target: null, matches: [] })
  }, 60_000)

  it('a job is used by nothing that it runs, and its own work file is its own', async () => {
    const [job, work] = await uses({ symbol: 'POST' }, { symbol: '&&WORK' })
    expect(job).toMatchObject({ target: { what: 'job' }, rows: [] })
    expect(work!.matches.map(thing => [thing.in, thing.places])).toEqual([['COPY', 1], ['POST', 1]])
  }, 60_000)

  it('a file of the online programs is one thing too', async () => {
    const [file] = await uses({ symbol: 'CUSTDAT' })
    expect(file!.target).toMatchObject({ what: 'data_set', places: 2, in: null })
    expect(lines(file!)).toEqual(['1 reads paragraph SHOWCUST.A-PARA cobol/SHOWCUST.cbl:5', '1 writes paragraph EDITCUST.A-PARA cobol/EDITCUST.cbl:5'])
  }, 60_000)

  it('of a hidden program nothing is said, and the DISP counts again', async () => {
    const files = JSON.parse((await ask(store, root, [['files', {}]]))[0]!) as string[]
    const [file] = await uses({ symbol: 'PROD.LEDGER.KSDS', steps: 1, hidden: [files.indexOf('cobol/WRITER.cbl'), files.indexOf('jobs/COPY.jcl')] })
    expect(lines(file!)).toEqual(['1 reads program CLOSING cobol/CLOSING.cbl:17', '1 reads step CLOSE.S1 jobs/CLOSE.jcl:4', '1 reads step POST.S1 jobs/POST.jcl:3'])
  }, 60_000)

  it('reads SELECT and OPEN in the ways that COBOL is written', async () => {
    const { openedIn } = await import('../../host/data-files.cjs') as { openedIn(text: string): Array<{ card: string; how: { reads: boolean; writes: boolean }; line: number }> }
    const said = (text: string) => openedIn(text).map(({ card, how, line }) => `${card} ${how.reads ? 'r' : ''}${how.writes ? 'w' : ''} ${line}`)
    // the numbers of the cards, a comment, a card behind a class, several files after one word, and a name behind column 72
    const fixed = ['000100 IDENTIFICATION DIVISION.', '000200 FILE-CONTROL.', '000300     SELECT OPTIONAL PAY-IN ASSIGN TO UT-S-PAYIN', '000400            FILE STATUS IS ST.', "000500     SELECT PAY-OUT ASSIGN 'PAYOUT'.", '000600     SELECT PAY-LOG ASSIGN TO EXTERNAL PAYLOG.',
      '000700     SELECT PAY-ANY ASSIGN USING WS-NAME.', '000800     SELECT WORK ASSIGN TO SORTWK.', '000900 DATA DIVISION.', '001000 PROCEDURE DIVISION.', '001100*    OPEN OUTPUT PAY-IN.', '001200     OPEN INPUT PAY-IN OUTPUT PAY-OUT WITH NO REWIND', '001300          PAY-LOG PAY-ANY',
      "001400     DISPLAY 'OPEN OUTPUT' PAY-IN", `001500     ${'OPEN EXTEND PAY-LOG'.padEnd(61)}PAY-IN`, '001600     SORT WORK ON ASCENDING KEY K USING PAY-OUT', '001700          GIVING PAY-IN', '001800     CLOSE PAY-LOG.'].join('\n')
    expect(said(fixed)).toEqual(['payin r 12', 'payout w 12', 'paylog w 13', 'paylog w 15', 'payout r 16', 'payin w 17'])
    expect(said('IDENTIFICATION DIVISION.\nFILE-CONTROL.\n  SELECT A-FILE ASSIGN TO "data/ledger".\nPROCEDURE DIVISION.\nMAIN.\n  OPEN I-O A-FILE *> OUTPUT\n  .\n')).toEqual(['ledger rw 6'])
    expect(said('no program at all, OPEN INPUT X')).toEqual([])
    // A READ that follows without a full stop is the next statement (#1121: its file counted as written); in SHARING it belongs to the OPEN
    const files = 'IDENTIFICATION DIVISION.\nFILE-CONTROL.\n  SELECT IN-FILE ASSIGN TO TARIFF.\n  SELECT OUT-FILE ASSIGN TO BILLS.\nPROCEDURE DIVISION.\nMAIN.\n'
    expect(said(`${files}  OPEN INPUT IN-FILE\n  OPEN OUTPUT OUT-FILE\n  READ IN-FILE\n  GOBACK.\n`)).toEqual(['tariff r 7', 'bills w 8'])
    expect(said(`${files}  OPEN INPUT IN-FILE SHARING WITH READ ONLY OUTPUT OUT-FILE.\n`)).toEqual(['tariff r 7', 'bills w 7'])
  })
})

it('knows tests by their names and folders, and nothing else', async () => {
  const { isTest } = await import('../../host/uses.cjs') as { isTest(file: string): boolean }
  for (const file of ['a/__tests__/x.ts', 'src/pay.test.ts', 'src/pay.spec.ts', 'spec/pay_spec.rb', 'tests/test_pay.py', 'src/test/java/Pay.java', 'src/PayTest.java', 'src/PayIT.java', 'Payroll.Tests/Pay.cs', 'PayrollTests/Pay.cs', 'db/ut_pay.pkb', 'pay.integration.ts', 'e2e/pay.ts', 'pkg/pay_test.go']) expect({ file, test: isTest(file) }).toEqual({ file, test: true })
  for (const file of ['src/specs/pay.ts', 'CREDIT.cbl', 'db/AUDIT.sql', 'src/latest.ts', 'src/contest/entry.ts', 'src/Attest.java', 'openapi-spec.yaml', 'sap-integration.ts', 'src/protest.py']) expect({ file, test: isTest(file) }).toEqual({ file, test: false })
})
