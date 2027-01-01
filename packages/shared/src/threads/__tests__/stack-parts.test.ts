/** PRQ-10 (#2324): which part of a stack gets what of a large branch, and what a person may change on the card. */
import { describe, expect, it } from 'bun:test'
import { divideBranch, editedStack, partFileName, type BranchFile } from '../stack-parts'
import type { PlannedThread, ProjectChatEntry } from '../types'

const file = (path: string, added = 1, removed = 0, extra: Partial<BranchFile> = {}): BranchFile => ({ path, added, removed, ...extra })
const four = (path: string): BranchFile => file(path, 10, 3, {
  changes: [1, 2, 3, 4].map(n => ({ oldStart: n * 10, oldLines: n === 4 ? 0 : 1, newStart: n * 10 + n, newLines: n })),
})
const names = (files: readonly BranchFile[], parts: Parameters<typeof divideBranch>[1]) => divideBranch(files, parts).map(part => part.files.map(partFileName))

describe('PRQ-10: a branch is divided', () => {
  const files = [file('db/table.sql', 40), file('api/route.ts', 30), file('api/v2/new.ts', 20, 5), file('web/page.tsx', 12), file('README.md', 2, 1)]

  it('by files and folders; what nobody names is the last part’s', () => {
    expect(names(files, [{ key: 'a', files: ['db/table.sql'] }, { key: 'b', files: ['api/'] }, { key: 'c' }])).toEqual([['db/table.sql'], ['api/route.ts', 'api/v2/new.ts'], ['web/page.tsx', 'README.md']])
    expect(divideBranch(files, [{ key: 'a', files: ['api/'] }, { key: 'b' }]).map(part => part.size)).toEqual([{ added: 50, removed: 5 }, { added: 54, removed: 1 }])
  })

  it('a file that is named by itself leaves the folder, and the deepest folder counts', () => {
    expect(names(files, [{ key: 'a', files: ['api/route.ts'] }, { key: 'b', files: ['api/'] }, { key: 'c' }])[0]).toEqual(['api/route.ts'])
    expect(names(files, [{ key: 'a', files: ['api/'] }, { key: 'b', files: ['api/v2/'] }, { key: 'c' }]).slice(0, 2)).toEqual([['api/route.ts'], ['api/v2/new.ts']])
  })

  it('by single changes of a file, and the same names divide it the same way again', () => {
    const one = [four('src/a.ts'), file('b.ts')]
    const parts = divideBranch(one, [{ key: 'a', files: ['src/a.ts#1,3-4'] }, { key: 'b', files: ['b.ts'] }, { key: 'c' }])
    expect(parts.map(part => part.files.map(partFileName))).toEqual([['src/a.ts#1,3-4'], ['b.ts'], ['src/a.ts#2']])
    expect(parts.map(part => part.size)).toEqual([{ added: 8, removed: 2 }, { added: 1, removed: 0 }, { added: 2, removed: 1 }])
    expect(names(one, parts.map(part => ({ key: part.key, files: part.files.map(partFileName) })))).toEqual([['src/a.ts#1,3-4'], ['b.ts'], ['src/a.ts#2']])
  })

  it('all changes of a file are the file', () => {
    expect(names([four('a.ts'), file('b.ts')], [{ key: 'a', files: ['a.ts#1-2', 'a.ts#3,4'] }, { key: 'b' }])).toEqual([['a.ts'], ['b.ts']])
  })

  it('a file is known by the name that it had, and one whose own name looks like a choice of changes is that file', () => {
    expect(names([file('new.ts', 1, 1, { from: 'old.ts' }), file('b.ts')], [{ key: 'a', files: ['old.ts'] }, { key: 'b' }])[0]).toEqual(['new.ts'])
    expect(names([file('note#1'), four('note')], [{ key: 'a', files: ['note#1'] }, { key: 'b' }])).toEqual([['note#1'], ['note']])
  })

  for (const [what, parts, words] of [
    ['a file that the branch does not change', [{ key: 'a', files: ['nowhere.ts'] }, { key: 'b' }], 'does not change `nowhere.ts`'],
    ['a folder without a change', [{ key: 'a', files: ['docs/'] }, { key: 'b' }], 'changes nothing in `docs/`'],
    ['a file that two parts name', [{ key: 'a', files: ['README.md'] }, { key: 'b', files: ['README.md'] }], 'Two parts name `README.md`'],
    ['a folder that two parts name', [{ key: 'a', files: ['api/'] }, { key: 'b', files: ['api/'] }], 'Two parts name `api/`'],
    ['a change that two parts name', [{ key: 'a', files: ['src/a.ts#1-2'] }, { key: 'b', files: ['src/a.ts#2'] }], 'Two parts name `src/a.ts#2`'],
    ['a change that is not there', [{ key: 'a', files: ['src/a.ts#5'] }, { key: 'b' }], 'has the changes 1 to 4: there is no 5'],
    ['changes the wrong way round', [{ key: 'a', files: ['src/a.ts#3-2'] }, { key: 'b' }], 'there is no 3-2'],
    ['changes of a file that stays whole', [{ key: 'a', files: ['README.md#1'] }, { key: 'b' }], 'stays whole'],
    ['a part that gets nothing', [{ key: 'a', files: [] }, { key: 'b' }], 'The part "a" gets no change'],
    ['a last part for which nothing is left', [{ key: 'a', files: ['db/', 'api/', 'web/', 'README.md', 'src/'] }, { key: 'b' }], 'The part "b" gets no change'],
  ] as const) {
    it(`refuses ${what}`, () => {
      expect(() => divideBranch([...files, four('src/a.ts')], parts)).toThrow(words)
    })
  }

  it('refuses a branch without a change', () => {
    expect(() => divideBranch([], [{ key: 'a' }])).toThrow('no change')
  })
})

describe('PRQ-10: a person changes the card of a stack', () => {
  const part = (key: string, files?: string[], added = 1): PlannedThread => ({ key, title: `Part ${key}`, task: `Do ${key}`, ...(files ? { files, size: { added, removed: 0 } } : {}) })
  const card = (threads: PlannedThread[]) => ({ id: 'msg_1', at: '2027-01-01T00:00:00.000Z', kind: 'plan_card', summary: 's', threads, stack: {} }) as Extract<ProjectChatEntry, { kind: 'plan_card' }>
  const posted = card([part('a', ['a.ts'], 1), part('b', ['b.ts', 'c.ts#1'], 10), part('c', ['c.ts#2'], 100)])

  it('each part waits for the one before it, in the order that the person left', () => {
    const [a, b, c] = posted.threads as [PlannedThread, PlannedThread, PlannedThread]
    expect(editedStack(posted, [b, a, c]).map(th => [th.key, th.waitsFor])).toEqual([['b', undefined], ['a', ['b']], ['c', ['a']]])
    expect(editedStack(posted, [{ ...a, waitsFor: ['c'] }, b, c])[0]!.waitsFor).toBeUndefined()
  })

  it('what a part had that was taken off goes to the one after it, or to the last one left', () => {
    const [a, b, c] = posted.threads as [PlannedThread, PlannedThread, PlannedThread]
    expect(editedStack(posted, [b, c]).map(th => [th.key, th.files, th.size?.added])).toEqual([['b', ['b.ts', 'c.ts#1', 'a.ts'], 11], ['c', ['c.ts#2'], 100]])
    expect(editedStack(posted, [a, b]).map(th => [th.key, th.files, th.size?.added])).toEqual([['a', ['a.ts'], 1], ['b', ['b.ts', 'c.ts#1', 'c.ts#2'], 110]])
    expect(editedStack(posted, [c]).map(th => [th.files, th.size?.added])).toEqual([[['c.ts#2', 'a.ts', 'b.ts', 'c.ts#1'], 111]])
  })

  it('a page cannot give a part other files, or put in a part that the card does not have', () => {
    const [a, b] = posted.threads as [PlannedThread, PlannedThread]
    expect(editedStack(posted, [{ ...a, files: ['.env'], size: { added: 0, removed: 0 } }, b, part('x', ['y.ts']), a]).map(th => [th.key, th.files])).toEqual([['a', ['a.ts']], ['b', ['b.ts', 'c.ts#1', 'c.ts#2']]])
  })

  it('a stack that is still to be built has no files', () => {
    const plan = card([part('a'), part('b'), part('c')])
    expect(editedStack(plan, [plan.threads[0]!, plan.threads[2]!])).toEqual([part('a'), { ...part('c'), waitsFor: ['a'] }])
    expect(editedStack(plan, [])).toEqual([])
  })
})
