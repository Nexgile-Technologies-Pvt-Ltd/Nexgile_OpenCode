import { describe, expect, it } from 'bun:test'
import { openCoordinatorFile, placesOfCoordinatorFile } from '../coordinator-file-links'

const thread = (id: string, title: string, more: object = {}) => ({ id: `thr_${id}`, title, worktree: `/trees/${id}`, workDir: `/trees/${id}/orca`, lastActivityAt: '2026-12-24T10:00:00.000Z', ...more })
const threads = [
  thread('a', 'Add the freeze window'),
  thread('b', 'Write the notes', { lastActivityAt: '2026-12-24T11:00:00.000Z' }),
  thread('c', 'Old work', { resolvedAt: '2026-12-24T12:00:00.000Z', lastActivityAt: '2026-12-24T12:00:00.000Z' }),
  thread('d', 'Gone', { worktreeRemovedAt: '2026-12-24T12:00:00.000Z' }),
]

describe('a file link in the coordinator\'s words', () => {
  it('looks in the worktree of the thread it names first, then in the project\'s folder, then in the other threads\'', () => {
    expect(placesOfCoordinatorFile('docs/notes.md', '“Add the freeze window” left docs/notes.md', '/work/orca', threads)).toEqual([
      '/trees/a/orca/docs/notes.md', '/trees/a/docs/notes.md',
      '/work/orca/docs/notes.md',
      '/trees/b/orca/docs/notes.md', '/trees/b/docs/notes.md',
      '/trees/c/orca/docs/notes.md', '/trees/c/docs/notes.md',
    ])
    expect(placesOfCoordinatorFile('docs/notes.md', 'See docs/notes.md', '/work/orca', threads)[0]).toBe('/work/orca/docs/notes.md')
    expect(placesOfCoordinatorFile('/etc/hosts', 'Write the notes', '/work/orca', threads)).toEqual(['/etc/hosts'])
  })

  it('opens the first one there is, and the project\'s folder says that there is none', async () => {
    const opened: string[] = []
    const link = (files: string[]) => openCoordinatorFile({
      words: 'See docs/notes.md', folder: '/work/orca', threads,
      isThere: async path => { if (path.includes('/trees/c')) throw new Error('refused'); return files.includes(path) },
      open: path => { opened.push(path) },
    })
    link(['/trees/b/docs/notes.md', '/trees/a/docs/notes.md'])('docs/notes.md')
    await Bun.sleep(1)
    link([])('docs/notes.md')
    await Bun.sleep(1)
    expect(opened).toEqual(['/trees/b/docs/notes.md', '/work/orca/docs/notes.md'])
  })
})
