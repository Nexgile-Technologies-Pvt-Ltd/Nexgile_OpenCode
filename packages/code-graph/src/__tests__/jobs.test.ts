/** The batch jobs of a repository with their files (`../host/jobs.cjs`, DBR-6), from graphs that the packed engine built of made-up systems. */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { NIGHT, nightCode, nightJcl } from '../../../spec-model/src/__tests__/night-batch.ts'
import type { JobsOfCode } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'
import { LEDGER_SYSTEM } from './ledger-system.ts'

// Each of these starts dozens of programs, and Windows needs long to start one
setDefaultTimeout(30_000)

const jcl = (...lines: string[]) => lines.map(line => `${line}\n`).join('')

/** What JCL has besides a card and its steps, and what a scheduler starts that is no JCL. */
const OTHER: Record<string, string> = {
  // a procedure in the job, one of a library, one that a procedure runs, and one that is not there
  'jobs/PAYINL.jcl': jcl(
    "//PAYINL   JOB (ACCT),'PAY',CLASS=A",
    '//INP      PROC HLQ=PROD',
    '//P1       EXEC PGM=PINL',
    '//I        DD DSN=PROD.PAY.TIMES,DISP=SHR',
    '//         PEND',
    '//S1       EXEC INP',
    '//S2       EXEC PROC=OUTER,HLQ=TEST',
    '//P1.O     DD DSN=PROD.PAY.OTHER,DISP=(NEW,CATLG)',
    '//S3       EXEC MISSING',
    '//S4       EXEC PGM=IKJEFT01',
    '//SYSTSIN  DD *',
    ' RUN PROGRAM(PAYDB2) PLAN(PAY)',
    '/*',
    '//S5       EXEC PGM=PAYCALC',
    '//STEPLIB  DD DSN=PROD.LOADLIB,DISP=SHR',
    '//         DD DSN=PROD.LOADLIB2,DISP=SHR',
    '//WORK     DD DSN=&&WORK,DISP=(NEW,PASS)',
    '//LEDG     DD DSN=PROD.PAY.LEDGER,DISP=OLD',
    '//GEN      DD DSN=PROD.PAY.SORTED(+1),DISP=(NEW,CATLG)',
    '//SYM      DD DSN=&HLQ..PAY.SYM,DISP=SHR',
  ),
  'proclib/OUTER.jcl': jcl('//OUTER    PROC HLQ=PROD', '//P1       EXEC PGM=POUT', '//I        DD DSN=PROD.PAY.IN,DISP=SHR', '//O        DD DSN=PROD.PAY.OUT,DISP=(NEW,CATLG)', '//P2       EXEC INNER'),
  // it runs the one that runs it: that must end
  'proclib/INNER.jcl': jcl('//INNER    PROC', '//P1       EXEC PGM=PIN', '//I        DD DSN=PROD.PAY.INNER,DISP=SHR', '//P2       EXEC OUTER'),
  // a member with steps and no card
  'jobs/NOCARD.jcl': jcl('//STEP1    EXEC PGM=PAYCALC', '//I        DD DSN=PROD.PAY.LEDGER,DISP=SHR'),
  'jobs/TWO.jcl': jcl('//FIRST    JOB (A)', '//S1       EXEC PGM=SORT', '//I        DD DSN=PROD.A,DISP=SHR', '//SECOND   JOB (A)', '//S1       EXEC PGM=SORT', '//I        DD DSN=PROD.B,DISP=SHR'),
  'test/jobs/PAYINL.jcl': jcl('//PAYINL   JOB (A)', '//S1       EXEC PGM=IEFBR14'),
  'secret/HIDDEN.jcl': jcl('//HIDDEN   JOB (A)', '//S1       EXEC PGM=SECRETP', '//I        DD DSN=PROD.SECRET,DISP=SHR'),
  'secret/HIDEPROG.cbl': '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. HIDEPROG.\n       PROCEDURE DIVISION.\n       A-PARA.\n           STOP RUN.\n',
  'jobs/USEHID.jcl': jcl('//USEHID   JOB (A)', '//S1       EXEC PGM=HIDEPROG'),
  // the source of a program in a language of which the graph has no program of that name, or that it does not read
  'jobs/COMPILED.jcl': jcl('//COMPILED JOB (A)', '//S1       EXEC PGM=FMTC', '//S2       EXEC PGM=TIMERASM', '//S3       EXEC PGM=DECK', '//S4       EXEC PGM=HIDEC'),
  'c/fmtc.h': '#define LINES 60\n',
  'c/fmtc.c': 'int main(void) {\n  return 0;\n}\n',
  'test/fmtc.c': 'int main(void) {\n  return 1;\n}\n',
  'asm/timerasm.asm': 'TIMERASM CSECT\n         BR    14\n         END\n',
  'obj/deck.obj': 'made up\n',
  'docs/deck.md': '# Deck\n',
  'secret/hidec.c': 'int main(void) {\n  return 2;\n}\n',
  'cobol/PAYCALC.cbl': '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. PAYCALC.\n       PROCEDURE DIVISION.\n       A-PARA.\n           STOP RUN.\n',
  'scripts/load.sh': '#!/bin/sh\npython3 load.py\n',
  'other/load.sh': '#!/bin/sh\necho other\n',
  'scripts/nightly.ksh': 'print hello\n',
  'win/export.cmd': '@echo off\n',
  'bin/rotate': '#!/bin/sh\n',
  'docs/rotate.md': '# Rotate\n',
  'java/InvoiceJob.java': 'package shop;\npublic class InvoiceJob {\n  public void run() {}\n  public void cleanup() {}\n}\n',
  'db/close_month.sql': 'create or replace procedure close_books as\nbegin\n  null;\nend;\n/\n',
  '.env': 'TOKEN=made-up\n',
  // services: folders that are built on their own, one name in two places, and a folder that is none
  'services/rating-service/pom.xml': '<project><artifactId>rating</artifactId></project>\n',
  'services/rating-service/Dockerfile': 'FROM scratch\n',
  'shop/mailer/package.json': '{ "name": "mailer" }\n',
  'desk/mailer/go.mod': 'module mailer\n',
  'handbook/pictures/readme.txt': 'made up\n',
}

describe.skipIf(!hasNode)('the batch jobs of a repository', () => {
  let folder = ''
  const view = (name: string) => join(folder, name)
  const ofView = async (name: string, args: { names?: string[]; hidden?: number[] }): Promise<JobsOfCode> => JSON.parse((await ask(`${view(name)}-store`, view(name), [['jobs', { names: [], ...args }]]))[0]!) as JobsOfCode

  beforeAll(() => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'code-graph-jobs-')))
    for (const [name, files] of Object.entries({ night: nightJcl(), other: OTHER, ledger: LEDGER_SYSTEM, empty: { 'readme.md': '# Nothing\n', 'src/a.ts': 'export const a = 1\n' } })) {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(view(name), file)), { recursive: true })
        writeFileSync(join(view(name), file), text)
      }
      build({ root: view(name), store: `${view(name)}-store` })
    }
    // out of the repository
    writeFileSync(join(folder, 'outside.ksh'), 'print no\n')
    symlinkSync(folder, join(view('other'), 'link'))
  }, 60_000)
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  it('has the 60 jobs of a night with what each reads and writes', async () => {
    const answer = await ofView('night', { names: NIGHT.filter(job => job.runs !== '-').map(job => job.runs) })
    const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1)
    const places = (list: Array<{ file: string }>) => list.map(one => one.file).sort()
    const plain = (jobs: JobsOfCode['jobs']) => [...jobs].sort(byName).map(job => ({ ...job, line: 1, reads: places(job.reads), writes: places(job.writes) }))
    expect(plain(answer.jobs)).toEqual(plain(nightCode()))
    expect(answer.jobs).toHaveLength(NIGHT.length - 2)
    expect(answer.cut).toBe(false)
  })

  it('has what the procedures do that a job runs, at the lines of the job', async () => {
    const { jobs } = await ofView('other', {})
    const job = jobs.find(one => one.name === 'PAYINL')!
    expect(job.file).toBe('jobs/PAYINL.jcl')
    expect(job.reads).toEqual([
      { file: 'PROD.PAY.TIMES', line: 6 },
      { file: 'PROD.PAY.IN', line: 7 },
      { file: 'PROD.PAY.INNER', line: 7 },
      { file: 'PROD.PAY.LEDGER', line: 18 },
    ])
    // the DD of the step takes the place of the procedure's; temporary files, names with variables and the libraries of programs are left out
    expect(job.writes).toEqual([{ file: 'PROD.PAY.OTHER', line: 8 }, { file: 'PROD.PAY.LEDGER', line: 18 }, { file: 'PROD.PAY.SORTED', line: 19 }])
    expect(job.programs.map(one => [one.name, one.file, one.line]).sort()).toEqual([
      ['IKJEFT01', null, 10], ['PAYCALC', 'cobol/PAYCALC.cbl', 14], ['PAYDB2', null, 12], ['PIN', null, 7], ['PINL', null, 6], ['POUT', null, 7], ['proc:MISSING', null, 9],
    ])
  })

  it('knows a member without a card, two jobs of one file, and no procedure as a job', async () => {
    const { jobs } = await ofView('other', {})
    // those of tests come last
    expect(jobs.map(job => `${job.name} ${job.file}:${job.line}`)).toEqual([
      'COMPILED jobs/COMPILED.jcl:1',
      'NOCARD jobs/NOCARD.jcl:1', 'PAYINL jobs/PAYINL.jcl:1', 'FIRST jobs/TWO.jcl:1', 'SECOND jobs/TWO.jcl:4', 'USEHID jobs/USEHID.jcl:1', 'HIDDEN secret/HIDDEN.jcl:1', 'PAYINL test/jobs/PAYINL.jcl:1',
    ])
    expect(jobs.find(job => job.name === 'SECOND')!.reads).toEqual([{ file: 'PROD.B', line: 6 }])
    expect(jobs.find(job => job.name === 'NOCARD')!.reads).toEqual([{ file: 'PROD.PAY.LEDGER', line: 2 }])
  })

  it('says who changes a file by the program that is given it, and not by the DISP of its card', async () => {
    const { jobs, cut } = await ofView('ledger', {})
    expect(jobs.filter(job => job.name !== 'LEDGER').map(({ name, reads, writes }) => [name, reads.map(one => one.file), writes.map(one => one.file)])).toEqual([
      // DISP=OLD, and the program only reads it
      ['CLOSE', ['PROD.LEDGER.KSDS'], ['PROD.REPORT']],
      // the copy writes into the ledger, which has DISP=SHR there
      ['COPY', ['PROD.LEDGER.FLAT', 'PROD.LEDGER.KSDS'], ['PROD.LEDGER.KSDS', 'PROD.SORTED']],
      ['POST', ['PROD.LEDGER.KSDS', 'PROD.DAILY'], ['PROD.LEDGER.KSDS']],
    ])
    expect(cut).toBe(false)
  })

  it('finds programs and scripts by their names, also those that the graph does not have', async () => {
    const names = ['load.sh', 'other/load.sh', '/opt/batch/other/LOAD.SH', 'NIGHTLY.KSH', 'nightly', 'C:\\batch\\export.cmd', 'rotate', 'PAYCALC', 'InvoiceJob', 'cleanup', 'pay.close_books', 'outside.ksh', 'nothing-like-it', '.env', '../outside.ksh']
    const { found, cut } = await ofView('other', { names })
    expect(found.map(({ name, file, listed }) => [name, file, listed])).toEqual([
      ['load.sh', 'other/load.sh', true],
      ['other/load.sh', 'other/load.sh', true],
      // the folder of the server is not that of the repository: by the name alone
      ['/opt/batch/other/LOAD.SH', 'other/load.sh', true],
      ['NIGHTLY.KSH', 'scripts/nightly.ksh', false],
      ['nightly', 'scripts/nightly.ksh', false],
      ['C:\\batch\\export.cmd', 'win/export.cmd', false],
      ['rotate', 'bin/rotate', false],
      ['PAYCALC', 'cobol/PAYCALC.cbl', true],
      ['InvoiceJob', 'java/InvoiceJob.java', true],
      // the asker leaves it out: it may hold secrets
      ['pay.close_books', 'db/close_month.sql', true],
      ['.env', '.env', false],
    ])
    expect(cut).toBe(false)
    // two folders have a `load.sh`: neither is said to be it alone, unless the plan names the folder
    const also = new Map(found.map(one => [one.name, one.also]))
    expect(['load.sh', '/opt/batch/other/LOAD.SH', 'other/load.sh', 'PAYCALC', 'nightly'].map(name => also.get(name))).toEqual([['scripts/load.sh'], ['scripts/load.sh'], undefined, undefined, undefined])
  })

  it('finds a service that a schedule names by its folder', async () => {
    const { found } = await ofView('other', { names: ['rating-service', 'services/rating-service', 'mailer', 'shop/mailer', 'pictures', 'services'] })
    expect(found.map(({ name, file, also }) => [name, file, ...(also ?? [])])).toEqual([
      ['rating-service', 'services/rating-service/pom.xml'],
      ['services/rating-service', 'services/rating-service/pom.xml'],
      // two folders have the name: neither is said to be it alone, unless the plan names the one above
      ['mailer', 'desk/mailer/go.mod', 'shop/mailer/package.json'],
      ['shop/mailer', 'shop/mailer/package.json'],
    ])
  })

  it('takes a file of source code that is called like a program for its source, and no header, object deck or text', async () => {
    const { jobs } = await ofView('other', {})
    expect(jobs.find(job => job.name === 'COMPILED')!.programs.slice(0, 3)).toEqual([
      { name: 'FMTC', file: 'c/fmtc.c', line: 2 },
      { name: 'TIMERASM', file: 'asm/timerasm.asm', line: 3, listed: false },
      { name: 'DECK', file: null, line: 4 },
    ])
  })

  it('says nothing of hidden files, also not that a program is missing', async () => {
    const files = JSON.parse((await ask(`${view('other')}-store`, view('other'), [['files', {}]]))[0]!) as string[]
    const hidden = files.flatMap((file, at) => (file.startsWith('secret/') ? [at] : []))
    expect(hidden).toHaveLength(3)
    const answer = await ofView('other', { names: ['HIDEPROG', 'HIDDEN', 'PAYCALC'], hidden })
    expect(JSON.stringify(answer)).not.toContain('secret/')
    expect(JSON.stringify(answer)).not.toContain('PROD.SECRET')
    expect(answer.jobs.find(job => job.name === 'USEHID')!.programs).toEqual([])
    expect(answer.jobs.find(job => job.name === 'COMPILED')!.programs.map(program => program.name)).toEqual(['FMTC', 'TIMERASM', 'DECK'])
    expect(answer.found.map(one => one.name)).toEqual(['PAYCALC'])
  })

  it('answers a repository without a job, and a request without names or with other things in them', async () => {
    expect(await ofView('empty', { names: ['a', 'load.sh'] })).toEqual({ jobs: [], found: [{ name: 'a', file: 'src/a.ts', line: 1, listed: true }], cut: false })
    expect(await ofView('empty', { names: [null, 7, ' ', { a: 1 }] as unknown as string[] })).toEqual({ jobs: [], found: [], cut: false })
  })
})
