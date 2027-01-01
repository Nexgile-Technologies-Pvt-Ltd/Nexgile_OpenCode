/**
 * The table of the built-in skills in docs/specs/skills.md says of each one which version is shipped. A person sees the same number on the page of
 * the skill, so a skill that gets a new version fails here until its row has it too.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BUILTIN_SKILLS } from '../../packages/spec-model/src/skills/builtin.ts'

const GUIDE = join(import.meta.dir, '../../docs/specs/skills.md')

/** Each row of the table: the name of the skill, and the first version that its last column names. */
function rowsOf(guide: string): [name: string, version: number | null][] {
  const lines = guide.split('\n')
  const head = lines.findIndex((l) => l.startsWith('| Built-in skill |'))
  expect(head).toBeGreaterThan(-1)
  const end = lines.findIndex((l, i) => i > head && !l.startsWith('|'))
  return lines.slice(head + 2, end).map((l) => {
    const [name = '', , ...shipped] = l.slice(2, -2).split(' | ')
    const version = /^Yes, version (\d+)/.exec(shipped.join(' | '))?.[1]
    return [name, version === undefined ? null : Number(version)]
  })
}

test('the table of docs/specs/skills.md names every built-in skill once, with the version that is shipped', () => {
  const rows = rowsOf(readFileSync(GUIDE, 'utf8'))
  const shipped = BUILTIN_SKILLS.map((s): [string, number] => [s.title, s.version])
  const byName = (a: [string, unknown], b: [string, unknown]) => a[0].localeCompare(b[0])
  expect([...rows].sort(byName)).toEqual([...shipped].sort(byName))
})
