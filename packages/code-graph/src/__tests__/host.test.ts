/**
 * The packed engine through its helper process, as the app runs it: the package is the one engine.json describes, a
 * graph is built, updated and read, and a build ends itself at its limits without touching the finished graph. These
 * tests are what an engine update has to pass (scripts/vendor-code-graph.ts), so they use the engine's real answers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ENGINE, ENGINE_ID, hostFlags, nodeRunsEngine, readGraphManifest, removeAbandonedWork, WORK_FOLDER } from '../index.ts'
import { ask, build, hasNode, host } from './helpers.ts'

const PACKAGE = resolve(import.meta.dir, '..', '..')

describe('the packed engine', () => {
  it('is the file engine.json and package.json name', () => {
    const file = readFileSync(join(PACKAGE, ENGINE.file))
    expect(createHash('sha256').update(file).digest('hex')).toBe(ENGINE.sha256)
    expect(file.length).toBe(ENGINE.bytes)
    expect(readdirSync(join(PACKAGE, 'vendor')).filter(name => name.endsWith('.tgz'))).toEqual([ENGINE.file.replace('vendor/', '')])
    const manifest = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { optionalDependencies: Record<string, string> }
    expect(manifest.optionalDependencies[ENGINE.package]).toBe(`file:./${ENGINE.file}`)
  })
  it('is what bun.lock installs', () => {
    expect(readFileSync(resolve(PACKAGE, '..', '..', 'bun.lock'), 'utf8')).toContain(`${ENGINE.package}@./${ENGINE.file}`)
  })
  it('runs on Node 22.5 to 24', () => {
    expect(['v22.5.0', '22.23.5', 'v24.1.0'].every(nodeRunsEngine)).toBe(true)
    expect(['v22.4.9', 'v20.19.0', 'v25.0.0', ''].some(nodeRunsEngine)).toBe(false)
  })
})

describe.skipIf(!hasNode)('the helper process', () => {
  let dir: string
  let root: string
  let store: string

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-host-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'tax.ts'), 'export function taxRate(country: string): number {\n  return country === "NL" ? 21 : 19\n}\n')
    writeFileSync(join(root, 'src', 'invoice.ts'), 'import { taxRate } from "./tax"\n\nexport function invoiceTotal(net: number, country: string): number {\n  return net + (net * taxRate(country)) / 100\n}\n')
    writeFileSync(join(root, 'src', 'api.ts'), 'import { invoiceTotal } from "./invoice"\n\nexport function postInvoice(body: { net: number; country: string }) {\n  return { total: invoiceTotal(body.net, body.country) }\n}\n')
    writeFileSync(join(root, 'PAYROLL.cbl'), `${['IDENTIFICATION DIVISION.', 'PROGRAM-ID. PAYROLL.', 'PROCEDURE DIVISION.', 'MAIN-PARA.', '    PERFORM CALC-TAX.', '    STOP RUN.', 'CALC-TAX.', '    DISPLAY "TAX".'].map(line => `       ${line}`).join('\n')}\n`)
    spawnSync('git', ['init', '-q'], { cwd: root })
    spawnSync('git', ['add', '.'], { cwd: root })
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('builds a graph, answers the four questions from it and leaves the project as it was', async () => {
    const before = readdirSync(root)
    const { messages, last } = build({ root, store, commit: 'abc' })
    expect(messages[0]).toEqual({ type: 'started', mode: 'full' })
    expect(last).toMatchObject({ type: 'done', mode: 'full', changed: true, manifest: { files: 4, commit: 'abc', root } })
    expect(readdirSync(root)).toEqual(before)
    expect(readdirSync(store).sort()).toEqual([readGraphManifest(store)!.file, 'graph.json'].sort())

    const [explore, callers, callees, impact, unknown] = await ask(store, root, [
      ['nxgraph_explore', { query: 'postInvoice taxRate' }],
      ['nxgraph_callers', { symbol: 'taxRate' }],
      ['nxgraph_callees', { symbol: 'invoiceTotal' }],
      ['nxgraph_impact', { symbol: 'taxRate' }],
      ['nxgraph_callers', { symbol: 'noSuchThing' }],
    ])
    expect(explore).toContain('**`src/tax.ts`**')
    expect(explore).toContain('return country === "NL" ? 21 : 19')
    expect(callers).toContain('invoiceTotal')
    expect(callees).toContain('taxRate')
    expect(impact).toContain('postInvoice')
    expect(unknown).toContain('not found')
  }, 60_000)

  it('reads COBOL', async () => {
    const [callers] = await ask(store, root, [['nxgraph_callers', { symbol: 'CALC-TAX' }]])
    expect(callers).toContain('MAIN-PARA')
  }, 60_000)

  it('updates a copy of the graph with what changed, and publishes nothing when nothing did', async () => {
    const first = readGraphManifest(store)!
    expect(build({ root, store }).last).toMatchObject({ type: 'done', mode: 'update', changed: false })
    expect(readGraphManifest(store)!.file).toBe(first.file)
    appendFileSync(join(root, 'src', 'api.ts'), '\nexport function previewInvoice(net: number) {\n  return invoiceTotal(net, "NL")\n}\n')
    expect(build({ root, store }).last).toMatchObject({ type: 'done', mode: 'update', changed: true })
    expect(readGraphManifest(store)!.file).not.toBe(first.file)
    const [callers] = await ask(store, root, [['nxgraph_callers', { symbol: 'invoiceTotal' }]])
    expect(callers).toContain('previewInvoice')
  }, 60_000)

  it('reads source from the asker\'s own checkout and says which file differs from the graph', async () => {
    const view = join(dir, 'worktree')
    mkdirSync(join(view, 'src'), { recursive: true })
    for (const name of ['tax.ts', 'invoice.ts', 'api.ts']) writeFileSync(join(view, 'src', name), readFileSync(join(root, 'src', name)))
    writeFileSync(join(view, 'src', 'tax.ts'), 'export function taxRate(country: string): number {\n  return country === "NL" ? 9 : 7\n}\n')
    const [explore] = await ask(store, view, [['nxgraph_explore', { query: 'taxRate' }]])
    expect(explore).toContain('? 9 : 7')
    expect(explore).not.toContain('? 21 : 19')
    expect(explore).toContain('changed')
  }, 60_000)

  it('ends itself at its memory limit; the finished graph stays and the next build cleans up', () => {
    const before = readGraphManifest(store)
    const { last, status } = build({ root, store, force: true, maxRssMb: 60 })
    expect(last).toEqual({ type: 'failed', code: 'memory' })
    expect(status).not.toBe(0)
    expect(readGraphManifest(store)).toEqual(before)
    removeAbandonedWork(root)
    expect(existsSync(join(root, WORK_FOLDER))).toBe(false)
  }, 60_000)

  it('gives the comments of a file that say why, which no tool of the engine shows', async () => {
    const own = join(dir, 'comments')
    mkdirSync(own)
    writeFileSync(join(own, 'pay.sql'), '-- WHY: the contract of 2016 allows a week more\nCREATE TABLE terms (days NUMBER DEFAULT 37);\n-- plain words\n-- see RFC 4180 for the export\nCREATE TABLE exports (id NUMBER);\n')
    writeFileSync(join(own, 'other.ts'), '// TODO: later\nexport const a = 1\n')
    expect(build({ root: own, store: join(dir, 'comments-store') }).last).toMatchObject({ type: 'done' })
    const answers = await ask(join(dir, 'comments-store'), own, [['comments', { file: 'pay.sql' }], ['comments', { file: 'none.sql' }], ['comments', { file: "x' OR 1=1 --" }], ['comments', {}]])
    expect(JSON.parse(answers[0]!)).toEqual([
      { line: 1, marker: 'WHY', text: 'the contract of 2016 allows a week more' },
      { line: 3, marker: 'CITE', text: 'plain words see RFC 4180 for the export' },
    ])
    expect(answers.slice(1)).toEqual(['[]', '[]', '[]'])
  }, 60_000)

  it('refuses a repository with too many files before it reads them, and cleans up', () => {
    const { last } = build({ root, store: join(dir, 'other'), maxFiles: 3 })
    expect(last).toEqual({ type: 'failed', code: 'too_large', files: expect.any(Number) })
    // how many there are, for a machine that has memory for them later
    expect((last as { files: number }).files).toBeGreaterThan(3)
    expect(readGraphManifest(join(dir, 'other'))).toBeNull()
    expect(existsSync(join(root, WORK_FOLDER))).toBe(false)
  }, 60_000)

  it('starts again with one worker when the repository has more files than megabytes', () => {
    const large = join(dir, 'large')
    mkdirSync(large)
    for (let i = 0; i < 1_300; i++) writeFileSync(join(large, `part${i}.ts`), `export const part${i} = ${i}\n`)
    const env = { NXGRAPH_PARSE_WORKERS: '2', NXGRAPH_RESOLVE_WORKERS: '2' }
    const { messages, last } = build({ root: large, store: join(dir, 'large-store'), maxRssMb: 1_250, env })
    expect(last).toMatchObject({ type: 'done', mode: 'full', manifest: { files: 1_300 } })
    // The files were counted twice: the first time it stopped there
    const phases = messages.flatMap(message => (message.type === 'progress' ? [message.phase] : [])).filter((phase, index, all) => phase !== all[index - 1])
    expect(phases.filter(phase => phase === 'scanning')).toHaveLength(2)
    expect(existsSync(join(large, WORK_FOLDER))).toBe(false)
  }, 60_000)

  it('leaves a folder of that name alone when it is the project\'s own', () => {
    mkdirSync(join(root, WORK_FOLDER))
    writeFileSync(join(root, WORK_FOLDER, 'notes.txt'), 'mine')
    try {
      expect(build({ root, store }).last).toEqual({ type: 'failed', code: 'folder_in_use' })
      removeAbandonedWork(root)
      expect(readFileSync(join(root, WORK_FOLDER, 'notes.txt'), 'utf8')).toBe('mine')
    } finally {
      rmSync(join(root, WORK_FOLDER), { recursive: true })
    }
  }, 60_000)

  it('never indexes the home folder', () => {
    const run = spawnSync('node', [...hostFlags(512), host, 'build', JSON.stringify({ root: dir, store: join(dir, 'home-store'), engineId: ENGINE_ID })], { encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } })
    expect(run.stdout).toContain('"unsafe_folder"')
  }, 60_000)
})

describe.skipIf(!hasNode)('links that are no calls', () => {
  let dir: string
  let store: string
  let root: string

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-data-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    mkdirSync(root)
    writeFileSync(join(root, 'refunds.sql'), `CREATE TABLE refunds (id NUMBER PRIMARY KEY, status VARCHAR2(20));
CREATE OR REPLACE PACKAGE BODY refund_api AS
  PROCEDURE request_refund(p_order NUMBER) IS
  BEGIN
    INSERT INTO refunds (id, status) VALUES (p_order, 'NEW');
  END;
  FUNCTION open_refunds RETURN NUMBER IS
    n NUMBER;
  BEGIN
    SELECT COUNT(*) INTO n FROM refunds WHERE status = 'NEW';
    RETURN n;
  END;
  PROCEDURE nightly IS
  BEGIN
    request_refund(open_refunds);
  END;
END refund_api;
/
`)
    // EMPLOYEE is a table of the database that no file here declares, as is usual beside COBOL
    writeFileSync(join(root, 'PAYROLL.cbl'), `${['IDENTIFICATION DIVISION.', 'PROGRAM-ID. PAYROLL.', 'DATA DIVISION.', 'WORKING-STORAGE SECTION.', '01 WS-TOTAL PIC 9(9).', 'PROCEDURE DIVISION.', 'MAIN-PARA.', '    PERFORM READ-EMP.', '    STOP RUN.', 'READ-EMP.', '    EXEC SQL', '      SELECT SUM(SALARY) INTO :WS-TOTAL FROM EMPLOYEE', '    END-EXEC.'].map(line => `       ${line}`).join('\n')}\n`)
    writeFileSync(join(root, 'PAYJOB.jcl'), ["//PAYJOB   JOB (ACCT),'PAY',CLASS=A", '//STEP010  EXEC PGM=PAYROLL', '//OUTFILE  DD DSN=PROD.PAY.OUTPUT,DISP=(NEW,CATLG)', '//STEP020  EXEC PGM=IEFBR14', '//INFILE   DD DSN=PROD.PAY.OUTPUT,DISP=SHR', ''].join('\n'))
    expect(build({ root, store }).last?.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('answers what reads and writes a table or a data file, and what runs a program', async () => {
    const [table, file, program, narrowed] = await ask(store, root, [
      ['nxgraph_callers', { symbol: 'refunds' }],
      ['nxgraph_callers', { symbol: 'PROD.PAY.OUTPUT' }],
      ['nxgraph_callers', { symbol: 'PAYROLL' }],
      ['nxgraph_callers', { symbol: 'refunds', limit: 1, offset: 1 }],
    ])
    // Not "No callers found", which reads as "nothing uses it"
    expect(table).toStartWith('**What reads, writes or runs refunds (2 found)**')
    // with the package each of them is in
    expect(table).toContain('- OPEN_REFUNDS (method) - refunds.sql:10 — via reads, in REFUND_API')
    expect(table).toContain('- REQUEST_REFUND (method) - refunds.sql:5 — via writes, in REFUND_API')
    expect(file).toContain('- STEP010 (function) - PAYJOB.jcl:3 — via writes')
    expect(file).toContain('- STEP020 (function) - PAYJOB.jcl:5 — via reads')
    expect(program).toContain('- STEP010 (function) - PAYJOB.jcl:2 — via executes')
    expect(narrowed.match(/^- /gm)).toHaveLength(1)
    expect(narrowed).toContain('Showing 1 of 2, after the first 1')
  }, 60_000)

  it('answers what a step, a program or a package reads, writes or runs, from everything inside it', async () => {
    const [step, program, pack] = await ask(store, root, [
      ['nxgraph_callees', { symbol: 'STEP010' }],
      ['nxgraph_callees', { symbol: 'PAYROLL' }],
      ['nxgraph_callees', { symbol: 'REFUND_API' }],
    ])
    expect(step).toContain('- PAYROLL (module) - PAYROLL.cbl:1 — via executes')
    expect(step).toContain('- PROD.PAY.OUTPUT (dataset) - PAYJOB.jcl:3 — via writes')
    expect(program).toContain('- EMPLOYEE (not declared in this repository) - PAYROLL.cbl:12 — via reads, in READ-EMP')
    expect(pack).toContain('- refunds (struct) - refunds.sql:1 — via reads, in OPEN_REFUNDS')
  }, 60_000)

  it('answers a job with what its procedures run, in the order of its steps, and a procedure that is not here with the step that names it', async () => {
    const [jobs, jobStore] = [join(dir, 'jobs'), join(dir, 'jobs-store')]
    mkdirSync(jobs, { recursive: true })
    const program = (name: string) => ['IDENTIFICATION DIVISION.', `PROGRAM-ID. ${name}.`, 'PROCEDURE DIVISION.', 'A-MAIN.', '    GOBACK.', ''].map(line => `       ${line}`).join('\n')
    const files = {
      'NIGHT.jcl': "//NIGHT    JOB (ACCT),'NIGHT'\n//LOAD     EXEC PGM=ZLOAD\n//PRINT    EXEC STMTS\n//SEND     EXEC PROC=ELSEWHER\n",
      // the inner procedure names the outer one again: a circle is followed once
      'STMTS.jcl': '//STMTS    PROC\n//SORT     EXEC PROC=INNER\n//WRITE    EXEC PGM=BWRITE\n//         PEND\n',
      'INNER.jcl': '//INNER    PROC\n//LAST     EXEC PGM=AINNER\n//AGAIN    EXEC PROC=STMTS\n//         PEND\n',
      'ZLOAD.cbl': program('ZLOAD'),
      'BWRITE.cbl': program('BWRITE'),
      'AINNER.cbl': program('AINNER'),
    }
    for (const [name, text] of Object.entries(files)) writeFileSync(join(jobs, name), text)
    expect(build({ root: jobs, store: jobStore }).last?.type).toBe('done')
    const [job, procedure, missing] = await ask(jobStore, jobs, [
      ['nxgraph_callees', { symbol: 'NIGHT' }],
      ['nxgraph_callees', { symbol: 'STMTS' }],
      ['nxgraph_callers', { symbol: 'ELSEWHER' }],
    ])
    const rows = (answer: string | undefined) => answer!.split('\n').filter(line => line.startsWith('- ')).map(line => line.replace(/ - \S+ — via executes, in /, ' in '))
    expect(rows(job)).toEqual(['- ZLOAD (module) in LOAD', '- STMTS (module) in PRINT', '- ELSEWHER (not declared in this repository) in SEND', '- INNER (module) in SORT of STMTS', '- BWRITE (module) in WRITE of STMTS', '- AINNER (module) in LAST of INNER', '- STMTS (module) in AGAIN of INNER'])
    expect(rows(procedure).slice(0, 3)).toEqual(['- INNER (module) in SORT', '- BWRITE (module) in WRITE', '- AINNER (module) in LAST of INNER'])
    expect(rows(missing)).toEqual(['- SEND (function) in NIGHT'])
  }, 60_000)

  it('follows them in an impact and names them in an exploration', async () => {
    const [table, undeclared, explore] = await ask(store, root, [
      ['nxgraph_impact', { symbol: 'refunds' }],
      ['nxgraph_impact', { symbol: 'EMPLOYEE' }],
      ['nxgraph_explore', { query: 'which code writes refunds, and EMPLOYEE?' }],
    ])
    expect(table).toMatch(/REQUEST_REFUND .*\[writes/)
    // What calls the code that reads it
    expect(table).toContain('NIGHTLY')
    expect(undeclared).toContain('- READ-EMP (function) - PAYROLL.cbl:12 — via reads, in PAYROLL')
    expect(explore).toContain('INSERT INTO refunds')
    expect(explore).toContain('**What reads, writes or runs refunds (2 found)**')
    expect(explore).toContain('**What reads, writes or runs EMPLOYEE (1 found)**')
  }, 60_000)

  it('finds a name in another case and says how the code spells it', async () => {
    const [table, qualified, undeclared, unknown] = await ask(store, root, [
      ['nxgraph_callers', { symbol: 'REFUNDS' }],
      ['nxgraph_callees', { symbol: 'refund_api.request_refund' }],
      ['nxgraph_callers', { symbol: 'employee' }],
      ['nxgraph_callers', { symbol: 'nosuchtable' }],
    ])
    expect(table).toStartWith('REFUNDS is spelled refunds in the code.')
    expect(table).toContain('REQUEST_REFUND')
    expect(qualified).toContain('is spelled REFUND_API.REQUEST_REFUND')
    expect(qualified).toContain('- refunds (struct)')
    expect(undeclared).toContain('READ-EMP')
    expect(unknown).toContain('not found')
  }, 60_000)
})

describe.skipIf(!hasNode)('file endings the engine is told (CIX-4)', () => {
  let dir: string
  const endings = { '.pkg': 'plsql', '.tab': 'plsql', '.vw': 'plsql' }
  const files: Record<string, string> = {
    'hr/employees.tab': 'CREATE TABLE hr.employees (id NUMBER);\n',
    'hr/hire_api.pkg': 'CREATE OR REPLACE PACKAGE BODY hr.hire_api AS\n  PROCEDURE hire(p NUMBER) IS\n  BEGIN\n    INSERT INTO hr.employees (id) VALUES (p);\n  END;\nEND;\n/\n',
    'hr/v_emp.vw': 'CREATE OR REPLACE VIEW hr.v_emp AS SELECT id FROM hr.employees;\n',
  }
  const project = (name: string, more: Record<string, string> = {}) => {
    const root = join(dir, name)
    for (const [path, text] of Object.entries({ ...files, ...more })) {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    return { root, store: join(dir, `${name}-store`) }
  }
  const read = async (p: { root: string; store: string }) => JSON.parse((await ask(p.store, p.root, [['files', {}]]))[0]!) as string[]

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-endings-')))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('reads them, also in an update of a graph that was built without', async () => {
    const p = project('oracle')
    build(p)
    expect(await read(p)).toEqual([])
    const { last } = build({ ...p, endings })
    expect(last).toMatchObject({ type: 'done', mode: 'update', changed: true })
    expect(await read(p)).toEqual(Object.keys(files))
    const [callers] = await ask(p.store, p.root, [['nxgraph_callers', { symbol: 'employees' }]])
    expect(callers).toContain('- HIRE (method) - hr/hire_api.pkg:4 — via writes, in HIRE_API')
    expect(callers).toContain('- v_emp (struct) - hr/v_emp.vw:1')
  }, 60_000)

  it('leaves the tabs of a Salesforce project to the engine, and the repository’s own words win', async () => {
    const salesforce = project('salesforce', { 'sfdx-project.json': '{}' })
    build({ ...salesforce, endings })
    expect(await read(salesforce)).toEqual(['hr/hire_api.pkg', 'hr/v_emp.vw'])
    const own = project('own', { 'nxgraph.json': '{ "extensions": { ".pkg": "xml" } }' })
    build({ ...own, endings })
    const [callers] = await ask(own.store, own.root, [['nxgraph_callers', { symbol: 'employees' }]])
    expect(callers).not.toContain('HIRE')
    expect(callers).toContain('v_emp')
  }, 60_000)
})
