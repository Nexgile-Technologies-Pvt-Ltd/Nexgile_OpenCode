/**
 * CIX-6: what the first lines of a member say it is, what each language of a mainframe and of IBM i defines, and which
 * columns of a card are code. The files are those of the made-up bank (`infra/dev/fixtures/bank-demo`).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { canBeMember, cardCode, cobolFormat, isMainframeFile, languageByContent, languageIn, memberLanguageOf, wordColumns } from '../mainframe-code.ts'
import { extractSymbols, hasSymbolRules } from '../symbols.ts'
import { tokenize } from '../tokenize.ts'

const BANK = join(import.meta.dir, '../../../../../infra/dev/fixtures/bank-demo')
const linesOf = (path: string) => readFileSync(join(BANK, path), 'utf8').split('\n')
/** `kind name:line`, with what it belongs to and what it says. */
const symbols = (path: string, lines: readonly string[] = linesOf(path)) =>
  extractSymbols(path, lines).map(s => `${s.kind} ${s.of ? `${s.of}/` : ''}${s.name}:${s.line}${s.text ? ` ${s.text}` : ''}`)
const code = (text: string) => text.replace(/^\n/, '').split('\n')

describe('what the first lines of a member say it is', () => {
  test('a program, a job, a procedure, a copybook, a macro and a map are known', () => {
    const is = (text: string) => memberLanguageOf(text.split('\n'))
    expect(is('000100 IDENTIFICATION DIVISION.                                         PAY00010\n000200 PROGRAM-ID. PAY001.\n')).toBe('COBOL')
    expect(is('       CBL RENT,LIST\n      * a comment\n       id division.\n')).toBe('COBOL')
    expect(is("//PAYJOB   JOB (ACCT),'PAY',CLASS=A\n//STEP1 EXEC PGM=PAY001\n")).toBe('JCL')
    expect(is('//*  first a comment\n//PAYPROC  PROC HLQ=PROD\n')).toBe('JCL')
    expect(is(' /* pay\n    of a month */\n PAYROLL: PROCEDURE (PARM)\n    REORDER OPTIONS (MAIN REENTRANT);\n')).toBe('PL/I')
    expect(is('      * the customer\n       01  CUSTOMER-RECORD.\n           05  CUST-ID  PIC X(6).\n')).toBe('COBOL')
    expect(is('* turns a date\nDATECONV CSECT\n         STM   14,12,12(13)\n')).toBe('Assembler')
    expect(is('.* saves the registers\n         MACRO\n&LABEL   SAVEREGS &AREA\n         MEND\n')).toBe('Assembler')
    expect(is('ACCTSET  DFHMSD TYPE=&SYSPARM,MODE=INOUT\nACCTMAP  DFHMDI SIZE=(24,80)\n')).toBe('BMS')
  })

  test('none of these twenty is taken for one', () => {
    const others = [
      '',
      'MIT License\n\nCopyright (c) 2026\n',
      '#!/bin/sh\n# IDENTIFICATION DIVISION.\nexec "$@"\n',
      'FROM node:22\nRUN npm ci\n',
      'all: build\n\nbuild:\n\tcc -o a a.c\n',
      '# Pay\n\nThe program starts with the IDENTIFICATION DIVISION. Then comes the data.\n',
      '      * IDENTIFICATION DIVISION.\n      * was here\n',
      '// PAYJOB JOB of the month\nconst a = 1;\n',
      '//payjob job (acct)\n',
      ' //PAYJOB JOB (ACCT)\n',
      '//PAYJOB1234 JOB (ACCT)\n',
      '//STEP1 EXEC PGM=PAY001\n//SYSIN DD *\n',
      '/* PAY: PROC OPTIONS(MAIN); */\nint main(void) { return 0; }\n',
      " DCL TEXT CHAR(40) INIT('PAY: PROC OPTIONS(MAIN);');\n",
      'proc: options (main)\nweb: node server.js\n',
      'IDENTIFICATION DIVISION\nof the bank, second floor\n',
      `${'      * comment\n'.repeat(40)}       IDENTIFICATION DIVISION.\n`,
      '       01  the first of the month.\n       02  the second.\n',
      'START of the night\nUSING a list, we go through the accounts\nA MACRO is a macro\n',
      '01 INTRODUCTION.\n   A PIC of the office is on page 3.\n',
    ]
    expect(others).toHaveLength(20)
    for (const text of others) expect([text.slice(0, 40), memberLanguageOf(text.split('\n'))]).toEqual([text.slice(0, 40), undefined])
  })

  test('the content is asked where the name says nothing', () => {
    expect(['PAY001', 'lib/PAY@01', 'dds/LOANSCR.DDS', 'uss/ceeuopt.s'].map(canBeMember)).toEqual([true, true, true, true])
    expect(['Makefile', 'LICENSE', 'src/README', 'a.txt', '.gitignore', 'BANK.PROD.COBOL', 'lib/', ''].map(canBeMember)).toEqual(Array(8).fill(false))
    expect(hasSymbolRules('lib/PAY001')).toBe(true)
  })

  test('five endings are other languages’ too', () => {
    expect(languageIn('proclib/STMTPROC.prc', linesOf('proclib/STMTPROC.prc'))).toBe('JCL')
    expect(languageIn('db/raise.prc', code('CREATE OR REPLACE PROCEDURE raise(p NUMBER) IS\nBEGIN\n  NULL;\nEND;\n/'))).toBe('PL/SQL')
    expect(languageIn('pli/MOVEMENT.inc', linesOf('pli/MOVEMENT.inc'))).toBe('PL/I')
    for (const other of ['<?php\nfunction a() {}', 'DECLARE @x INT;', 'int a(void);', 'web: proc', '']) expect(languageIn('a.inc', other.split('\n'))).toBe('Include file')
    expect(isMainframeFile('asm/SAVEREGS.mac', linesOf('asm/SAVEREGS.mac'))).toBe(true)
    expect(isMainframeFile('tools/build.mac', ['macroScript Build category:"Tools"', '(', '  print "a"', ')'])).toBe(false)
    expect(languageByContent('dds/LOANSCR.dds', linesOf('dds/LOANSCR.dds'))).toBe('DDS')
    expect(languageByContent('img/wood.dds', ['DDS |\u0000\u0000\u0000', '\ufffd\ufffd'])).toBeUndefined()
    expect(languageByContent('uss/opts.s', code('\n* The options\nOPTS     CSECT\nOPTS     AMODE ANY\n         END'))).toBe('Assembler')
    // the head of a long program is its description
    expect(languageByContent('uss/fmt.S', ['* START OF SPECIFICATIONS  *****  00010000', '*  READS THE LOG           *****  00020000', ''])).toBe('Assembler')
    for (const other of ['# the start\n\t.globl main\nmain:\n\tret', '\t.text\n\t.p2align 4\nstart:\n\tmov x0, #0', '/* arm */\n.global _start', '']) expect(languageByContent('boot.s', other.split('\n'))).toBeUndefined()
  })
})

describe('what each language defines', () => {
  test('COBOL: the program, its sections and paragraphs, and its records', () => {
    expect(symbols('cobol/INTCALC.cbl')).toEqual([
      'program INTCALC:2', 'record NEW-ACCOUNT:15', 'record WS-SWITCHES:17', 'record WS-RATES:20', 'record WS-INTEREST:24',
      'section 0000-MAIN:26', 'paragraph 0000-MAIN/0100-START:27', 'paragraph 0000-MAIN/1000-READ-ACCOUNT:33',
      'paragraph 0000-MAIN/2000-ONE-ACCOUNT:36', 'paragraph 0000-MAIN/2100-CALC-INTEREST:43',
    ])
    expect(symbols('cobol/FEECHECK')).toEqual([
      'program FEECHECK:2', 'record WS-FEE:8', 'record WS-INCOMING:9', 'paragraph 0100-START:11', 'paragraph 1000-INCOMING-MONEY:15',
      'paragraph 2000-TAKE-FEE:21', 'paragraph 2000-EXIT:26',
    ])
    expect(symbols('copybooks/ACCTREC.cpy')).toEqual(['record ACCOUNT-RECORD:2'])
  })

  test('COBOL in free format, with a name on a line of its own, an entry and statements that look like names', () => {
    expect(symbols('a.cob', code(`
>>SOURCE FORMAT IS FREE
identification division.
program-id.
    pay-run.
data division.
working-storage section.
01 filler pic x.
01 totals.
   05 net pic 9(5).
procedure division.
main-para.
    move net to
        gross.
    if net > 0
        perform pay-out
    end-if.
    exit.
*> not-a-paragraph.
pay-out.
    entry "PAYALSO" using totals.
    display "a.
    goback.`))).toEqual(['program pay-run:4', 'record totals:8', 'paragraph main-para:11', 'paragraph pay-out:19', 'program PAYALSO:20'].map(s => s.replace('pay-run:4', 'pay-run:3')))
  })

  test('a copybook of paragraphs, and lines with tabs instead of the first columns', () => {
    expect(symbols('p.cpy', ['       CHECK-DATE.', '           IF DAY-NO > 31', '               MOVE 1 TO DAY-NO.', '       CHECK-EXIT.', '           EXIT.'])).toEqual(['paragraph CHECK-DATE:1', 'paragraph CHECK-EXIT:4'])
    expect(symbols('t.cbl', ['\tPROGRAM-ID. TABBED.', '\tPROCEDURE DIVISION.', '\tMAIN-PARA.', '\t    GOBACK.'])).toEqual(['program TABBED:1', 'paragraph MAIN-PARA:3'])
  })

  test('JCL: the job, its steps and what they run, also under TSO, and a procedure', () => {
    expect(symbols('jcl/NIGHTPAY.jcl')).toEqual([
      'job NIGHTPAY:1', 'step NIGHTPAY/INTEREST:3 PGM=INTCALC', 'step NIGHTPAY/FEES:7 PGM=IKJEFT01, RUN PROGRAM(FEECHECK)', 'step NIGHTPAY/PRINT:14 PROC=STMTPROC',
    ])
    expect(symbols('proclib/STMTPROC.prc')).toEqual(['procedure STMTPROC:1', 'step STMTPROC/PRINT:2 PGM=STMTPRT'])
    // lines that a step reads are no steps, a step can have no name, and a job a procedure of its own
    expect(symbols('a.jcl', code(`
//COPYJOB  JOB (A),CLASS=A
//INNER    PROC
//ONE      EXEC PGM=IEFBR14
//         PEND
//COPY     EXEC PGM=IEBGENER
//SYSUT1   DD DATA,DLM='@@'
//NOTAJOB  JOB (B)
//NOSTEP   EXEC PGM=NOTHING
@@
//         EXEC INNER
//LAST     EXEC PGM=*.COPY.SYSUT2`))).toEqual([
      'job COPYJOB:1', 'procedure COPYJOB/INNER:2', 'step INNER/ONE:3 PGM=IEFBR14', 'step COPYJOB/COPY:5 PGM=IEBGENER', 'step COPYJOB/STEP@10:10 PROC=INNER', 'step COPYJOB/LAST:11',
    ])
  })

  test('PL/I: the program, its procedures and records; none of a comment or a text', () => {
    expect(symbols('pli/STMTPRT.pli')).toEqual(['program STMTPRT:2', 'procedure PRINT_STATEMENT:10'])
    expect(symbols('pli/MOVEMENT.inc')).toEqual(['record MOVEMENT_RECORD:2'])
    expect(symbols('a.pli', code(`
 /* GONE: PROC; */
 TEXTS: PACKAGE;
 A: B: PROCEDURE(X)
   RETURNS(FIXED BIN(31));
   DCL T CHAR(9) INIT('C: PROC;');
   DECLARE 1 ROW,
             2 ID CHAR(4);
   AGAIN: ENTRY(X);
 END A;`))).toEqual(['package TEXTS:2', 'procedure B:3', 'record ROW:6', 'procedure AGAIN:8'])
  })

  test('RPG in free form and in columns, and CL', () => {
    expect(symbols('rpg/LOANRATE.rpgle')).toEqual(['record loan:5', 'procedure loanRate:11', 'function askForSignature:21', 'procedure rateByTerm:26'])
    expect(symbols('rpg/PRINTOFR.rpgle')).toEqual(['procedure printOffer:3', 'function HEADING:9'])
    expect(symbols('old.rpg', [
      '     IPAYDS       DS',
      '     C* a comment  BEGSR',
      '     C                     EXSR GETEMP',
      '     C           GETEMP    BEGSR',
      '     C                     ENDSR',
    ])).toEqual(['record PAYDS:1', 'function GETEMP:4'])
    expect(symbols('long.rpgle', ['     P theLongNameOfThe...', '     P  LeaverCheck    B', '     P                 E'])).toEqual(['procedure theLongNameOfTheLeaverCheck:2'])
    expect(symbols('cl/STRNIGHT.clle')).toEqual(['label DONE:7', 'function CLEANUP:8'])
  })

  test('the scripts of a mainframe: REXX and its routines', () => {
    expect(symbols('exec/nightly.rexx', [
      '/* REXX: NOTE: prepares the night',
      '   skipped: a word of the comment */',
      'parse arg member',
      'say "Total: " || total(member)',
      'exit 0',
      '',
      'total: procedure expose rates.',
      '  return rates.member * 1.19',
      'NoValue:',
      '  say "no value"; exit 8',
    ])).toEqual(['function total:7', 'function NoValue:9'])
    expect(symbols('exec/COPYALL.rex', ['/* REXX */', 'copy_all: say 1'])).toEqual(['function copy_all:2'])
  })

  test('assembler: sections, entries, macros and labels, not its data', () => {
    expect(symbols('asm/DATECONV.asm')).toEqual(['section DATECONV:2', 'function DAYOFYR:8', 'label NEXTMON:10', 'label LEAPDAY:14', 'label RETURN:17'])
    expect(symbols('asm/SAVEREGS.mac')).toEqual(['macro SAVEREGS:2'])
    expect(symbols('a.asm', ['PARMS    DSECT', 'PARMLEN  DS    H', 'PGM      START 0', '         ENTRY TABLE,OTHER', 'TABLE    DC    F\'1\''])).toEqual(['record PARMS:1', 'section PGM:3', 'function TABLE:4', 'function OTHER:4'])
    // another machine's
    expect(symbols('boot.asm', ['; start', '%macro push2 2', 'global main', 'main:', '    mov ax, bx', '.loop: dec cx', 'print PROC'])).toEqual(['macro push2:2', 'label main:4', 'label .loop:6', 'function print:7'])
  })

  test('maps of CICS and records of DDS', () => {
    expect(symbols('bms/ACCTMAP.bms')).toEqual(['map ACCTSET:1', 'map ACCTMAP:2', 'control ACCTMAP/ACCTNO:4', 'control ACCTMAP/BALANCE:5'])
    expect(symbols('dds/LOANSCR.dds')).toEqual(['record LOANREC:3'])
  })

  test('PHP in an include file is still PHP', () => {
    expect(symbols('lib/a.inc', ['<?php', 'function net_pay($a) {', '}', 'class Pay {'])).toEqual(['function net_pay:2', 'class Pay:4'])
    expect(symbols('lib/b.inc', ['#define A 1', 'int a(void);'])).toEqual([])
  })
})

describe('the columns of a card', () => {
  test('COBOL: columns 1 to 6 and 73 to 80 are no words', () => {
    const words = wordColumns('COBOL', linesOf('cobol/INTCALC.cbl'))
    expect(words[1]).toBe(' PROGRAM-ID. INTCALC.'.padEnd(66))
    expect(words[2]).toStartWith('* CREDITS THE INTEREST')
    expect(tokenize(words.join('\n')).filter(t => /^intc\d/.test(t))).toEqual([])
    expect(tokenize(linesOf('cobol/INTCALC.cbl').join('\n')).filter(t => /^intc\d/.test(t)).length).toBeGreaterThan(50)
    // a change mark in front
    expect(wordColumns('COBOL', ['JH0042 PROCEDURE DIVISION.', 'JH0042 MAIN-PARA.'])).toEqual([' PROCEDURE DIVISION.', ' MAIN-PARA.'])
  })

  test('COBOL in free format, and on lines longer than a card, keeps its words', () => {
    const free = ['identification division.', 'program-id. longname.', `display "${'a'.repeat(70)} behind".`]
    expect(cobolFormat(free)).toBe('free')
    expect(wordColumns('COBOL', free)).toEqual(free)
    const long = `           DISPLAY "${'WORD '.repeat(14)}BEHIND THE CARD".`
    const variable = ['       IDENTIFICATION DIVISION.', long, long.replace('DISPLAY', 'MOVE   ')]
    expect(cobolFormat(variable)).toBe('variable')
    expect(wordColumns('COBOL', variable)[1]).toContain('BEHIND THE CARD')
    expect(cobolFormat(['      $SET SOURCEFORMAT"FREE"', '       IDENTIFICATION DIVISION.'])).toBe('free')
    expect(cobolFormat([])).toBe('fixed')
  })

  test('the numbers behind the code of the others go, where there are any', () => {
    expect(wordColumns('JCL', linesOf('jcl/NIGHTPAY.jcl'))[2]).toBe('//INTEREST EXEC PGM=INTCALC'.padEnd(72))
    expect(wordColumns('Assembler', linesOf('asm/DATECONV.asm'))[1]).toBe('DATECONV CSECT'.padEnd(72))
    const wide = [` DCL A CHAR(1); /*${' '.repeat(54)}BEHIND */`, ' DCL B CHAR(1);']
    expect(wordColumns('PL/I', wide)).toEqual(wide)
    expect(wordColumns('Java', [`${' '.repeat(72)}A0000010`])).toEqual([`${' '.repeat(72)}A0000010`])
  })
})

describe('the code of a file without the numbers of its cards', () => {
  const card = (text: string, number: string | number, front = '      ') => `${front}${text}`.padEnd(72) + String(number).padStart(8, '0')
  const cobol = ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. PRMDUE.', '       PROCEDURE DIVISION.', '           IF WS-DAYS > 14', '              MOVE 5 TO WS-FEE.']
  const body = cobol.map((l) => l.slice(6))

  test('COBOL: each line keeps its columns, whatever stands before and behind them', () => {
    expect(cardCode('a/PRMDUE.cbl', cobol).lines).toEqual(cobol)
    expect(cardCode('a/PRMDUE.cbl', body.map((l, i) => card(l, (i + 1) * 100))).lines).toEqual(cobol)
    expect(cardCode('a/PRMDUE.cbl', body.map((l, i) => card(l, 'T4711', String(i).padStart(6, '0')))).lines).toEqual(cobol)
    // a tab stands for the first columns, and a short line has no more than it has
    expect(cardCode('a/PRMDUE.cbl', [...cobol, '0042\tEXIT.', '0043', '']).lines.slice(5)).toEqual(['    \tEXIT.', '    ', ''])
    // a program without an ending
    expect(cardCode('loadlib/PRMDUE', body.map((l, i) => card(l, i))).lines).toEqual(cobol)
  })

  test('taken twice it is the same, and so are lines that were kept with their numbers', () => {
    const numbered = body.map((l, i) => card(l, (i + 1) * 100))
    const once = cardCode('PRMDUE.cbl', numbered)
    expect(cardCode('PRMDUE.cbl', once.lines).lines).toEqual(once.lines)
    expect(once.of(numbered.slice(3).join('\n'))).toBe(cobol.slice(3).join('\n'))
    expect(cardCode('PRMDUE.cbl', cobol).of(numbered.slice(3).join('\n'))).toBe(cobol.slice(3).join('\n'))
    expect(once.of(cobol.slice(3).join('\n'))).toBe(cobol.slice(3).join('\n'))
  })

  test('free COBOL, long lines and every other language stay as they are', () => {
    const free = ['identification division.', 'program-id. longname.', 'if x > 14', `display "${'a'.repeat(70)}".`]
    const read = cardCode('free.cbl', free)
    expect(read.lines).toBe(free)
    expect(read.of('if x > 14')).toBe('if x > 14')
    const long = `           DISPLAY "${'WORD '.repeat(14)}BEHIND THE CARD".`
    expect(cardCode('long.cbl', ['       IDENTIFICATION DIVISION.', long, long]).lines[1]).toBe(long)
    const java = [`${' '.repeat(72)}00000010`, 'return 14;']
    expect(cardCode('A.java', java).lines).toBe(java)
    expect(cardCode('A.java', java).of(java[0]!)).toBe(java[0]!)
    expect(cardCode('notes.txt', java).lines).toBe(java)
  })

  test('JCL, PL/I and assembler: the numbers behind the code, also those that a step reads', () => {
    const jcl = ["//DUNNING  JOB (ACCT),'DUNNING',CLASS=A", '//SORT     EXEC PGM=SORT', '//SYSIN    DD *', '  SORT FIELDS=(1,10,CH,A)', '  INCLUDE COND=(21,3,ZD,GT,14)', '/*']
    const numbered = (lines: readonly string[]) => lines.map((l, i) => l.padEnd(72) + String((i + 1) * 100).padStart(8, '0'))
    expect(cardCode('jcl/DUNNING.jcl', numbered(jcl)).lines).toEqual(jcl)
    // where no statement has a number, what a step reads may use all 80 columns
    const data = [...jcl.slice(0, 3), `${'1'.repeat(72)}00000100`]
    expect(cardCode('jcl/DUNNING.jcl', data).lines).toEqual(data)
    const pli = [' PAY: PROC OPTIONS(MAIN);', '   IF DAYS > 14 THEN FEE = 5;', ' END PAY;']
    expect(cardCode('pli/PAY.pli', numbered(pli)).lines).toEqual(pli)
    expect(cardCode('pli/PAY.pli', pli).lines).toBe(pli)
    // kept while the cards had numbers, compared with a file that has none any more, and the other way round
    expect(cardCode('pli/PAY.pli', pli).of(numbered(pli)[1]!)).toBe(pli[1]!)
    expect(cardCode('pli/PAY.pli', numbered(pli)).of(pli[1]!)).toBe(pli[1]!)
    const asm = ['LATEFEE  CSECT', '         LA    2,14', '         CLC   DAYS,=F\'14\'']
    expect(cardCode('asm/LATEFEE.asm', numbered(asm)).lines).toEqual(asm)
  })
})

test('the code graph takes the same members for the same languages', async () => {
  const engine = createRequire(import.meta.url)('../../../../../node_modules/@nexgile-technologies-pvt-ltd/nxgraph/package.json') as { version: string }
  let memberLanguage: ((text: string) => string | null) | undefined
  try {
    memberLanguage = (createRequire(import.meta.url)('../../../../../node_modules/@nexgile-technologies-pvt-ltd/nxgraph/dist/extraction/mainframe-members.js') as { memberLanguageOf: (text: string) => string | null }).memberLanguageOf
  } catch {
    throw new Error(`the vendored engine ${engine.version} knows no members`)
  }
  const names: Record<string, string> = { cobol: 'COBOL', jcl: 'JCL', pli: 'PL/I' }
  for (const path of ['cobol/INTCALC.cbl', 'cobol/FEECHECK', 'jcl/NIGHTPAY.jcl', 'proclib/STMTPROC.prc', 'pli/STMTPRT.pli', 'README.md', 'asm/DATECONV.asm', 'rpg/LOANRATE.rpgle']) {
    const said = memberLanguage(linesOf(path).join('\n'))
    if (said) expect([path, memberLanguageOf(linesOf(path))]).toEqual([path, names[said] as never])
    else expect(['COBOL', 'JCL', 'PL/I']).not.toContain(memberLanguageOf(linesOf(path)))
  }
})
