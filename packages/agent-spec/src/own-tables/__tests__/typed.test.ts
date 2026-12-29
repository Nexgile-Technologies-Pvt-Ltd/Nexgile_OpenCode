import { describe, expect, test } from 'bun:test'
import { textOfRows, typedMadeUp, typedRowsBack } from '../index.ts'

describe('rows that somebody types', () => {
  test('have a tab, a semicolon or a comma between their values, as the first line says', () => {
    for (const between of ['\t', ';', ',']) {
      expect(typedRowsBack(`DE${between}300.50\r\nAT${between}50\n`)).toEqual({ ok: true, rows: [['DE', '300.50'], ['AT', '50']] })
    }
    // a comma inside of a value is none between two
    expect(typedRowsBack('Vienna\t1,5\nBonn\t2')).toEqual({ ok: true, rows: [['Vienna', '1,5'], ['Bonn', '2']] })
    expect(typedRowsBack('"a;b",2')).toEqual({ ok: true, rows: [['a;b', '2']] })
  })

  test('nothing between two signs is no value, and nothing at all is no row', () => {
    expect(typedRowsBack('DE,\n,3\n\n')).toEqual({ ok: true, rows: [['DE', null], [null, '3']] })
    expect(typedRowsBack('  \n')).toEqual({ ok: true, rows: [] })
    expect(typedRowsBack('1\n""\n   \n2')).toEqual({ ok: true, rows: [['1'], [null], ['2']] })
    expect(typedRowsBack('')).toEqual({ ok: true, rows: [] })
  })

  test('come back out of the text that is made of them', () => {
    const rows = [['Linz, Vienna', '12'], ['a;b', null], [null, null], ['say "yes"', 'two\nlines'], ['x\ty', '-3.50'], [null, 'only']]
    expect(typedRowsBack(textOfRows(rows))).toEqual({ ok: true, rows })
    expect(textOfRows([[1, true, null]])).toBe('1,true,')
  })

  test('a quotation mark that is never closed is said with its line', () => {
    expect(typedRowsBack('DE,1\nAT,"2')).toEqual({ ok: false, line: 2, why: 'broken' })
    expect(typedMadeUp('country,city\nDE,"Bonn" x')).toEqual({ ok: false, line: 2, why: 'broken' })
  })
})

describe('the rows of a business object', () => {
  test('are named by the first line, and an empty cell is left out', () => {
    expect(typedMadeUp('country; amount ;note\nDE;1.5;\n;2\nAT')).toEqual({ ok: true, rows: [{ country: 'DE', amount: '1.5' }, { amount: '2' }, { country: 'AT' }] })
    expect(typedMadeUp('')).toEqual({ ok: true, rows: [] })
    expect(typedMadeUp('country,amount')).toEqual({ ok: true, rows: [] })
  })

  test('need a name for each value, and each name once', () => {
    expect(typedMadeUp('country,\nDE,1')).toEqual({ ok: false, line: 1, why: 'no_name' })
    expect(typedMadeUp('country,country\nDE,1')).toEqual({ ok: false, line: 1, why: 'same_name' })
    expect(typedMadeUp('country,amount\nDE,1\nAT,1,2')).toEqual({ ok: false, line: 3, why: 'too_many' })
  })

  test('a name like that of a property of every object is a name like others', () => {
    const typed = typedMadeUp('__proto__,constructor\n1,2')
    expect(typed.ok && Object.keys(typed.rows[0]!)).toEqual(['__proto__', 'constructor'])
  })
})
