/**
 * CIX-1: the one table of file types: no type is listed twice, and what it says the code graph engine reads is what the
 * installed engine reads, both ways and by the engine's own names, so an engine update cannot drift from it unseen.
 */
import { describe, expect, test } from 'bun:test'
import { createRequire } from 'node:module'
import { FILE_TYPES, fileTypeOf, graphEndings } from '../file-types.ts'

/** The engine's own list, from the installed package (`@nexgile-technologies-pvt-ltd/nxgraph`, packages/code-graph). */
const { EXTENSION_MAP } = createRequire(import.meta.url)('../../../../../node_modules/@nexgile-technologies-pvt-ltd/nxgraph/dist/extraction/grammars.js') as {
  EXTENSION_MAP: Record<string, string>
}

describe('FILE_TYPES', () => {
  test('each extension and each name is in one row only, lower case, without a dot', () => {
    const extensions = FILE_TYPES.flatMap(t => t.extensions)
    const names = FILE_TYPES.flatMap(t => t.names ?? [])
    expect(new Set(extensions).size).toBe(extensions.length)
    expect(new Set(names).size).toBe(names.length)
    for (const e of extensions) expect(e).toMatch(/^[a-z0-9+]{1,24}$/)
    for (const n of names) expect(n).toBe(n.toLowerCase())
    for (const t of FILE_TYPES) expect(t.index || t.graph !== undefined).toBe(true)
  })

  test("the code graph's types are the engine's, extension by extension and by the engine's name", () => {
    const table = Object.fromEntries(FILE_TYPES.filter(t => t.graph && !t.graphTold).flatMap(t => t.extensions.map(e => [`.${e}`, t.graph!] as const)))
    expect(Object.keys(table).length).toBeGreaterThan(100)
    expect(table).toEqual({ ...EXTENSION_MAP })
  })

  test('the endings the build tells the engine are new to it, in a language it reads', () => {
    const told = graphEndings()
    expect(told).toMatchObject({ '.rpginc': 'rpg', '.pkg': 'plsql', '.typ': 'plsql', '.vw': 'plsql', '.tsql': 'plsql' })
    const languages = new Set(Object.values(EXTENSION_MAP))
    for (const [ending, language] of Object.entries(told)) {
      expect(ending in EXTENSION_MAP).toBe(false)
      expect(languages.has(language)).toBe(true)
    }
    expect(FILE_TYPES.filter(t => t.graphTold && !t.graph)).toEqual([])
  })

  test('a type is found by its file name first, then by its extension', () => {
    expect(fileTypeOf('cmakelists.txt', 'txt')?.language).toBe('CMake')
    expect(fileTypeOf('notes.txt', 'txt')?.language).toBe('Text')
    expect(fileTypeOf('payroll.cbl', 'cbl')).toMatchObject({ language: 'COBOL', index: true, graph: 'cobol' })
    // sitemule/noxDB keeps its include files and the exports of its service program under these endings
    expect(fileTypeOf('ifsio.rpginc', 'rpginc')).toMatchObject({ language: 'RPG', index: true, graph: 'rpg' })
    expect(fileTypeOf('jsonxml.binder', 'binder')).toMatchObject({ language: 'IBM i binder language', index: true })
    expect(fileTypeOf('payroll.pas', 'pas')).toMatchObject({ language: 'Pascal and Delphi', index: false, graph: 'pascal' })
    expect(fileTypeOf('a.xyz', 'xyz')).toBeUndefined()
    expect(fileTypeOf('a', '')).toBeUndefined()
  })
})
