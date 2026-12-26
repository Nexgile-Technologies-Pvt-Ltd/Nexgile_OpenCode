import { afterEach, describe, expect, it } from 'bun:test'
import { expandChatContext, listContextProviders } from '../chat-context'
import { resetEditorStatus, setFileProblems, setProblemsRoot, type Problem } from '../editor-status'
import { formatProblemLine, problemsContextItem, relativeProblemPath, MAX_CONTEXT_PROBLEMS } from '../problems-context'
import { firstRows, groupProblems } from '../../components/workbench/problem-groups'

const typeError: Problem = { path: '/work/src/cart.ts', line: 5, column: 7, severity: 'error', message: "Type 'string' is not assignable to type 'number'.", source: 'typescript', code: '2322' }
const unused: Problem = { path: '/work/src/cart.ts', line: 2, column: 1, severity: 'warning', message: 'Unused import', source: 'eslint', code: 'no-unused-vars' }
const pyInfo: Problem = { path: '/work/tools/run.py', line: 9, column: 3, severity: 'info', message: 'Consider a\n  shorter name', source: 'Pyright' }

afterEach(() => resetEditorStatus())

describe('#problems context', () => {
  it('is registered as a chat context provider', () => {
    expect(listContextProviders().some(provider => provider.id === 'problems')).toBe(true)
  })

  it('writes one line per problem, relative to the folder', () => {
    expect(formatProblemLine(typeError, '/work')).toBe("src/cart.ts:5:7 error TS2322 [typescript] Type 'string' is not assignable to type 'number'.")
    expect(formatProblemLine(unused, '/work')).toBe('src/cart.ts:2:1 warning no-unused-vars [eslint] Unused import')
    expect(formatProblemLine(pyInfo, null)).toBe('/work/tools/run.py:9:3 info [Pyright] Consider a shorter name')
    expect(relativeProblemPath('/elsewhere/a.ts', '/work')).toBe('/elsewhere/a.ts')
    expect(relativeProblemPath('C:\\work\\a.ts', 'c:\\work')).toBe('a.ts')
  })

  it('counts errors, warnings and files, and caps the list', () => {
    const item = problemsContextItem([typeError, unused, pyInfo], '/work')!
    expect(item.provider).toBe('problems')
    expect(item.attrs).toEqual({ root: '/work', errors: '1', warnings: '1', files: '2' })
    expect(item.body.split('\n')).toHaveLength(3)
    expect(problemsContextItem([], '/work')).toBeNull()

    const many = Array.from({ length: MAX_CONTEXT_PROBLEMS + 5 }, (_, i) => ({ ...typeError, line: i + 1 }))
    const capped = problemsContextItem(many, '/work')!
    expect(capped.attrs?.truncated).toBe('true')
    expect(capped.body.split('\n')).toHaveLength(MAX_CONTEXT_PROBLEMS + 1)
    expect(capped.body).toEndWith('… and 5 more')
  })

  it('adds the current problems to a message with #problems', async () => {
    setProblemsRoot('/work')
    setFileProblems(typeError.path, [typeError], 'lsp.typescript')
    const { message, badges, empty } = await expandChatContext('s1', 'Fix #problems please')
    expect(empty).toEqual([])
    expect(message).toContain('<context provider="problems" root="/work" errors="1" warnings="0" files="1">')
    expect(message).toContain('src/cart.ts:5:7 error TS2322 [typescript]')
    expect(badges).toHaveLength(1)
    expect(badges[0]!.type).toBe('context')
  })

  it('reports #problems as empty when there are none', async () => {
    const { empty } = await expandChatContext('s1', 'Any #problems?')
    expect(empty).toEqual(['problems'])
  })
})

describe('Problems view grouping', () => {
  const all = new Set(['error', 'warning', 'info'] as const)

  it('groups by file, files with errors first, problems by position', () => {
    const groups = groupProblems([pyInfo, typeError, unused], all, '', '/work')
    expect(groups.map(g => g.label)).toEqual(['src/cart.ts', 'tools/run.py'])
    expect(groups[0]!.problems.map(p => p.line)).toEqual([2, 5])
  })

  it('filters by severity and by text in the message, file, source or code', () => {
    expect(groupProblems([pyInfo, typeError, unused], new Set(['warning']), '', '/work').flatMap(g => g.problems)).toEqual([unused])
    expect(groupProblems([pyInfo, typeError, unused], all, 'RUN.PY', '/work').map(g => g.label)).toEqual(['tools/run.py'])
    expect(groupProblems([pyInfo, typeError, unused], all, '2322', '/work').flatMap(g => g.problems)).toEqual([typeError])
    expect(groupProblems([pyInfo, typeError, unused], all, 'nothing', '/work')).toEqual([])
  })
  it('draws the first rows only: a file and each problem of an open file is a row', () => {
    const file = (name: string, count: number) => Array.from({ length: count }, (_, i): Problem => ({ ...typeError, path: `/work/${name}`, line: i + 1 }))
    const groups = groupProblems([...file('a.py', 3), ...file('b.py', 3), ...file('c.py', 3)], all, '', '/work')
    const drawn = (collapsed: string[], limit: number) =>
      firstRows(groups, new Set(collapsed), limit).map(({ group, problems }) => `${group.label} ${problems.length}`)
    expect(drawn([], 100)).toEqual(['a.py 3', 'b.py 3', 'c.py 3'])
    expect(drawn([], 6)).toEqual(['a.py 3', 'b.py 1'])
    expect(drawn([], 5)).toEqual(['a.py 3', 'b.py 0'])
    expect(drawn(['/work/a.py'], 6)).toEqual(['a.py 0', 'b.py 3', 'c.py 0'])
  })
})
