/** OLD-3: what somebody is shown beside the lines that a rule was read from. The code is made up. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODE_AROUND_LIMITS, codeAround, declaredIn, filesTakenIn, joinedParts, namesUsed, type CodePart } from '../code-around.ts'

const DEMO = join(import.meta.dir, '../../../../../infra/dev/fixtures/policy-demo')
const demo = (path: string): string => readFileSync(join(DEMO, path), 'utf8')
/** `why name from-to`. */
const said = (parts: readonly CodePart[]): string[] => parts.map((p) => `${p.why} ${p.name} ${p.from}-${p.to}`)
const lineOf = (text: string, words: string): number => text.split('\n').findIndex((l) => l.includes(words)) + 1

/** A program of 600 lines: three paragraphs that matter, and many that do not. */
const LONG = [
  '       IDENTIFICATION DIVISION.',
  '       PROGRAM-ID. LONGONE.',
  '       DATA DIVISION.',
  '       WORKING-STORAGE SECTION.',
  '           COPY RATES.',
  ...Array.from({ length: 150 }, (_, i) => `       01  FILLER-${i}   PIC X.`),
  '       01  LIMITS.',
  '           05  AGE-LIMIT      PIC 99 VALUE 65.',
  '           05  AGE-LEAST      PIC 99 VALUE 18.',
  '       01  POL-STATE          PIC X.',
  "           88  ST-REFUSED     VALUE 'R'.",
  "           88  ST-TAKEN       VALUE 'T'.",
  ...Array.from({ length: 9 }, (_, i) => `       01  LAST-${i}   PIC X.`),
  '       PROCEDURE DIVISION.',
  '       0000-MAIN.',
  '           PERFORM 2100-CHECK-AGE',
  '           GOBACK.',
  ...Array.from({ length: 60 }, (_, i) => [`       1${String(i).padStart(3, '0')}-OTHER.`, '           MOVE 1 TO X1', '           MOVE 2 TO X2', '           MOVE 3 TO X3', '           DISPLAY X1.']).flat(),
  '       2100-CHECK-AGE.',
  '           IF POL-AGE > AGE-LIMIT',
  '              SET ST-REFUSED TO TRUE',
  '              PERFORM 2900-LETTER',
  '           END-IF.',
  '       2900-LETTER.',
  "           MOVE 'TOO OLD' TO LETTER-TEXT",
  '           PERFORM 9000-SEND.',
].join('\n')

describe('codeAround', () => {
  test('a short file is shown whole, also a copybook', () => {
    const code = demo('cobol/CLMPAY02.cbl')
    const at = lineOf(code, 'IF WS-DAYS > 90')
    expect(said(codeAround('cobol/CLMPAY02.cbl', code, [{ from: at, to: at + 1 }]))).toEqual([`evidence CLMPAY02.cbl 1-${code.trimEnd().split('\n').length}`])
    expect(said(codeAround('copybooks/POLREC.cpy', demo('copybooks/POLREC.cpy'), [{ from: 3, to: 3 }]))).toHaveLength(1)
  })

  test('of a long program: the paragraph, what its names mean, what it performs, and who performs it', () => {
    const at = lineOf(LONG, 'IF POL-AGE > AGE-LIMIT')
    const parts = codeAround('LONGONE.cbl', LONG, [{ from: at, to: at + 1 }])
    const shown = parts.map((p) => LONG.split('\n').slice(p.from - 1, p.to).join('\n')).join('\n---\n')
    expect(shown).toContain('AGE-LIMIT      PIC 99 VALUE 65')
    // a condition name comes with the field it belongs to
    expect(shown).toContain('01  POL-STATE          PIC X.')
    expect(shown).toContain("88  ST-REFUSED     VALUE 'R'.")
    expect(shown).toContain('PERFORM 2100-CHECK-AGE\n           GOBACK.')
    expect(shown).toContain("MOVE 'TOO OLD' TO LETTER-TEXT")
    expect(shown).not.toContain('-OTHER.\n')
    expect(shown).not.toContain('FILLER-3 ')
    expect(parts.filter((p) => p.why === 'evidence')).toHaveLength(1)
    expect(parts.find((p) => p.why === 'evidence')!.from).toBe(at - 1)
    expect(parts.some((p) => p.why === 'caller' && p.name === '0000-MAIN')).toBe(true)
    // in the order of the file, and nothing twice
    for (const [i, p] of parts.entries()) if (i > 0) expect(p.from).toBeGreaterThan(parts[i - 1]!.to)
  })

  test('of a long class: the method, its constants, the method it calls and the one that calls it', () => {
    const code = [
      'export const RATES: Record<string, number> = {',
      '  young: 0.02,',
      '  old: 0.05,',
      '}',
      'const LIMIT = 65',
      ...Array.from({ length: 80 }, (_, i) => `export function other${i}(a: number) {\n  const b = a + ${i}\n  return b\n}\n`),
      'function rateFor(age: number) {',
      '  return age > LIMIT ? RATES.old : RATES.young',
      '}',
      ...Array.from({ length: 20 }, (_, i) => `function more${i}() {\n  return ${i}\n}\n`),
      'export function premium(sum: number, age: number) {',
      '  // the rate depends on the age',
      '  const rate = rateFor(age)',
      '  return sum * rate',
      '}',
      'export function offer(person: { sum: number; age: number }) {',
      '  return premium(person.sum, person.age)',
      '}',
    ].join('\n')
    const at = lineOf(code, 'return age > LIMIT')
    const parts = codeAround('src/premium.ts', code, [{ from: at, to: at }])
    const shown = parts.map((p) => code.split('\n').slice(p.from - 1, p.to).join('\n')).join('\n---\n')
    expect(shown).toContain('old: 0.05,\n}')
    expect(shown).toContain('const LIMIT = 65')
    expect(shown).toContain('const rate = rateFor(age)')
    expect(shown).not.toContain('other5')
    expect(parts.find((p) => p.why === 'caller')?.name).toBe('premium')
    const up = codeAround('src/premium.ts', code, [{ from: lineOf(code, 'return sum * rate'), to: lineOf(code, 'return sum * rate') }])
    // what is called is shown whole, as it says what the value is
    expect(up.some((p) => p.name === 'rateFor' && p.why === 'names')).toBe(true)
  })

  test('of a long table some lines before and behind, not all of it', () => {
    const code = ['const TABLE = [', ...Array.from({ length: 600 }, (_, i) => `  [${i}, ${i * 3}],`), ']'].join('\n')
    const [part, ...none] = codeAround('src/table.ts', code, [{ from: 300, to: 302 }])
    expect(none).toEqual([])
    expect(part).toMatchObject({ why: 'evidence', from: 300 - CODE_AROUND_LIMITS.besides, to: 302 + CODE_AROUND_LIMITS.besides })
  })

  test('lines in two places are two parts; lines beyond the end of the file show nothing', () => {
    const [a, b] = [lineOf(LONG, 'IF POL-AGE'), lineOf(LONG, '1005-OTHER')]
    expect(codeAround('LONGONE.cbl', LONG, [{ from: a, to: a }, { from: b, to: b }]).filter((p) => p.why === 'evidence')).toHaveLength(2)
    expect(codeAround('LONGONE.cbl', LONG, [{ from: 9_000, to: 9_001 }])).toEqual([])
    expect(codeAround('a.ts', '', [{ from: 1, to: 1 }])).toEqual([])
    const last = LONG.split('\n').length
    expect(codeAround('LONGONE.cbl', LONG, [{ from: last, to: last + 20 }]).at(-1)!.to).toBe(last)
  })

  test('of what only helps no more than fits: a large table stays out, a smaller one behind it is shown', () => {
    const table = (name: string, rows: number) => [`const ${name} = {`, ...Array.from({ length: rows }, (_, i) => `  k${i}: ${i},`), '}', '']
    const helper = (i: number) => [`function helper${i}(sum: number) {`, ...Array.from({ length: 76 }, (_, j) => `  sum += ${j}`), '  return sum', '}', '']
    const code = [...table('RATES', 5), ...[1, 2, 3, 4, 5].flatMap(helper), 'function fee(sum: number) {', '  return helper1(sum) + helper2(sum) + helper3(sum) + helper4(sum) + helper5(sum) + RATES.k1', '}'].join('\n')
    const at = lineOf(code, 'return helper1(sum)')
    const more = codeAround('src/fee.ts', code, [{ from: at, to: at }]).filter((p) => p.why !== 'evidence')
    const lines = more.reduce((n, p) => n + p.to - p.from + 1, 0)
    expect(lines).toBeLessThanOrEqual(CODE_AROUND_LIMITS.more)
    expect(lines).toBeGreaterThan(CODE_AROUND_LIMITS.more / 2)
  })

  test('three places that call it, and a routine that calls itself is none of them', () => {
    const filler = (i: number) => Array.from({ length: 30 }, (_, j) => `function f${i}x${j}() {\n  return ${j}\n}\n`)
    const code = ['function yearsLeft(age: number) {', '  return age > 65 ? yearsLeft(age - 1) : age', '}', ...[1, 2, 3, 4, 5].flatMap((i) => [...filler(i), `function user${i}() {`, `  return yearsLeft(${i})`, '}', ''])].join('\n')
    const parts = codeAround('src/age.ts', code, [{ from: 2, to: 2 }])
    expect(parts.filter((p) => p.why === 'caller').map((p) => p.name)).toEqual(['user1', 'user2', 'user3'])
    expect(CODE_AROUND_LIMITS.calls).toBe(3)
  })

  test('a program of 20,000 lines is read fast, and shows what fits', () => {
    const big = [LONG, ...Array.from({ length: 4_000 }, (_, i) => `       3${String(i).padStart(4, '0')}-P.\n           IF AGE-LIMIT = ${i}\n              PERFORM 2100-CHECK-AGE\n           END-IF.\n           DISPLAY X1.`)].join('\n')
    const at = lineOf(big, 'IF POL-AGE')
    const before = performance.now()
    const parts = codeAround('LONGONE.cbl', big, [{ from: at, to: at }])
    expect(performance.now() - before).toBeLessThan(1_500)
    expect(parts.filter((p) => p.why === 'caller').length).toBeLessThanOrEqual(CODE_AROUND_LIMITS.calls)
    expect(parts.reduce((n, p) => n + p.to - p.from + 1, 0)).toBeLessThan(CODE_AROUND_LIMITS.more + 100)
  })
})

describe('declaredIn', () => {
  test('a COBOL group with its fields, a field alone, a condition with its field; the first of a name counts', () => {
    const codes = demo('copybooks/POLCODES.cpy')
    const at = lineOf(codes, 'WS-STATE')
    expect(declaredIn('copybooks/POLCODES.cpy', codes, new Set(['st-lapsed']))).toEqual([{ name: 'ST-LAPSED', from: at, to: at + 7, why: 'names' }])
    const record = demo('copybooks/POLREC.cpy')
    expect(said(declaredIn('copybooks/POLREC.cpy', record, new Set(['pol-loan'])))).toEqual([`names POL-LOAN ${lineOf(record, 'POL-LOAN')}-${lineOf(record, 'POL-LOAN')}`])
    expect(declaredIn('copybooks/POLREC.cpy', record, new Set(['policy-record']))[0]).toMatchObject({ from: 2, to: record.trimEnd().split('\n').length })
    // one name in two records
    const twice = ['       01  OLD-POL.', '           05  RATE   PIC 9.', '       01  NEW-POL.', '           05  RATE   PIC 99.'].join('\n')
    expect(said(declaredIn('copybooks/TWICE.cpy', twice, new Set(['rate'])))).toEqual(['names RATE 2-2'])
  })

  test('constants and tables of other languages', () => {
    const found = (path: string, code: string, name: string) => declaredIn(path, code, new Set([name.toLowerCase()])).map((p) => code.split('\n').slice(p.from - 1, p.to).join('\n'))
    expect(found('A.java', 'class A {\n  private static final int DAYS_TO_THINK = 30;\n}', 'DAYS_TO_THINK')).toEqual(['  private static final int DAYS_TO_THINK = 30;'])
    expect(found('a.py', 'X = 1\nRATES = {\n    "a": 1,\n    "b": 2,\n}\nY = 2', 'RATES')).toEqual(['RATES = {\n    "a": 1,\n    "b": 2,\n}'])
    expect(found('a.c', '#define MAX_AGE 65\n', 'MAX_AGE')).toEqual(['#define MAX_AGE 65'])
    expect(found('a.asm', 'LIMIT    EQU   65\n         END', 'LIMIT')).toEqual(['LIMIT    EQU   65'])
    expect(found('application.yml', 'reminder:\n  after-days: 14\n', 'after-days')).toEqual(['  after-days: 14'])
    // the first of a name counts, also of two methods with one name
    expect(found('a.ts', 'function rate(age: number) {\n  return age\n}\n\nfunction rate(age: string) {\n  return 0\n}\n', 'rate')).toEqual(['function rate(age: number) {\n  return age\n}\n'])
    expect(found('a.py', 'LIMIT = 65\nLIMIT = 60', 'LIMIT')).toEqual(['LIMIT = 65'])
    // a line that no person wrote is not shown
    expect(found('a.js', `const LIMIT = 65;${'a();'.repeat(100)}`, 'LIMIT')).toEqual([])
    // a use is no declaration
    expect(found('a.ts', 'if (limit === 5) run(limit)\nx.limit == 4\n', 'limit')).toEqual([])
  })
})

describe('names and files', () => {
  test('the names of some lines, without the words of the language', () => {
    const code = demo('cobol/CLMPAY02.cbl')
    const at = lineOf(code, "CALL 'DATEMON'")
    expect([...namesUsed('cobol/CLMPAY02.cbl', code, [{ from: at, to: at + 1 }])].toSorted()).toEqual(['cl-cause', 'cl-death-date', 'datemon', 'pol-start-date', 'ws-months'])
    // a paragraph's number is a part of its name
    expect(namesUsed('cobol/CLMPAY02.cbl', code, [{ from: lineOf(code, 'PERFORM 1000-OPEN-CURSOR'), to: lineOf(code, 'PERFORM 1000-OPEN-CURSOR') }])).toEqual(new Set(['1000-open-cursor']))
  })

  test('the files that a file takes in', () => {
    expect([...filesTakenIn('cobol/CLMPAY02.cbl', demo('cobol/CLMPAY02.cbl'))].toSorted()).toEqual(['errarea', 'polrec', 'sqlca'])
    expect([...filesTakenIn('a.ts', "import { RATES } from './rates.ts'\nimport x from \"../lib/tax\"\nconst y = require('./old.js')\nexport * from './more'\nimport {\n  a,\n} from './many'")].toSorted()).toEqual(['many', 'more', 'old', 'rates', 'tax'])
    expect([...filesTakenIn('a.py', 'from .rates import X\nimport app.tax\n')].toSorted()).toEqual(['app', 'rates', 'tax'])
    expect(filesTakenIn('A.java', 'import life.harbour.portal.DiscountTable;\n').has('discounttable')).toBe(true)
    expect([...filesTakenIn('a.c', '#include "rates.h"\n#include <stdio.h>\n')]).toEqual(['rates', 'stdio'])
    expect([...filesTakenIn('A.pli', ' %INCLUDE SYSLIB(RATES);\n')]).toEqual(['rates'])
  })

  test('parts that touch become one, and evidence stays evidence', () => {
    expect(joinedParts([{ name: 'b', from: 5, to: 9, why: 'evidence' }, { name: 'a', from: 1, to: 4, why: 'names' }, { name: 'c', from: 20, to: 21, why: 'caller' }, { name: 'd', from: 6, to: 7, why: 'names' }])).toEqual([
      { name: 'b', from: 1, to: 9, why: 'evidence' },
      { name: 'c', from: 20, to: 21, why: 'caller' },
    ])
  })
})
