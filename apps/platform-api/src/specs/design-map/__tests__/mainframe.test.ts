import { describe, expect, test } from 'bun:test'
import { FILE_BYTES, filesToRead, findParts, MAINFRAME_FILES_READ, type FoundPart } from '../from-code/find.ts'
import { ALONE } from '../from-code/mainframe.ts'
import { repositoryOf } from './repositories.ts'

const find = (files: Record<string, string>, name = 'acme/policies'): FoundPart[] => {
  const { paths, texts } = repositoryOf(files)
  return findParts([{ name, files: { paths, texts: new Map(filesToRead(paths).flatMap((p) => (texts.has(p) ? [[p, texts.get(p)!] as const] : []))) } }])
}
const said = (parts: readonly FoundPart[]) => parts.map((p) => `${p.kind} ${p.name}`)
const arrows = (parts: readonly FoundPart[]) => parts.flatMap((p) => p.uses.map((u) => `${p.name} > ${parts.find((o) => o.key === u)?.name}`)).sort()

const cobol = (id: string, body: string, using = '') => `       IDENTIFICATION DIVISION.\n       PROGRAM-ID. ${id}.\n       PROCEDURE DIVISION${using}.\n       0000-MAIN.\n${body.split('\n').map((l) => `           ${l}`).join('\n')}\n           GOBACK.\n`
const job = (name: string, ...steps: string[]) => `//${name} JOB (ACME),'X',CLASS=A\n${steps.join('\n')}\n`

/** What an insurer's system is made of: a night, a month, a screen, a program whose job is somewhere else, two helpers. */
const POLICIES: Record<string, string> = {
  'jcl/NIGHT.jcl': job(
    'NIGHT',
    '//* EXEC PGM=GHOST',
    '//BACKUP   EXEC PGM=IDCAMS',
    '//NEW      EXEC PGM=POLNEW',
    '//STEPLIB  DD DSN=ACME.LOAD,DISP=SHR',
    '//POLICY   DD DSN=ACME.POLICY,DISP=OLD',
    '//TEMP     DD DSN=&&WORK,DISP=(NEW,PASS)',
    '//CLAIMS   EXEC PGM=IKJEFT01',
    '//SYSTSIN  DD *',
    '  RUN PROGRAM(CLAIMS) PLAN(CLAIMS)',
    '/*',
  ),
  'jcl/MONTH.jcl': job('MONTH', '//PAY      EXEC AGENTS', '//SEND     EXEC PGM=FTP', "//INPUT    DD DSN=ACME.CARDS(AGENTS),DISP=SHR"),
  'jcl/AGENTS.prc': '//AGENTS   PROC\n//COMM     EXEC PGM=COMMISS\n//POLICY   DD DISP=SHR,\n//            DSN=&ENV..ACME.POLICY\n//         PEND\n',
  'cobol/POLNEW.cbl': cobol('POLNEW', "CALL 'DATES' USING A B\nCALL 'LOGIT' USING C"),
  'cobol/CLAIMS.cbl': cobol('CLAIMS', "EXEC SQL SELECT 1 END-EXEC\nCALL 'CHKPOINT' USING A"),
  'cobol/COMMISS.cbl': cobol('COMMISS', "CALL 'DATES' USING A B"),
  'cobol/DATES.cbl': cobol('DATES', 'CONTINUE', ' USING A B'),
  'cobol/LOGIT.cbl': cobol('LOGIT', 'CONTINUE', ' USING A'),
  'cobol/OFFICE.cbl': cobol('OFFICE', "EXEC CICS RECEIVE MAP('M1') MAPSET('S1') END-EXEC\nEXEC CICS REWRITE FILE('POLICY') FROM(R) END-EXEC"),
  'cobol/YEAREND.cbl': cobol('YEAREND', "* CALL 'GHOST'\nCONTINUE"),
  'cobol/UNUSED.cbl': cobol('UNUSED', 'CONTINUE', ' USING A'),
  'copybooks/POLREC.cpy': '       01  POLICY-RECORD.\n           05  POL-NUMBER  PIC X(10).\n',
  'asm/CHKPOINT.asm': 'CHKPOINT CSECT\n         BR    14\n         END\n',
}

describe('a system on a mainframe', () => {
  const parts = find(POLICIES)
  const part = (name: string) => parts.find((p) => p.name === name)!

  test('its jobs, its screens, the program without a job, what two parts call, its stores and where files go', () => {
    expect(said(parts)).toEqual(['application OFFICE', 'job MONTH', 'job NIGHT', 'job YEAREND', 'store ACME.POLICY', 'store Db2', 'outside File transfer', 'piece DATES'])
  })
  test('what each part uses', () => {
    expect(arrows(parts)).toEqual(['MONTH > ACME.POLICY', 'MONTH > DATES', 'MONTH > File transfer', 'NIGHT > ACME.POLICY', 'NIGHT > DATES', 'NIGHT > Db2', 'OFFICE > ACME.POLICY'])
  })
  test('a job says which programs it runs, and leads to their files and to what only they call', () => {
    expect(part('NIGHT')).toMatchObject({ line: 'Runs POLNEW, CLAIMS', seenIn: ['acme/policies//jcl/NIGHT.jcl'] })
    expect(part('NIGHT').code.map((c) => c.path)).toEqual(['jcl/NIGHT.jcl', 'cobol/POLNEW.cbl', 'cobol/CLAIMS.cbl', 'cobol/LOGIT.cbl', 'asm/CHKPOINT.asm'])
    expect(part('MONTH')).toMatchObject({ line: 'Runs COMMISS' })
    expect(part('YEAREND')).toMatchObject({ line: 'Nothing in the repository starts it' })
    expect(part('OFFICE').line).toBe('Screens at a terminal')
    expect(part('DATES')).toMatchObject({ line: '2 parts call it', code: [{ repository: 'acme/policies', path: 'cobol/DATES.cbl' }] })
  })
  test('what the head of a job or a program says stands before that, so a name of eight letters is no riddle', () => {
    const head = (path: string, words: string) => ({ [path]: POLICIES[path]!.replace('       PROCEDURE', `      * FUNCTION: ${words}\n       PROCEDURE`) })
    const said = find({
      ...POLICIES,
      'jcl/NIGHT.jcl': `//* NIGHT - CLOSES THE DAY\n${POLICIES['jcl/NIGHT.jcl']}`,
      'jcl/TIDY.jcl': job('TIDY', '//A EXEC PGM=IDCAMS', '//B EXEC PGM=SORT'),
      'jcl/EMPTY.jcl': job('EMPTY'),
      ...head('cobol/COMMISS.cbl', 'PAYS THE AGENTS'),
      ...head('cobol/YEAREND.cbl', 'CLOSES THE YEAR.'),
      ...head('cobol/OFFICE.cbl', 'CHANGES A POLICY AT A TERMINAL'),
      ...head('cobol/DATES.cbl', 'WORKS OUT THE DAYS BETWEEN TWO DATES'),
    })
    expect(Object.fromEntries(said.map((p) => [p.name, p.line]))).toEqual({
      OFFICE: 'Changes a policy at a terminal. Screens at a terminal',
      EMPTY: null,
      MONTH: 'Runs COMMISS (pays the agents)',
      NIGHT: 'Closes the day. Runs POLNEW, CLAIMS',
      TIDY: 'Runs IDCAMS, SORT, which are not in the repository',
      YEAREND: 'Closes the year. Nothing in the repository starts it',
      'ACME.POLICY': 'A file that more than one part reads or writes',
      Db2: 'Database on the mainframe',
      'File transfer': 'Files go to others or come from them',
      DATES: 'Works out the days between two dates. 2 parts call it',
    })
  })
  test('of two jobs in one file, each has the words above its own card', () => {
    const [a, b] = [job('JOBA', '//S EXEC PGM=X'), job('JOBB', '//S EXEC PGM=X')]
    expect(find({ 'jcl/ALL.jcl': `//* STARTS THE DAY FOR EVERYBODY\n${a}//* CLOSES THE DAY FOR EVERYBODY\n${b}` }).map((p) => [p.name, p.line])).toEqual([
      ['JOBA', 'Starts the day for everybody. Runs X, which is not in the repository'],
      ['JOBB', 'Closes the day for everybody. Runs X, which is not in the repository'],
    ])
  })
  test('a job of many programs names what each is for while there is room', () => {
    const programs = Array.from({ length: 7 }, (_, i) => `P${i}`)
    const found = find({ 'jcl/BIG.jcl': job('BIG', ...programs.map((p) => `//${p} EXEC PGM=${p}`)), ...Object.fromEntries(programs.map((p) => [`cobol/${p}.cbl`, cobol(p, 'CONTINUE').replace('       PROCEDURE', '      * FUNCTION: READS THE CLAIMS OF THE DAY AND WRITES THEM\n       PROCEDURE')])) })
    expect(found[0]!.line).toBe('Runs P0 (reads the claims of the day and writes them), P1 (reads the claims of the day and writes them), P2, P3, P4 and 2 more')
    expect(found[0]!.line!.length).toBeLessThanOrEqual(160)
  })
  test('the same files in another order give the same parts', () => {
    expect(find(Object.fromEntries(Object.entries(POLICIES).reverse()))).toEqual(parts)
  })
  test('beside a part that a build file shows, and one of the same name in another repository is one', () => {
    const portal = { 'portal/package.json': '{"name":"portal","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}' }
    expect(said(find({ ...POLICIES, ...portal }))).toEqual(['application OFFICE', 'service Portal', ...said(parts).slice(1)])
    const files = (f: Record<string, string>) => ({ name: 'acme/b', files: repositoryOf(f) })
    expect(said(findParts([{ name: 'acme/a', files: repositoryOf({ 'jcl/NIGHT.jcl': job('NIGHT') }) }, files({ 'jcl/NIGHT.jcl': job('NIGHT') })]))).toEqual(['job NIGHT'])
  })
})

describe('other shapes of it', () => {
  test('members without an ending, in small letters, with Windows line ends, and PL/I', () => {
    const found = find({
      'ACME.CNTL/PAYJOB': job('PAYJOB', '//S1 EXEC PGM=PAYMAIN').replaceAll('\n', '\r\n'),
      'ACME.PLI/PAYMAIN': ' PAYMAIN: PROC OPTIONS(MAIN);\n /* CALL GHOST; */\n CALL RATES(X);\n END;\n',
      'src/quote.cbl': cobol('quote', 'CONTINUE').toLowerCase(),
      'notes/readme': 'nothing of it',
    })
    expect(said(found)).toEqual(['job PAYJOB', 'job QUOTE'])
    expect(found[0]!.line).toBe('Runs PAYMAIN')
  })
  test('IMS, MQ, a screen without CICS, a program of CICS without a screen, and one that only others call', () => {
    const found = find({
      'cbl/A.cbl': cobol('A', "CALL 'CBLTDLI' USING F\nCALL 'MQPUT' USING G"),
      'cbl/B.cbl': `${cobol('B', 'CONTINUE').replace('       PROCEDURE', '       DATA DIVISION.\n       SCREEN SECTION.\n       PROCEDURE')}`,
      'cbl/C.cbl': cobol('C', "EXEC CICS LINK\n  PROGRAM('D') COMMAREA(X) END-EXEC"),
      'cbl/D.cbl': cobol('D', 'EXEC CICS RETURN END-EXEC'),
    })
    expect(said(found)).toEqual(['application B', 'service C', 'job A', 'store IBM MQ', 'store IMS'])
    expect(found.find((p) => p.name === 'C')!.code.map((c) => c.path)).toEqual(['cbl/C.cbl', 'cbl/D.cbl'])
  })
  test('hundreds of jobs, screens and programs are one box for an area, and each says how many', () => {
    const many = Object.fromEntries([
      ...Array.from({ length: 60 }, (_, i) => [`claims/jcl/CL${i}.jcl`, job(`CL${i}`, `//S EXEC PGM=CP${i}`)]),
      ...Array.from({ length: 60 }, (_, i) => [`claims/cobol/CP${i}.cbl`, cobol(`CP${i}`, "CALL 'DATES' USING A")]),
      ...Array.from({ length: 30 }, (_, i) => [`jcl/N${i}.jcl`, job(`N${i}`)]),
      ...Array.from({ length: 40 }, (_, i) => [`sales/cics/SC${i}.cbl`, cobol(`SC${i}`, "EXEC CICS SEND MAP('M') END-EXEC\nCALL 'DATES' USING A")]),
      ...Array.from({ length: ALONE + 1 }, (_, i) => [`cobol/X${i}.cbl`, cobol(`X${i}`, 'CONTINUE')]),
      ['cobol/DATES.cbl', cobol('DATES', 'CONTINUE', ' USING A')],
    ])
    const found = find(many)
    expect(found.map((p) => `${p.kind} ${p.name}: ${p.line}`)).toEqual([
      'application Sales screens: 40 programs with screens at a terminal',
      'job Batch jobs: 30 jobs',
      'job Batch programs: 16 programs that nothing in the repository starts',
      'job Claims batch jobs: 60 jobs',
      'piece DATES: 2 parts call it',
    ])
    for (const p of found) expect(p.code.length).toBeLessThanOrEqual(12)
  })
  test('nothing of a mainframe: a shell script, a copybook, a JCL without a job, an empty file', () => {
    expect(find({ 'jcl/README': 'How to submit.', 'jcl/a.sh': 'echo', 'copy/A.cpy': '       01 A PIC X.', 'cobol/PART.cbl': '       MOVE A TO B.', 'cobol/EMPTY.cbl': '', 'jcl/X.jcl': '//* nothing' })).toEqual([])
  })
  test('what is read: jobs and programs beside the build files, at most so many, never a test or an example', () => {
    expect(filesToRead(['pom.xml', 'cobol/A.cbl', 'jcl/A.jcl', 'examples/cobol/B.cbl', 'cobol/A.cpy', 'src/a.ts', 'ACME.CNTL/PAY', 'procs/P.prc'])).toEqual(['pom.xml', 'ACME.CNTL/PAY', 'jcl/A.jcl', 'procs/P.prc', 'cobol/A.cbl'])
    const read = filesToRead([...Array.from({ length: 900 }, (_, i) => `jcl/J${i}.jcl`), ...Array.from({ length: 900 }, (_, i) => `cobol/P${i}.cbl`)])
    expect(read).toHaveLength(MAINFRAME_FILES_READ.jobs + MAINFRAME_FILES_READ.programs)
  })
  test('a program that calls itself, two that call each other, and a procedure that runs itself end', () => {
    const found = find({
      'jcl/A.jcl': job('A', '//S EXEC PGM=P1', '//T EXEC LOOP'),
      'jcl/LOOP.prc': '//LOOP PROC\n//S EXEC LOOP\n// PEND\n',
      'cobol/P1.cbl': cobol('P1', "CALL 'P2' USING A"),
      'cobol/P2.cbl': cobol('P2', "CALL 'P1' USING A\nCALL 'P2' USING A", ' USING A'),
    })
    expect(said(found)).toEqual(['job A'])
  })
  test('a source written to keep the reader busy does not', () => {
    const full = (piece: string) => piece.repeat(Math.ceil(FILE_BYTES / piece.length)).slice(0, FILE_BYTES)
    for (const path of ['jcl/A.jcl', 'cobol/A.cbl', 'pli/A.pli']) {
      for (const piece of ["CALL 'A", 'CALL ', 'EXEC CICS LINK ', "FILE ( 'A", '/*', "           EXEC CICS LINK PROGRAM('A\n", '//A JOB \n', '//A EXEC PGM=B\n', '//A DD DSN=A.', '&', 'PROCEDURE DIVISION ', 'OPTIONS (', ' ', '\n', 'SEND ']) {
        const start = performance.now()
        find({ [path]: `${path.endsWith('cbl') ? '       PROCEDURE DIVISION.\n' : ''}${full(piece)}` })
        const took = performance.now() - start
        if (took > 1500) throw new Error(`${path} full of ${JSON.stringify(piece)} took ${Math.round(took)} ms`)
      }
    }
  }, 60_000)
})

describe('Java that came without its build file', () => {
  const at = 'java/src/main/java/life/harbour/portal'
  test('a class that answers requests, or the folder of a web application, shows that it runs', () => {
    expect(find({ [`${at}/ClaimController.java`]: '', [`${at}/claims/Rules.java`]: '' })).toEqual([
      { name: 'Portal', called: 'portal', key: 'portal', kind: 'service', line: null, code: [{ repository: 'acme/policies', path: 'java' }], uses: [], seenIn: [`acme/policies//${at}/ClaimController.java`] },
    ])
    expect(said(find({ 'shop/WebContent/WEB-INF/web.xml': '', 'shop/src/Cart.java': '' }))).toEqual(['application Shop'])
    expect(said(find({ 'src/main/java/com/acme/api/OrderResource.java': '' }, 'acme/orders'))).toEqual(['service Acme'])
    expect(said(find({ 'src/main/java/OrderResource.java': '' }, 'acme/orders'))).toEqual(['service Orders'])
  })
  test('a library shows nothing, and where a build file is, it says what there is', () => {
    expect(find({ [`${at}/Rules.java`]: '' })).toEqual([])
    expect(find({ [`${at}/ClaimController.java`]: '', 'java/pom.xml': '<project><artifactId>rules</artifactId></project>' })).toEqual([])
    expect(find({ [`${at}/ClaimController.java`]: '', 'pom.xml': '<project><artifactId>rules</artifactId></project>' })).toEqual([])
  })
})
