import { describe, expect, it } from 'bun:test'
import { describeJsonProblem, scanJsonText } from '../json-text.ts'

const said = (text: string): string | null => {
  const { problem } = scanJsonText(text)
  return problem && describeJsonProblem(problem)
}

describe('scanJsonText', () => {
  it('finds nothing in valid JSON of every kind', () => {
    for (const value of [{}, [], null, true, 0, -1.5e-3, 1e21, '', 'a "b" \\ \n \u0001 🚰', { a: [1, { b: [] }, 'x'], '': null, 'د': false }]) {
      for (const space of [0, 2]) expect([value, scanJsonText(JSON.stringify(value, null, space))]).toEqual([value, { problem: null, duplicates: [] }])
    }
    expect(scanJsonText('{"a":1}\r\n').problem).toBeNull()
  })

  it('names the line and the usual mistakes', () => {
    expect(said('// accounts\n{}')).toBe('Line 1, at the sign /: A JSON file cannot hold a comment.')
    expect(said('{\n  "a": 1, /* one */\n  "b": 2\n}')).toBe('Line 2, at the sign /: A JSON file cannot hold a comment.')
    expect(said('{\n  "a": 1,\n}')).toBe('Line 3, at the sign }: There is a comma too many before it.')
    expect(said('{"a": [1,\r\n2,,3]}')).toBe('Line 2, at the sign ,: There is a comma too many before it.')
    expect(said('{\n  "a": 1\n  "b": 2\n}')).toBe('Line 3, at the sign ": A comma is missing before it.')
    expect(said('{\n  "a" 1\n}')).toBe('Line 2: A colon is missing between the name and its value.')
    expect(said('{\n  “a”: 1\n}')).toBe('Line 2, at the sign “: Use straight quotes ("), not typographic ones.')
    expect(said('{\n  a: 1\n}')).toBe('Line 2: Names and texts stand in double quotes (").')
    expect(said("{ 'a': 1 }")).toBe("Line 1, at the sign ': Names and texts stand in double quotes (\").")
    expect(said('{\n  "a": "x,\n  "b": 2\n}')).toBe('Line 2, at the sign ": The closing quote is missing on this line.')
    expect(said('{\n  "a": {\n    "b": 1\n  }\n')).toBe('Line 5: The file ends too early: a bracket or a quote is not closed.')
    expect(said('{} {}')).toBe('Line 1, at the sign { cannot be read as JSON.')
    expect(said('{"a": 01}')).toBe('Line 1 cannot be read as JSON.')
  })

  it('says something about every text that JSON.parse refuses, and repeats no word of it', () => {
    const file = JSON.stringify({ accounts: { office: { email: 'a@b.test', password: 'Summer2026' } }, sites: ['*.x.test', 1, true, null] }, null, 1)
    let refused = 0
    for (let i = 0; i < file.length; i++) {
      for (const text of [file.slice(0, i) + file.slice(i + 1), file.slice(0, i), `${file.slice(0, i)},${file.slice(i)}`, `${file.slice(0, i)}"${file.slice(i)}`]) {
        let valid = true
        try { JSON.parse(text) } catch { valid = false }
        expect([text, scanJsonText(text).problem === null]).toEqual([text, valid])
        if (!valid) {
          refused++
          expect(said(text)).not.toMatch(/Summer|office|b\.test/)
        }
      }
    }
    expect(refused).toBeGreaterThan(200)
  })

  it('finds a name that is there twice, with its place and the line of the later one', () => {
    expect(scanJsonText('{\n "a": {"x": 1,\n  "x": 2},\n "b": [{"y": 1, "y": 2}],\n "a": 3\n}').duplicates).toEqual([
      { path: 'a.x', line: 3 }, { path: 'b.0.y', line: 4 }, { path: 'a', line: 5 },
    ])
    expect(scanJsonText('{"a":{"x":1},"b":{"x":2}}').duplicates).toEqual([])
    expect(scanJsonText('{"a":1,"\\u0061":2}').duplicates).toEqual([{ path: 'a', line: 1 }])
  })

  it('ends without a finding on a text nested deeper than any file', () => {
    expect(scanJsonText('['.repeat(5_000))).toEqual({ problem: null, duplicates: [] })
  })
})
