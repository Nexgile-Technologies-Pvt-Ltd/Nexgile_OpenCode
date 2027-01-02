/** How a knowledge base is divided into files, and what its documents are called in them. */
import { describe, expect, test } from 'bun:test'
import { partsOf, placeOf } from '../whole.ts'

const of = (...bytes: number[]) => bytes.map((one, at) => ({ name: `d${at + 1}`, bytes: one }))

describe('The parts of a base', () => {
  test('are as few as it takes, one behind the other, and hold each document once', () => {
    expect(partsOf(of(4, 4, 4), { documents: 10, bytes: 8 })).toEqual([{ after: null, to: 'd2', documents: 2, bytes: 8 }, { after: 'd2', to: 'd3', documents: 1, bytes: 4 }])
    expect(partsOf(of(1, 1, 1, 1, 1), { documents: 2, bytes: 100 }).map(({ after, to, documents }) => [after, to, documents])).toEqual([[null, 'd2', 2], ['d2', 'd4', 2], ['d4', 'd5', 1]])
    expect(partsOf([], { documents: 2, bytes: 8 })).toEqual([])
  })
  test('give a document that is larger than a part one of its own', () => {
    expect(partsOf(of(1, 20, 1), { documents: 10, bytes: 8 }).map(({ to, documents, bytes }) => [to, documents, bytes])).toEqual([['d1', 1, 1], ['d2', 1, 20], ['d3', 1, 1]])
  })
})

describe('The name of a file in the archive', () => {
  test.each([
    ['rules.pdf', '00007 rules.pdf'],
    ['travel/hotels 2027.docx', '00007 hotels 2027.docx'],
    // it leads to no other folder, also on Windows
    ['../../etc/passwd', '00007 passwd'],
    ['..\\..\\start.bat', '00007 start.bat'],
    ['C:\\rules?.txt', '00007 rules_.txt'],
    ['a\u0000b\u202egpj.exe', '00007 a_b_gpj.exe'],
    ['CON', '00007 CON'],
    ['rules. . ', '00007 rules'],
    ['..', '00007 file'],
    ['.pdf', '00007 pdf'],
    ['travel/', '00007 file'],
    ['Reisekosten für Köln.pdf'.normalize('NFD'), '00007 Reisekosten für Köln.pdf'],
    ['規則.pdf', '00007 規則.pdf'],
    [`${'🙂'.repeat(200)}.pdf`, `00007 ${'🙂'.repeat(80)}.pdf`],
  ])('%j becomes %j', (name, is) => expect(placeOf(7, name)).toBe(`documents/${is}`))
})
