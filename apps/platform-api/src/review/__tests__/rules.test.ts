/** Which `REVIEW.md` holds for a file, what a review gets of them, which rule an answer names, and the line that a person adds (PRQ-2). */
import { describe, expect, test } from 'bun:test'
import { isSameKind } from '../kinds.ts'
import { proposedLine, withLine } from '../rule-line.ts'
import { foldersOf, holdsFor, RULES_LIMITS, ruleFileOf, ruleNamed, rulesFor } from '../rules.ts'

const file = (path: string, text: string) => ruleFileOf(path, null, text)

describe('which file holds', () => {
  test('the one at the top for all, one in a folder for what is below it, and never for a folder whose name only begins the same', () => {
    const holds: Array<[string, string, boolean]> = [
      ['REVIEW.md', 'a.ts', true], ['REVIEW.md', 'src/deep/a.ts', true], ['src/REVIEW.md', 'src/a.ts', true], ['src/REVIEW.md', 'src/deep/a.ts', true], ['src/REVIEW.md', 'a.ts', false],
      ['src/REVIEW.md', 'src2/a.ts', false], ['src/REVIEW.md', 'lib/src/a.ts', false], ['src/deep/REVIEW.md', 'src/a.ts', false], ['src/REVIEW.md', 'src', false], ['Src/REVIEW.md', 'src/a.ts', false],
    ]
    for (const [rule, path, wanted] of holds) expect([rule, path, holdsFor(rule, path)]).toEqual([rule, path, wanted])
  })

  test('the folders in which one can stand, the top first, each once', () => {
    expect(foldersOf(['a/b/c.ts', 'a/d.ts', 'z.ts', 'b/x/y/z.ts'])).toEqual(['', 'a', 'b', 'a/b', 'b/x', 'b/x/y'])
    expect(foldersOf([])).toEqual([''])
  })

  test('only those that hold for a changed file, the nearest last', () => {
    const files = [file('src/api/REVIEW.md', 'api'), file('REVIEW.md', 'top'), file('web/REVIEW.md', 'web'), file('src/REVIEW.md', 'src')]
    expect(rulesFor(files, ['src/api/a.ts']).files.map((f) => [f.path, f.folder])).toEqual([['REVIEW.md', ''], ['src/REVIEW.md', 'src'], ['src/api/REVIEW.md', 'src/api']])
    expect(rulesFor(files, ['src/a.ts', 'web/b.ts']).files.map((f) => f.text)).toEqual(['top', 'src', 'web'])
    expect(rulesFor(files, []).files).toEqual([])
    expect(rulesFor([], ['a.ts'])).toEqual({ files: [], said: [] })
  })

  test('what is long loses its end at the end of a line, the short ones stay whole, and it says which', () => {
    const long = Array.from({ length: 2_000 }, (_, i) => `- rule number ${i}`).join('\n')
    const big = file('REVIEW.md', long.repeat(3))
    expect([big.state, big.text.length <= RULES_LIMITS.fileChars, /^- rule number \d+$/.test(big.text.split('\n').at(-1)!)]).toEqual(['cut', true, true])
    const other = file('src/REVIEW.md', long.slice(0, 20_000))
    const { files, said } = rulesFor([big, other, file('src/a/REVIEW.md', 'short')], ['src/a/b.ts'])
    expect(files.reduce((n, f) => n + f.text.length, 0)).toBeLessThanOrEqual(RULES_LIMITS.reviewChars)
    expect(files.map((f) => f.text === 'short' || f.text === other.text)).toEqual([false, true, true])
    expect(said).toEqual([{ path: 'REVIEW.md', state: 'cut' }, { path: 'src/REVIEW.md', state: 'read' }, { path: 'src/a/REVIEW.md', state: 'read' }])
    // no room for even a sentence
    const many = Array.from({ length: 3 }, (_, i) => file(`${'d/'.repeat(i)}REVIEW.md`, 'x'.repeat(20_000)))
    expect(rulesFor(many, ['d/d/x.ts']).said.map((s) => s.state).sort()).toEqual(['no_room', 'read', 'read'])
  })

  test('a byte order mark, line ends of Windows, nothing, a NUL and too large', () => {
    expect(ruleFileOf('REVIEW.md', 's', '\uFEFF# A\r\n- b\r\n\r\n')).toEqual({ path: 'REVIEW.md', sha: 's', state: 'read', text: '# A\n- b' })
    expect(ruleFileOf('REVIEW.md', 's', ' \n\t\n').state).toBe('empty')
    expect(ruleFileOf('REVIEW.md', 's', 'a\0b')).toMatchObject({ state: 'not_text', text: '' })
    expect(ruleFileOf('REVIEW.md', 's', null)).toMatchObject({ state: 'too_large', text: '' })
  })
})

describe('the rule that an answer names', () => {
  const files = [{ path: 'REVIEW.md', text: '# Rules\n\n1. **Never** use `eval`.\n- [ ] Prices are rounded once, at the end; nowhere else.\n* A.\n- Same words here' }, { path: 'src/REVIEW.md', text: '- Same words here\n- Ein Preis hat zwei Stellen' }]
  test('as it stands in the file, whatever Markdown is around it, also when only a part was copied', () => {
    expect(ruleNamed(files, 'src/a.ts', 'never use eval')).toEqual({ rule: '**Never** use `eval`.', path: 'REVIEW.md' })
    expect(ruleNamed(files, 'a.ts', '- Never use “eval”')).toEqual({ rule: '**Never** use `eval`.', path: 'REVIEW.md' })
    expect(ruleNamed(files, 'a.ts', 'Prices are rounded once, at the end')?.rule).toBe('Prices are rounded once, at the end; nowhere else.')
    expect(ruleNamed(files, 'a.ts', 'Rule 2: Prices are rounded once, at the end; nowhere else. So round later.')?.rule).toBe('Prices are rounded once, at the end; nowhere else.')
  })
  test('the nearest file first, and one that does not hold never', () => {
    expect(ruleNamed(files, 'src/a.ts', 'Same words here')?.path).toBe('src/REVIEW.md')
    expect(ruleNamed(files, 'lib/a.ts', 'Same words here')?.path).toBe('REVIEW.md')
    expect(ruleNamed(files, 'lib/a.ts', 'Ein Preis hat zwei Stellen')).toBeNull()
  })
  test('what stands nowhere, and what is too short to say, is none', () => {
    for (const said of [null, '', 'A.', 'use', 'Use tabs, never spaces', '***']) expect(ruleNamed(files, 'src/a.ts', said)).toBeNull()
    expect(ruleNamed([], 'src/a.ts', 'never use eval')).toBeNull()
  })
})

describe('a line for the file', () => {
  test('makes the file, the heading, and joins the list that is there; every other line stays', () => {
    const made = withLine(null, 'No finding for “long function”.')
    expect(made).toBe('# Rules for reviews\n\n## Not a problem here\n\n- No finding for “long function”.\n')
    expect(withLine('  \n', 'One line')).toBe('# Rules for reviews\n\n## Not a problem here\n\n- One line\n')
    expect(withLine(made, '- Second line')).toBe(`${made}- Second line\n`)
    expect(withLine('# Rules\n\nText.\n\n\n', 'One line')).toBe('# Rules\n\nText.\n\n## Not a problem here\n\n- One line\n')
    expect(withLine('Text without an end', 'One line')).toBe('Text without an end\n\n## Not a problem here\n\n- One line\n')
    expect(withLine('## Not a problem here\n\n* a line\n\n## Other\n\ntext\n', 'One line')).toBe('## Not a problem here\n\n* a line\n* One line\n\n## Other\n\ntext\n')
    expect(withLine('## Not a problem here\n\nSome words.\n\n## Other\n', 'One line')).toBe('## Not a problem here\n\nSome words.\n\n- One line\n\n## Other\n')
    expect(withLine('## not a problem here', 'One line')).toBe('## not a problem here\n\n- One line\n')
  })
  test('with the line ends of the file, and nothing when it stands there already', () => {
    expect(withLine('# A\r\n\r\n- b\r\n', 'One line')).toBe('# A\r\n\r\n- b\r\n\r\n## Not a problem here\r\n\r\n- One line\r\n')
    const text = '# A\n\n* One   LINE\n'
    expect(withLine(text, '- one line')).toBe(text)
    expect(withLine(withLine('# A\n', 'x y z'), 'x y z')).toBe(withLine('# A\n', 'x y z'))
  })
  test('what is proposed', () => expect(proposedLine('long function')).toBe('No finding for “long function”.'))
})

test('two names for the same kind of mistake', () => {
  for (const [a, b] of [['long function', 'Long functions'], ['missing await', 'await missing'], ['unused import', 'unused imports']] as const) expect([a, b, isSameKind(a, b)]).toEqual([a, b, true])
  for (const [a, b] of [['long function', 'long name'], ['missing await', 'missing test'], [null, null], ['x', null]] as const) expect([a, b, isSameKind(a, b)]).toEqual([a, b, false])
})
