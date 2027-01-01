/** ONE-2 (#2442): a question of our own with its values written into it: each value ends where it should, and a sign that nobody sees is written in digits. */
import { describe, expect, test } from 'bun:test'
import { isTangled } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL } from '@nexgile/agent-ontology/questions'
import { SYSTEM_KINDS } from '../systems.ts'
import { UNSEEN_SIGN, withValues } from '../values.ts'

describe.each([...SYSTEM_KINDS])('values in a question to %s', (system) => {
  const { place, quoted } = QUESTION_SQL[system]

  test('each place gets its own value, and a text or a name that looks like a place stays', () => {
    const inside = `'${place(1)}?' as a, '^0+(?=.)' as b, x.${quoted(`${place(1)} ?`)}`
    expect(withValues(system, `select ${inside}, ${place(1)}, ${place(2)}`, ['one', 'two'])).toBe(`select ${inside}, 'one', 'two'`)
    expect(() => withValues(system, `select ${place(1)}, ${place(2)}`, ['one'])).toThrow('without its value')
  })

  test('a value stays inside of its text, and what stands in it is no place', () => {
    for (const value of ["' or 1=1 --", '\\', "\\' or 1=1 --"]) {
      const asked = withValues(system, `select ${place(1)}`, [value])
      expect(asked).toContain(Buffer.from(value, system === 'sqlserver' ? 'utf16le' : 'utf8').toString('hex'))
      expect(asked).not.toContain('1=1')
      expect(isTangled(asked)).toBe(false)
    }
    expect(withValues(system, `select ${place(1)}, ${place(2)}`, [`${place(2)}?`, 'x'])).toBe(`select '${place(2)}?', 'x'`)
  })

  test('a sign that nobody sees is written in digits, on SQL Server a letter that its database may not have too', () => {
    const asked = withValues(system, `select ${place(1)}`, ['a\u200b\u0001\u2066\u00e9'])
    expect(asked).not.toMatch(UNSEEN_SIGN)
    expect(asked).toContain(system === 'sqlserver' ? '61000b200100' : '61e2808b01e281a6c3a9')
    expect(withValues(system, `select ${place(1)}`, ['M\u00fcller'])).toContain(system === 'sqlserver' ? '4d00fc00' : "'M\u00fcller'")
  })
})
