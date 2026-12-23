/** RPO-8: which files came to a branch, and which only moved (`../changes.ts`). */
import { describe, expect, test } from 'bun:test'
import { changesOfComparison, changesOfTrees, renamesOf } from '../changes.ts'

/** A list of files: `path: content`, or a path alone for a content of its own. */
const tree = (files: Record<string, string>) => new Map(Object.entries(files).map(([path, sha]) => [path, { sha }] as const))
const file = (path: string, status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied', previousPath: string | null = null) => ({ path, status, previousPath })

describe("a host's comparison", () => {
  test('says which files came and which moved', () => {
    const c = changesOfComparison({
      status: 'ahead',
      truncated: false,
      files: [file('src/refunds/a.ts', 'added'), file('src/pay/b.ts', 'modified'), file('src/pay/c.ts', 'renamed', 'lib/c.ts'), file('old.ts', 'removed'), file('src/copy.ts', 'copied', 'src/pay/b.ts')],
    })
    expect(c).toEqual({ added: ['src/refunds/a.ts', 'src/copy.ts'], moved: new Map([['src/pay/c.ts', 'lib/c.ts']]) })
  })

  test('a branch that went back brings nothing', () => {
    expect(changesOfComparison({ status: 'behind', truncated: false, files: [] })).toEqual({ added: [], moved: new Map() })
  })

  test('one that was cut, or that starts before the older commit, is not believed; its renames are', () => {
    const files = [file('a.ts', 'added'), file('new/b.ts', 'renamed', 'old/b.ts')]
    expect(changesOfComparison({ status: 'ahead', truncated: true, files })).toBeNull()
    expect(changesOfComparison({ status: 'diverged', truncated: false, files })).toBeNull()
    expect(renamesOf({ files })).toEqual(new Map([['new/b.ts', 'old/b.ts']]))
    expect(renamesOf(null).size).toBe(0)
  })
})

describe('two lists of files', () => {
  test('a file that came, one that went, one that changed', () => {
    expect(changesOfTrees(tree({ 'a.ts': '1', 'b.ts': '2', 'gone.ts': '3' }), tree({ 'a.ts': '1', 'b.ts': '9', 'new.ts': '4' }))).toEqual({ added: ['new.ts'], moved: new Map() })
  })

  test('a move of 500 files is no new file, also when some were edited on the way', () => {
    const before: Record<string, string> = { 'main.ts': 'm' }
    const after: Record<string, string> = { 'main.ts': 'm2', 'src/pay/really-new.ts': 'n' }
    for (let i = 0; i < 500; i++) {
      before[`lib/pay/part${i % 10}/f${i}.ts`] = `s${i}`
      after[`src/pay/part${i % 10}/f${i}.ts`] = i % 7 === 0 ? `edited${i}` : `s${i}`
    }
    const c = changesOfTrees(tree(before), tree(after))
    expect(c.added).toEqual(['src/pay/really-new.ts'])
    expect(c.moved.size).toBe(500)
    expect(c.moved.get('src/pay/part0/f0.ts')).toBe('lib/pay/part0/f0.ts')
  })

  test('files with the same content pair up by their names', () => {
    const c = changesOfTrees(tree({ 'a/x/__init__.py': 'e', 'a/y/__init__.py': 'e', 'a/empty.py': 'e' }), tree({ 'b/y/__init__.py': 'e', 'b/none.py': 'e', 'b/x/__init__.py': 'e', 'b/more.py': 'e' }))
    expect(c.moved.size).toBe(3)
    expect(c.added).toHaveLength(1)
    expect(c.moved.get('b/x/__init__.py')).toEndWith('__init__.py')
    expect(c.moved.get('b/y/__init__.py')).toEndWith('__init__.py')
  })

  test('a file that went away stands for one file only', () => {
    const c = changesOfTrees(tree({ 'a.ts': 's' }), tree({ 'b.ts': 's', 'c.ts': 's' }))
    expect(c).toEqual({ added: ['c.ts'], moved: new Map([['b.ts', 'a.ts']]) })
  })

  test('to the root and from it', () => {
    const c = changesOfTrees(tree({ 'app/a.ts': '1', 'app/b.ts': '2' }), tree({ 'a.ts': '1', 'b.ts': 'edited' }))
    expect(c).toEqual({ added: [], moved: new Map([['a.ts', 'app/a.ts'], ['b.ts', 'app/b.ts']]) })
  })

  test("the renames a host named count, when both lists agree; a list without contents has only those", () => {
    const before = tree({ 'old/a.ts': '1', 'old/b.ts': '2', 'kept.ts': '3' })
    const after = tree({ 'new/a.ts': '', 'new/b.ts': '', 'kept.ts': '3', 'other.ts': '' })
    expect(changesOfTrees(before, after)).toEqual({ added: ['new/a.ts', 'new/b.ts', 'other.ts'], moved: new Map() })
    expect(changesOfTrees(before, after, new Map([['new/a.ts', 'old/a.ts'], ['other.ts', 'kept.ts']]))).toEqual({ added: ['other.ts'], moved: new Map([['new/a.ts', 'old/a.ts'], ['new/b.ts', 'old/b.ts']]) })
  })
})
