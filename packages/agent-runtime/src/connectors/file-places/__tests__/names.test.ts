/** What a file and a folder can be called over there, and what a call about files asks for. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { isCalled, nameThere, type NameRules, numbered, partsOfName } from '../names.ts'
import { fileCallIn, openedBy, workOf } from '../operation.ts'
import { given, ID } from './things.ts'

const rules = (more: Partial<NameRules> = {}): NameRules => ({ signs: /[:*]/g, end: /[. ]+$/, isTaken: (name) => name.toLowerCase() === 'con', most: 20, length: (name) => name.length, ...more })

describe('a name over there', () => {
  test.each([
    ['Contract.pdf', 'Contract.pdf'], ['a/b\\c.txt', 'a_b_c.txt'], ['../../etc/passwd', '.._.._etc_passwd'], ['a:b*c.txt', 'a_b_c.txt'], ['CON', '_CON'], ['', 'file'], ['   ', 'file'], ['...', 'file'],
    [' a.txt ', 'a.txt'], ['a.txt. .', 'a.txt'], ['a\u0000b\nc.txt', 'a_b_c.txt'], ['gnp\u202Efdp.exe', 'gnp_fdp.exe'], ['u\u0308.txt', 'ü.txt'], [`${'x'.repeat(30)}.pdf`, `${'x'.repeat(16)}.pdf`], [`${'😀'.repeat(20)}.pdf`, `${'😀'.repeat(8)}.pdf`],
    ['.htaccess', '.htaccess'], ['a.averyveryverylongendingthatisnone', 'a.averyveryverylonge'],
  ])('%j becomes %j', (name, there) => {
    expect(nameThere(name, rules())).toBe(there)
  })
  test('may end with a point where the system takes one, and is never a folder', () => {
    const { end: _, ...free } = rules()
    expect(['Miller Ltd.', '..', '.', '', ' a. '].map((name) => nameThere(name, free))).toEqual(['Miller Ltd.', 'file', 'file', 'file', 'a.'])
  })
  test('has its length in bytes where the system counts them', () => {
    const inBytes = rules({ length: (name) => Buffer.byteLength(name) })
    expect(nameThere(`${'ü'.repeat(30)}.txt`, inBytes)).toBe(`${'ü'.repeat(8)}.txt`)
    expect(Buffer.byteLength(numbered(`${'ü'.repeat(8)}.txt`, 12, inBytes))).toBeLessThanOrEqual(20)
  })
  test('gets its number in front of its ending, and stays short enough', () => {
    expect([numbered('Contract.pdf', 2, rules()), numbered('Contract', 10, rules()), numbered('a.tar.gz', 3, rules()), numbered(`${'x'.repeat(16)}.pdf`, 2, rules())]).toEqual(['Contract (2).pdf', 'Contract (10)', 'a.tar (3).gz', `${'x'.repeat(12)} (2).pdf`])
    expect(partsOfName('.env')).toEqual(['.env', ''])
  })
})

describe('a name that is looked for', () => {
  test.each([
    ['Contract.pdf', 'contract.PDF', true], ['Contract.pdf', '*.pdf', true], ['Contract.pdf.zip', '*.pdf', false], ['Contract 2026-01.pdf', 'contract*2026*.pdf', true], ['Contract.pdf', '*', true], ['a', 'a*a', false], ['aa', 'a*a', true],
    ['abcabc', 'a*c*c', true], ['abc', 'a*c*c', false], ['a.b', 'a?b', false], ['a+b.txt', 'a+*', true], ['aXb', 'a.b', false], ['u\u0308.txt', 'Ü*', true],
  ])('%j is called %j: %p', (name, pattern, is) => {
    expect(isCalled(name, pattern)).toBe(is)
  })
  test('is found in a moment, also with many "*" in a long name', () => {
    const began = performance.now()
    expect(isCalled('a'.repeat(50_000), `${'a*'.repeat(5_000)}b`)).toBe(false)
    expect(performance.now() - began).toBeLessThan(500)
  })
})

describe('what a call asks for', () => {
  const work = (operation: JsonObject, input: JsonObject = {}, way: 'read' | 'write' = 'write') => workOf(fileCallIn(operation, way)!, { input: { letter: ID, ...input }, ...given() })
  const PUT = { put: '${input.letter}', into: 'Claims' }

  test('a folder is written with its parts, or comes from one value as a whole', () => {
    const folderOf = (into: string, input: JsonObject = {}) => (work({ ...PUT, into }, input) as unknown as { place: { folder: string[] } }).place.folder
    expect(folderOf('Claims/2026')).toEqual(['Claims', '2026'])
    expect(folderOf('/')).toEqual([])
    expect(folderOf('Claims/${input.supplier}', { supplier: 'Miller' })).toEqual(['Claims', 'Miller'])
    expect(folderOf('Claims/Supplier ${input.supplier}', { supplier: 7 })).toEqual(['Claims', 'Supplier 7'])
    expect(folderOf('${input.folder}', { folder: '/Claims/2026/' })).toEqual(['Claims', '2026'])
  })
  test.each([
    ['Claims/${input.v}', 'A/B'], ['Claims/${input.v}', 'A\\B'], ['Claims/${input.v}', '..'], ['Claims/${input.v}', '.'], ['Claims/${input.v}', ' A'], ['${input.v}', 'Claims/../Salaries'], ['${input.v}', 'Claims//2026'], ['${input.v}', '  '], ['x ${input.v}', '/..'],
  ])('a value cannot lead elsewhere: %j with %j', (into, v) => {
    expect(() => work({ ...PUT, into }, { v })).toThrow(expect.objectContaining({ kind: 'refused', code: 'bad_input' }))
  })
  test('the file is one of the case, and only its number opens it', () => {
    expect(work(PUT)).toMatchObject({ do: 'put', name: 'Bild 1 – ü.png', whenThere: 'refuse', file: { id: ID } })
    expect(() => work(PUT, { letter: 'file-of-another-case' })).toThrow(expect.objectContaining({ code: 'no_file' }))
    expect(() => work({ ...PUT, name: '${input.name}' })).toThrow(expect.objectContaining({ code: 'bad_input' }))
    expect(openedBy({ operation: PUT, input: { letter: ID } }, 'write')).toEqual([ID])
    for (const input of [{}, { letter: 7 }, { letter: 'x' }] as JsonObject[]) expect(openedBy({ operation: PUT, input }, 'write')).toEqual([])
    expect(openedBy({ operation: { files_in: 'Claims', limit: 5 }, input: { letter: ID } }, 'read')).toEqual([])
  })
  test('a read is no action, an action is no read, and another call is none about files', () => {
    expect(() => fileCallIn(PUT, 'read')).toThrow(TypeError)
    expect(() => fileCallIn({ files_in: 'Claims', limit: 5 }, 'write')).toThrow(TypeError)
    expect([fileCallIn({ table: 'incident', limit: 5 }, 'read'), fileCallIn({ search: 'x' }, 'read'), fileCallIn({ method: 'GET', path: '/x' }, 'read')]).toEqual([null, null, null])
  })
})
