import { describe, expect, test } from 'bun:test'
import { PURPOSE_CHARS, purposeOf, type HeadLanguage } from '../from-code/header-words.ts'

const of = (language: HeadLanguage, text: string, ...names: string[]) => purposeOf(language, text.split('\n'), names)
/** Lines of a COBOL program as they are punched: the comment's star stands in column 7. */
const cobol = (...comment: string[]) => ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. CLMB010.', ...comment.map((c) => `      *${c}`), '       PROCEDURE DIVISION.', '      * READS THE NEXT CLAIM', '           STOP RUN.'].join('\n')

describe('what a program says that it is for', () => {
  test('a line that names itself, in each way that people write it', () => {
    for (const line of [' FUNCTION: DAILY EDIT OF CLAIMS', ' FUNCTION   : DAILY EDIT OF CLAIMS', ' PURPOSE - DAILY EDIT OF CLAIMS', ' PROGRAM DESCRIPTION. DAILY EDIT OF CLAIMS.', ' Title: Daily edit of claims   *', ' FUNCTION ..... DAILY EDIT OF CLAIMS', ' ZWECK: DAILY EDIT OF CLAIMS']) {
      expect([line, of('COBOL', cobol('****************', line, '****************'), 'CLMB010')]).toEqual([line, 'Daily edit of claims'])
    }
  })
  test('over several lines, as far as they go on with it', () => {
    expect(of('COBOL', cobol(' PURPOSE:   READS THE CLAIMS OF THE DAY AND', '            WRITES THE ONES WITH A FAULT', ' INPUT      CLMIN'), 'CLMB010')).toBe('Reads the claims of the day and writes the ones with a fault')
    expect(of('COBOL', cobol(' PURPOSE:', '   CLOSES THE MONTH. IT RUNS AFTER THE LAST PAYMENT.'), 'CLMB010')).toBe('Closes the month')
    expect(of('COBOL', cobol(' FUNCTION: DAILY EDIT OF CLAIMS', ' INPUT FILE CLMIN'), 'CLMB010')).toBe('Daily edit of claims')
  })
  test('the paragraph REMARKS, and a comment of today\'s COBOL', () => {
    expect(of('COBOL', '000100 IDENTIFICATION DIVISION.\n000200 PROGRAM-ID. CLMB010.\n000300 REMARKS.\n000400     PAYS THE CLAIMS THAT WERE\n000500     APPROVED YESTERDAY.\n000600 ENVIRONMENT DIVISION.', 'CLMB010')).toBe('Pays the claims that were approved yesterday')
    expect(of('COBOL', 'identification division.\nprogram-id. quote.\n*> Purpose: works out a quote for a new policy\nprocedure division.', 'QUOTE')).toBe('Works out a quote for a new policy')
  })
  test('the words after its own name', () => {
    expect(of('COBOL', cobol(' CLMB010 - DAILY EDIT OF CLAIMS'), 'CLMB010')).toBe('Daily edit of claims')
    expect(of('COBOL', cobol(' PROGRAM: CLMB010   DAILY EDIT OF CLAIMS'), 'CLMB010')).toBe('Daily edit of claims')
    expect(of('JCL', "//CLMEOD01 JOB (ACME),'J SMITH',CLASS=A\n//*\n//* CLMEOD01: END OF DAY FOR CLAIMS\n//S1 EXEC PGM=CLMB010", 'CLMEOD01')).toBe('End of day for claims')
    // another program's name is not its own
    expect(of('COBOL', cobol(' CLMB020 - DAILY EDIT'), 'CLMB010')).toBeNull()
  })
  test('the first plain line, when nothing speaks against it', () => {
    expect(of('COBOL', cobol('*********', '     DAILY EDIT OF CLAIMS     *', '*********'), 'CLMB010')).toBe('Daily edit of claims')
    expect(of('COBOL', cobol(' CLMB010', ' THIS PROGRAM READS THE CLAIMS FILE AND', ' WRITES A REPORT.'), 'CLMB010')).toBe('This program reads the claims file and writes a report')
    expect(of('PL/I', ' /* RATES OF THE DAY FOR ALL POLICIES */\n RATES: PROC OPTIONS(MAIN);', 'RATES')).toBe('Rates of the day for all policies')
  })
  test('words that are names, numbers or signs stay as they are', () => {
    expect(of('COBOL', cobol(' FUNCTION: LOAD THE DB2 TABLE FROM THE VSAM FILE ACME.POLICY'), 'CLMB010')).toBe('Load the DB2 table from the VSAM file ACME.POLICY')
    expect(of('COBOL', cobol(' FUNCTION: Loads the Policies of Harbour Life'), 'CLMB010')).toBe('Loads the Policies of Harbour Life')
  })
})

describe('nothing rather than something wrong', () => {
  test('who, when, the licence, a list of changes, code in a comment and an address', () => {
    for (const line of [' WRITTEN BY SOMEBODY IN BOSTON', ' COPYRIGHT BY THE ACME INSURANCE COMPANY', ' AUTHOR: SOMEBODY OF THE CLAIMS TEAM', ' 03/12/87 NEW FIELD FOR THE BROKER', ' CHANGE HISTORY OF THIS PROGRAM', ' MOVE A TO B OF THE RECORD', " COPY CLMREC REPLACING X BY Y", ' INPUT FILES: CLAIMS OF THE DAY', ' ask somebody@acme.test about this file', ' CLMB010', ' CLAIMS', '']) {
      expect([line, of('COBOL', cobol(line), 'CLMB010')]).toEqual([line, null])
    }
  })
  test('the name on the card of a job is that of a person as often as not, and a comment below it can be about its first step', () => {
    expect(of('JCL', "//PAYJOB JOB (ACME),'J SMITH',CLASS=A\n//* DELETE THE OLD WORK FILES\n//S1 EXEC PGM=IDCAMS", 'PAYJOB')).toBeNull()
    expect(of('JCL', "//* PAYS THE AGENTS EVERY MONTH\n//PAYJOB JOB (ACME),'J SMITH'\n//S1 EXEC PGM=PAY\n//* FUNCTION: SORTS THE FILE", 'PAYJOB')).toBe('Pays the agents every month')
    expect(of('JCL', "//PAYJOB JOB (ACME)\n//S1 EXEC PGM=PAY\n//* FUNCTION: SORTS THE FILE\n//S2 EXEC PGM=SORT", 'PAYJOB')).toBeNull()
  })
  test('what stands further down is about a paragraph of the program', () => {
    expect(of('COBOL', cobol(), 'CLMB010')).toBeNull()
    expect(of('COBOL', `${cobol()}\n      * FUNCTION: SORTS THE FILE`, 'CLMB010')).toBeNull()
  })
  test('a long one is cut after a word, and an empty file has none', () => {
    const long = of('COBOL', cobol(` FUNCTION: ${'READS CLAIMS '.repeat(4)}`, `           ${'AND POLICIES '.repeat(4)}`, `           ${'AND RATES '.repeat(4)}`), 'CLMB010')!
    expect(long.length).toBeLessThanOrEqual(PURPOSE_CHARS)
    expect(long).toEndWith('…')
    for (const language of ['COBOL', 'PL/I', 'JCL'] as const) expect(of(language, '', 'A')).toBeNull()
  })
})
