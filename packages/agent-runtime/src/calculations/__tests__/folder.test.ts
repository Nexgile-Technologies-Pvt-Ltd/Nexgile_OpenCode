import { describe, expect, test } from 'bun:test'
import { whyNoName } from '../../box/names.ts'
import { idFrom } from '../ids.ts'
import { type FolderFile, nameInFolder, withFiles } from '../index.ts'

describe('the name of a file of the case in the folder', () => {
  test('is its own one, wherever a program can use it', () => {
    for (const name of ['Rechnung März.xlsx', 'bills 2027.csv', 'データ.csv', 'a.b.c.pdf', 'no-ending']) expect(nameInFolder(name, new Set())).toBe(name)
  })

  test('is another one when a file of that name lies there', () => {
    expect(nameInFolder('bill.pdf', new Set(['bill.pdf']))).toBe('bill-2.pdf')
    expect(nameInFolder('bill.pdf', new Set(['bill.pdf', 'bill-2.pdf']))).toBe('bill-3.pdf')
    expect(nameInFolder('input.json', new Set(['input.json']))).toBe('input-2.json')
  })

  test('is cut between two letters when it is too long, and keeps its ending', () => {
    expect(nameInFolder('ä'.repeat(100) + '.csv', new Set())).toBe('ä'.repeat(58) + '.csv')
    expect(nameInFolder('😀'.repeat(300) + '.xlsx', new Set())).toBe('😀'.repeat(28) + '.xlsx')
  })

  test('says that only the text of a made-up file is there', () => {
    expect(nameInFolder('bill.pdf', new Set(), true)).toBe('bill.pdf.txt')
    for (const name of ['bill.csv', 'letter.txt', 'page.html', 'data.json']) expect(nameInFolder(name, new Set(), true)).toBe(name)
  })

  test('is always one that a box takes, whatever somebody has called the file', () => {
    const given = ['../../etc/passwd', '..', '.', '', '/', 'a/b\\c.csv', '-rf', '\u0000.csv', '\u202egnp.exe', 'x'.repeat(5000) + '.csv', '😀'.repeat(300) + '.xlsx', ' .csv', '.bashrc', 'a\nb.csv', '<b>.csv', "a'; drop table files;--.csv", 'CON', 'e\u0301.csv']
    const taken = new Set<string>()
    for (const one of [...given, ...given]) {
      const name = nameInFolder(one, taken)
      expect({ one, why: whyNoName(name) }).toEqual({ one, why: null })
      expect(taken.has(name)).toBe(false)
      taken.add(name)
    }
  })
})

test('what a program has written stands in the place of what had the same name', () => {
  const file = (name: string, digest: string): FolderFile => ({ name, bytes: 1, digest, from: { kind: 'case', id: digest } })
  const before = [file('a', '1'), file('b', '2')]
  expect(withFiles(before, [file('b', '3'), file('c', '4')]).map(({ name, digest }) => name + digest)).toEqual(['a1', 'b3', 'c4'])
  expect(before.map(({ digest }) => digest)).toEqual(['1', '2'])
})

test('the number of a file is made from what it is of, and two different things never get the same one', () => {
  expect(idFrom('file', ['a', 'b'])).toBe(idFrom('file', ['a', 'b']))
  expect(new Set([['a', 'b'], ['ab', ''], ['', 'ab'], ['a', 'b', ''], ['a,b'], ['a"b']].map((parts) => idFrom('file', parts))).size).toBe(6)
  expect(idFrom('obs', ['a'])).toMatch(/^obs-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/)
})
