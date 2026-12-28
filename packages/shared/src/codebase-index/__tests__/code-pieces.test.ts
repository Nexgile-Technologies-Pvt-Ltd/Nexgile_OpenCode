/**
 * OLD-2: a file cut into the paragraphs, functions and steps of which somebody can say whether they are about the business.
 * The code is made up; the larger files are those of the two made-up old systems (`infra/dev/fixtures/{policy,bank}-demo`).
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CODE_PIECE_LIMITS, codeFileOf, codePieces, isCodeToSort, likeName, pieceText, type CodePiece } from '../code-pieces.ts'

const FIXTURES = join(import.meta.dir, '../../../../../infra/dev/fixtures')
const text = (s: string): string => s.replace(/^\n/, '')
/** `kind name from-to`, with its part. */
const said = (pieces: readonly CodePiece[]): string[] => pieces.map((p) => `${p.kind} ${p.name} ${p.from}-${p.to}${p.part ? ` ${p.part.nth}/${p.part.of}` : ''}`)
const pieces = (path: string, code: string): string[] => said(codePieces(path, text(code)))

/** Every line with something on it is in exactly one piece, in order. */
function expectWhole(path: string, code: string): CodePiece[] {
  const found = codePieces(path, code)
  const lines = code.split(/\r\n|\r|\n/)
  const seen = new Array<number>(lines.length).fill(0)
  let last = 0
  for (const p of found) {
    expect(p.from).toBeGreaterThan(last)
    expect(p.to).toBeGreaterThanOrEqual(p.from)
    expect(p.to).toBeLessThanOrEqual(lines.length)
    expect(p.name).not.toBe('')
    expect(p.name.length).toBeLessThanOrEqual(CODE_PIECE_LIMITS.nameChars)
    expect(p.to - p.from + 1).toBeLessThanOrEqual(CODE_PIECE_LIMITS.lines)
    last = p.to
    for (let i = p.from; i <= p.to; i++) seen[i - 1]!++
  }
  expect(seen.filter((n) => n > 1)).toEqual([])
  return found
}

const COBOL = `
       IDENTIFICATION DIVISION.
       PROGRAM-ID. PAYPREM.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
       01  WS-EOF                  PIC X VALUE 'N'.
       01  WS-LIMIT                PIC 9(5) VALUE 65.
       PROCEDURE DIVISION.
       0000-MAIN.
           PERFORM 1000-OPEN THRU 1000-EXIT
           PERFORM 2000-CHECK
           STOP RUN.
      * Opens the files.
       1000-OPEN.
           OPEN INPUT POLICIES.
       1000-EXIT.
           EXIT.
      *----------------------------------------------------------------
      * Nobody older than the limit.
      *----------------------------------------------------------------
       2000-CHECK.
           IF AGE > WS-LIMIT
              MOVE 'R' TO STATUS-CODE
           END-IF.
`

describe('what one piece is', () => {
  test('a COBOL program: its data, and each paragraph with the comment above it', () => {
    expect(pieces('src/PAYPREM.cbl', COBOL)).toEqual([
      'declarations PAYPREM.cbl 1-6',
      'paragraph 0000-MAIN 7-11',
      'paragraph 1000-OPEN 12-16',
      'paragraph 2000-CHECK 17-23',
    ])
  })

  test('a header is shown with the first piece below it, and is not in its words: another piece in front changes nothing', () => {
    const fee = '       2000-FEE.\n           ADD 5 TO FEE.\n'
    const code = (more: string) => codePieces('A.cbl', `       PROCEDURE DIVISION.\n${more}${fee}`)
    const [alone] = code('')
    const [first, second] = code('       1000-OPEN.\n           OPEN INPUT X.\n')
    expect([alone!.name, alone!.from, alone!.words]).toEqual(['2000-FEE', 1, '2000-FEE.\nADD 5 TO FEE.'])
    expect([first!.from, first!.words, second!.words]).toEqual([1, '1000-OPEN.\nOPEN INPUT X.', alone!.words])
    // the same for the line of a class, and for the job of a step
    const words = (path: string, text: string) => codePieces(path, text).map((p) => p.words)
    expect(words('A.java', 'public class A {\n    int one() {\n        return 1;\n    }\n}\n')[0]).toBe('int one() {\nreturn 1;\n}\n}')
    expect(words('A.jcl', '//NIGHT    JOB (A),CLASS=A\n//STEP1    EXEC PGM=PAY\n')).toEqual(['//STEP1 EXEC PGM=PAY'])
  })

  test('sections: a header alone belongs to its first paragraph, and names what stands in it', () => {
    expect(pieces('A.cbl', `
       IDENTIFICATION DIVISION.
       PROGRAM-ID. A.
       PROCEDURE DIVISION.
       CHECK-IT SECTION.
       0100-AGE.
           IF AGE < 18 MOVE 'R' TO S.
       0200-SUM.
           IF SUM-INSURED > 500000 MOVE 'R' TO S.
       PRINT-IT SECTION.
           DISPLAY S.
`)).toEqual(['declarations A.cbl 1-2', 'paragraph CHECK-IT.0100-AGE 3-6', 'paragraph CHECK-IT.0200-SUM 7-8', 'section PRINT-IT 9-10'])
  })

  test('a job: one piece for each step, with the lines that belong to it', () => {
    expect(pieces('NIGHT.jcl', `
//NIGHT    JOB (LIFE),'NIGHT RUN',CLASS=A
//* sorts by contract
//SORTIT   EXEC PGM=SORT
//SYSIN    DD *
  SORT FIELDS=(1,10,CH,A)
/*
//CALC     EXEC PGM=PAYPREM
//POLICIES DD DSN=LIFE.POL,DISP=SHR
`)).toEqual(['step NIGHT.SORTIT 1-6', 'step NIGHT.CALC 7-8'])
  })

  test('Java: methods, also those without a word in front of them, and constructors, with annotations and comments', () => {
    expect(pieces('src/Claims.java', `
package life;

import java.util.List;

public class Claims {
    private static final int DAYS = 90;

    Claims(Clock clock) {
        this.clock = clock;
    }

    /** In time? */
    @Override
    public boolean inTime(int days) {
        return days <= DAYS;
    }

    List<String> papers(
        Claim claim) {
        if (claim.dead()) {
            return List.of("certificate");
        }
        return List.of();
    }
}
`)).toEqual(['declarations Claims.java 1-7', 'function Claims.Claims 8-11', 'function Claims.inTime 12-17', 'function Claims.papers 18-25'])
  })

  test('a call over several lines and a control word are no methods', () => {
    const found = pieces('src/A.java', `
class A {
    void run() {
        service.call(
            a, b);
        if (a
            && b) {
            stop();
        }
        for (int i = 0; i < 3; i++) {
            step(i);
        }
        return new A(
            1) {
        };
    }
}
`)
    expect(found).toEqual(['function A.run 1-16'])
  })

  test('TypeScript and Python: a function inside a function belongs to it, and so does the one import above', () => {
    expect(pieces('src/fees.ts', `
import { x } from './x'

export function fee(age: number): number {
  function young() {
    return age < 25
  }
  return young() ? 2 : 1
}

export const print = () => {
  console.log(fee(3))
}
`)).toEqual(['function fee 1-9', 'function print 10-12'])
    expect(pieces('fees.py', `
import os

# who pays more
@cached
def fee(age):
    def young():
        return age < 25
    return 2 if young() else 1


def main():
    print(fee(3))
`)).toEqual(['function fee 1-10', 'function main 11-12'])
  })

  test('a copybook, a script and a file with nothing that has a name are one piece', () => {
    expect(pieces('copy/STATUS.cpy', '\n       01  STATUS-CODE PIC X.\n           88  ACTIVE VALUE \'A\'.\n')).toHaveLength(1)
    expect(pieces('run.sh', '\n#!/bin/sh\ncp a b\n')).toEqual(['lines run.sh 1-2'])
  })

  test('nothing to sort: an empty file, only empty lines, only comments', () => {
    expect(codePieces('A.cbl', '')).toEqual([])
    expect(codePieces('a.ts', '\n\n  \n')).toEqual([])
    expect(codePieces('a.ts', '// nothing\n// here\n')).toEqual([])
  })

  test('lines that end as on Windows give the same pieces and the same words', () => {
    expect(codePieces('src/PAYPREM.cbl', text(COBOL).replaceAll('\n', '\r\n'))).toEqual(codePieces('src/PAYPREM.cbl', text(COBOL)))
  })
})

describe('long pieces', () => {
  const long = (n: number) => `       IDENTIFICATION DIVISION.\n       PROGRAM-ID. BIG.\n       PROCEDURE DIVISION.\n       0000-ALL.\n${Array.from({ length: n }, (_, i) => `           ADD ${i} TO WS-SUM${i % 40 === 39 ? '.\n' : ''}`).join('\n')}\n`

  test('3,000 lines in one paragraph are cut into parts at empty lines', () => {
    const code = long(3_000)
    const found = expectWhole('BIG.cbl', code)
    const parts = found.filter((p) => p.name === '0000-ALL')
    expect(parts.length).toBeGreaterThan(12)
    expect(parts.map((p) => p.part)).toEqual(parts.map((_, i) => ({ nth: i + 1, of: parts.length })))
    const lines = code.split('\n')
    for (const p of parts.slice(0, -1)) expect(lines[p.to - 1]!.trim()).toBe('')
    expect(found.reduce((n, p) => n + p.codeLines, 0)).toBe(3_004)
  })

  test('very long lines are cut by their characters, and one line longer than a piece stays one', () => {
    const wide = `export function f() {\n${Array.from({ length: 60 }, () => `  a('${'x'.repeat(1_500)}')`).join('\n')}\n}\n`
    for (const p of expectWhole('gen.ts', wide)) expect(wide.split('\n').slice(p.from - 1, p.to).join('\n').length).toBeLessThanOrEqual(CODE_PIECE_LIMITS.chars)
    const one = codePieces('min.ts', `var a='${'y'.repeat(200_000)}'\nvar b=1\n`)
    expect(said(one)).toEqual(['lines min.ts 1-1 1/2', 'lines min.ts 2-2 2/2'])
  })

  test('100,000 lines take under two seconds', () => {
    const code = `       IDENTIFICATION DIVISION.\n       PROGRAM-ID. HUGE.\n       PROCEDURE DIVISION.\n${Array.from({ length: 10_000 }, (_, i) => `       P${i}.\n${'           ADD 1 TO WS-SUM\n'.repeat(8)}           CONTINUE.\n`).join('')}`
    const begin = performance.now()
    expect(codePieces('HUGE.cbl', code)).toHaveLength(10_001)
    expect(performance.now() - begin).toBeLessThan(2_000)
  })
})

describe('the words of a piece', () => {
  const wordsOf = (code: string) => codePieces('src/PAYPREM.cbl', text(code)).map((p) => p.words)

  test('one changed paragraph changes the words of one piece', () => {
    const [before, after] = [wordsOf(COBOL), wordsOf(COBOL.replace("MOVE 'R'", "MOVE 'X'"))]
    expect(after).toHaveLength(before.length)
    expect(after.map((w, i) => w !== before[i])).toEqual([false, false, false, true])
  })

  test('lines above a piece move it and leave its words as they are', () => {
    const moved = COBOL.replace('       01  WS-LIMIT', '       01  WS-NEW                  PIC X.\n       01  WS-LIMIT')
    expect(wordsOf(moved).slice(1)).toEqual(wordsOf(COBOL).slice(1))
  })

  test('the numbers on the cards and other spacing do not count', () => {
    const numbered = text(COBOL).split('\n').map((l, i) => (l === '' ? l : `${String(i * 100).padStart(6, '0')}${l.slice(6).padEnd(66)}PAY00010`)).join('\n')
    expect(codePieces('src/PAYPREM.cbl', numbered).map((p) => p.words)).toEqual(wordsOf(COBOL))
    expect(wordsOf(COBOL.replace('MOVE \'R\' TO', 'MOVE   \'R\'   TO'))).toEqual(wordsOf(COBOL))
  })
})

describe('what is code to sort', () => {
  test('programs, jobs, scripts, pages and database code are; settings, data, documents and styles are not', () => {
    for (const path of ['a.cbl', 'b.CPY', 'c.jcl', 'd.pli', 'e.rpgle', 'f.asm', 'g.java', 'h.ts', 'i.py', 'j.sh', 'k.sql', 'l.pkb', 'm.html', 'n.cs']) expect([path, isCodeToSort(path)]).toEqual([path, true])
    for (const path of ['a.json', 'b.yaml', 'c.md', 'd.css', 'e.csv', 'f.png', 'g.xml', 'package-lock.json', 'h.svg', 'i.proto']) expect([path, isCodeToSort(path)]).toEqual([path, false])
  })

  test('a member without an ending is what its lines say', () => {
    expect(isCodeToSort('LIFE.SRC/PAYPREM')).toBe(true)
    expect(isCodeToSort('LIFE.SRC/PAYPREM', text(COBOL).split('\n'))).toBe(true)
    expect(isCodeToSort('LIFE.SRC/NOTES', ['Dear colleague,', 'the run is late.'])).toBe(false)
  })
})

describe('what a file of an old system is', () => {
  const unitOf = (path: string, code: string) => {
    const { language, unit } = codeFileOf(path, text(code))
    return `${language}: ${unit}`
  }

  test('a COBOL program is one, and a copybook is none', () => {
    expect(unitOf('PAYPREM.cbl', COBOL)).toBe('COBOL: program')
    expect(unitOf('LIFE.SRC/PAYPREM', COBOL)).toBe('COBOL: program')
    expect(unitOf('POLREC.cpy', '\n       01  POLICY-RECORD.\n           05  POL-NO  PIC X(10).\n')).toBe('COBOL: null')
  })

  test('two programs in one file count once', () => {
    expect(unitOf('TWO.cbl', `${COBOL}       END PROGRAM PAYPREM.\n${text(COBOL).replace('PAYPREM', 'PAYDUE')}`)).toBe('COBOL: program')
  })

  test('a job is one, and a procedure that jobs run is none', () => {
    expect(unitOf('NIGHT.jcl', "\n//NIGHT    JOB (ACCT),'NIGHT RUN'\n//STEP010  EXEC PGM=PAYPREM\n")).toBe('JCL: job')
    expect(unitOf('SORTPROC.jcl', '\n//SORTPROC PROC\n//SORT01   EXEC PGM=SORT\n//         PEND\n')).toBe('JCL: null')
  })

  test('assembler: a control section is a program, a macro is none', () => {
    expect(unitOf('CHK.asm', '\nCHK      CSECT\n         STM   14,12,12(13)\n         BR    14\n         END\n')).toBe('Assembler: program')
    expect(unitOf('SAVE.asm', '\n         MACRO\n&LABEL   SAVEALL\n&LABEL   STM   14,12,12(13)\n         MEND\n')).toBe('Assembler: null')
  })

  test('PL/I, RPG, CL and REXX: every file that is called by its name, and nothing that others include', () => {
    expect(unitOf('RATE.pli', '\n RATE: PROCEDURE OPTIONS(MAIN);\n   PUT LIST (1);\n END RATE;\n')).toBe('PL/I: program')
    expect(unitOf('SUB.pli', '\n SUB: PROCEDURE(A);\n   A = 1;\n END SUB;\n')).toBe('PL/I: program')
    expect(unitOf('REC.pli', '\n DECLARE 1 POLICY, 2 NO CHAR(10);\n')).toBe('PL/I: null')
    expect(unitOf('ORDERS.rpgle', '**free\ndcl-s total packed(9:2);\ntotal = 1;\n')).toBe('RPG: program')
    expect(unitOf('ORDERS_H.rpgleinc', '**free\ndcl-pr total packed(9:2);\nend-pr;\n')).toBe('RPG: null')
    expect(unitOf('ORDERS.rpgle', ' \n')).toBe('RPG: null')
    expect(unitOf('START.clle', 'PGM\nCALL PGM(ORDERS)\nENDPGM\n')).toBe('IBM i CL: program')
    expect(unitOf('CLEAN.rexx', '/* REXX */\nsay 1\n')).toBe('REXX: program')
  })

  test('code of other systems is no program of a mainframe, and what nothing says is without a language', () => {
    expect(unitOf('Claim.java', 'class Claim { void pay() {} }')).toBe('Java: null')
    expect(unitOf('run.sh', 'echo 1')).toBe('Shell: null')
    expect(unitOf('LIFE.SRC/NOTES', 'Dear colleague,\nthe run is late.')).toBe(': null')
    expect(unitOf('empty.cbl', '')).toBe('COBOL: null')
  })

  test('the made-up policy system: ten programs and two of assembler, and two jobs', () => {
    const root = join(FIXTURES, 'policy-demo')
    const units = (readdirSync(root, { recursive: true }) as string[])
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => statSync(join(root, p)).isFile() && isCodeToSort(p))
      .map((p) => unitOf(p, readFileSync(join(root, p), 'latin1')))
    const count = (which: string) => units.filter((u) => u === which).length
    expect({ cobol: count('COBOL: program'), copybooks: count('COBOL: null'), assembler: count('Assembler: program'), jobs: count('JCL: job') }).toEqual({ cobol: 10, copybooks: 3, assembler: 2, jobs: 2 })
  })
})

test('the name that pieces are called alike by has no number and no class', () => {
  expect(likeName('paragraph', '9000-CLOSE-FILES')).toBe('close-files')
  expect(likeName('paragraph', 'A100-CLOSE-FILES')).toBe('close-files')
  expect(likeName('function', 'Database.close')).toBe('close')
  expect(likeName('step', 'NIGHT.SORT01')).toBe('sort')
  expect(likeName('declarations', 'A.cbl')).toBe('')
  expect(likeName('lines', 'run.sh')).toBe('')
  // nothing but a number: alike to nothing
  expect(likeName('paragraph', '1000')).toBe('')
})

test('of a very long line only its start is shown', () => {
  expect(pieceText(`a\n${'b'.repeat(1_500)}\nc`, { from: 2, to: 2 })).toBe(`${'b'.repeat(1_000)}…`)
  expect(pieceText('a\r\nb\r\nc', { from: 2, to: 3 })).toBe('b\nc')
})

describe('the made-up old systems', () => {
  for (const [system, count] of [['policy-demo', 159], ['bank-demo', 30], ['payroll-demo', 14]] as const) {
    test(`${system}: every line of code is in one piece`, () => {
      const root = join(FIXTURES, system)
      let found = 0
      for (const path of (readdirSync(root, { recursive: true }) as string[]).map((p) => p.replaceAll('\\', '/'))) {
        if (path.includes('src/test/') || !statSync(join(root, path)).isFile()) continue
        const code = readFileSync(join(root, path), 'latin1')
        if (isCodeToSort(path, code.split('\n'))) found += expectWhole(path, code).length
      }
      expect(found).toBe(count)
    })
  }
})
