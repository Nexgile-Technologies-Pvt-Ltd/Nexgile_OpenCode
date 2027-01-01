import { describe, expect, it } from 'bun:test'
import type { WorkbenchDirEntry, WorkbenchDirListing } from '@nexgile/shared/protocol'
import {
  folderDecorations,
  multiRootRows,
  normalizeRoot,
  opensInPreview,
  relativeToRoot,
  treeKeyMove,
  visibleRows,
  type FolderState,
} from '../explorer-tree'

const dir = (path: string): WorkbenchDirEntry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, kind: 'directory' })
const file = (path: string): WorkbenchDirEntry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, kind: 'file' })
const listing = (path: string, entries: WorkbenchDirEntry[], truncated = false): WorkbenchDirListing => ({ path, entries, ...(truncated ? { truncated } : {}) })

const folders = new Map<string, FolderState>([
  ['/repo', listing('/repo', [dir('/repo/src'), dir('/repo/docs'), file('/repo/README.md')])],
  ['/repo/src', listing('/repo/src', [dir('/repo/src/widgets'), file('/repo/src/index.ts')], true)],
  ['/repo/src/widgets', listing('/repo/src/widgets', [file('/repo/src/widgets/spring.ts')])],
])

describe('visibleRows', () => {
  it('shows only the folder itself until subfolders open', () => {
    expect(visibleRows('/repo', folders, new Set()).map(r => `${r.level}:${r.entry.name}`)).toEqual(['1:src', '1:docs', '1:README.md'])
  })

  it('nests open folders, marking ones still loading, failed or cut short', () => {
    const withState = new Map(folders).set('/repo/docs', { error: 'EACCES' })
    const rows = visibleRows('/repo', withState, new Set(['/repo/src', '/repo/src/widgets', '/repo/docs']))
    expect(rows.map(r => `${r.level}:${r.entry.name}`)).toEqual([
      '1:src', '2:widgets', '3:spring.ts', '2:index.ts', '1:docs', '1:README.md',
    ])
    expect(rows[0]).toMatchObject({ expanded: true, truncated: true })
    expect(rows[4]).toMatchObject({ expanded: true, error: 'EACCES' })
    const loading = visibleRows('/repo', new Map(folders).set('/repo/docs', 'loading'), new Set(['/repo/docs']))
    expect(loading.find(r => r.entry.name === 'docs')).toMatchObject({ expanded: true, loading: true })
  })

  it('is empty before the folder has loaded', () => {
    expect(visibleRows('/other', folders, new Set())).toEqual([])
  })
})

describe('folderDecorations', () => {
  it('marks every folder above a change, a conflict outranking other changes', () => {
    const marks = folderDecorations({
      'src/widgets/spring.ts': 'untracked',
      'src/index.ts': 'modified',
      'docs/a/b.md': 'conflicted',
      'docs/c.md': 'added',
      'README.md': 'modified',
    })
    expect(Object.fromEntries(marks)).toEqual({
      'src/widgets': 'untracked',
      src: 'modified',
      'docs/a': 'conflicted',
      docs: 'conflicted',
    })
  })
})

describe('paths', () => {
  it('normalizes the folder and finds paths under it', () => {
    expect(normalizeRoot('/repo/')).toBe('/repo')
    expect(normalizeRoot('/')).toBe('/')
    expect(normalizeRoot('C:\\work\\')).toBe('C:\\work')
    expect(normalizeRoot('C:\\')).toBe('C:\\')
    expect(relativeToRoot('/repo', '/repo/src/index.ts')).toBe('src/index.ts')
    expect(relativeToRoot('/repo/', '/repo')).toBe('')
    expect(relativeToRoot('/repo', '/repository/x')).toBeNull()
    expect(relativeToRoot('C:\\work', 'C:\\work\\src\\a.ts')).toBe('src/a.ts')
    expect(relativeToRoot('/', '/etc/hosts')).toBe('etc/hosts')
  })

  it('opens images, documents, 3D models and archives in their preview, everything else in the editor', () => {
    expect(opensInPreview('photo.PNG')).toBe(true)
    expect(opensInPreview('report.pdf')).toBe(true)
    expect(opensInPreview('housing.glb')).toBe(true)
    expect(opensInPreview('notes.md')).toBe(false)
    expect(opensInPreview('Makefile')).toBe(false)
    expect(opensInPreview('.env')).toBe(false)
  })
})

describe('treeKeyMove', () => {
  const rows = visibleRows('/repo', folders, new Set(['/repo/src']))
  // src, widgets, index.ts, docs, README.md
  it('moves up and down, to the ends, and into an open folder', () => {
    expect(treeKeyMove(rows, 0, 'ArrowDown')).toEqual({ focus: '/repo/src/widgets' })
    expect(treeKeyMove(rows, 0, 'ArrowUp')).toBeNull()
    expect(treeKeyMove(rows, 2, 'End')).toEqual({ focus: '/repo/README.md' })
    expect(treeKeyMove(rows, 2, 'Home')).toEqual({ focus: '/repo/src' })
    expect(treeKeyMove(rows, 0, 'ArrowRight')).toEqual({ focus: '/repo/src/widgets' })
  })

  it('opens a closed folder with Right, closes an open one with Left, else goes to the parent', () => {
    expect(treeKeyMove(rows, 1, 'ArrowRight')).toEqual({ expand: '/repo/src/widgets' })
    expect(treeKeyMove(rows, 0, 'ArrowLeft')).toEqual({ collapse: '/repo/src' })
    expect(treeKeyMove(rows, 2, 'ArrowLeft')).toEqual({ focus: '/repo/src' })
    expect(treeKeyMove(rows, 4, 'ArrowLeft')).toBeNull()
    expect(treeKeyMove(rows, 4, 'ArrowRight')).toBeNull()
  })
})

describe('multiRootRows (multi-root sessions, E2-10)', () => {
  const both = new Map(folders).set('/api', listing('/api', [dir('/api/lib'), file('/api/main.go')]))

  it('shows each session folder as a top-level folder, its entries nested under it', () => {
    const rows = multiRootRows(['/repo', '/api'], both, new Set(['/repo', '/api', '/repo/src']))
    expect(rows.map(r => `${r.level}:${r.entry.name}`)).toEqual([
      '1:repo', '2:src', '3:widgets', '3:index.ts', '2:docs', '2:README.md', '1:api', '2:lib', '2:main.go',
    ])
    expect(rows[0]).toMatchObject({ isRoot: true, expanded: true, root: '/repo', entry: { path: '/repo', kind: 'directory' } })
    expect(rows[2]!.root).toBe('/repo')
    expect(rows[7]!.root).toBe('/api')
  })

  it('collapses a folder like any other, and marks one still loading or failed', () => {
    const rows = multiRootRows(['/repo', '/api'], both, new Set(['/api']))
    expect(rows.map(r => `${r.level}:${r.entry.name}`)).toEqual(['1:repo', '1:api', '2:lib', '2:main.go'])
    expect(rows[0]).toMatchObject({ isRoot: true, expanded: false })
    const pending = multiRootRows(['/repo', '/web'], new Map(folders).set('/web', { error: 'EACCES' }), new Set(['/web']))
    expect(pending[1]).toMatchObject({ isRoot: true, expanded: true, error: 'EACCES' })
    expect(multiRootRows(['/repo', '/new'], folders, new Set(['/new']))[1]).toMatchObject({ loading: true })
  })

  it('moves between the folders with the keyboard', () => {
    const rows = multiRootRows(['/repo', '/api'], both, new Set(['/api']))
    expect(treeKeyMove(rows, 0, 'ArrowDown')).toEqual({ focus: '/api' })
    expect(treeKeyMove(rows, 0, 'ArrowRight')).toEqual({ expand: '/repo' })
    expect(treeKeyMove(rows, 2, 'ArrowLeft')).toEqual({ focus: '/api' })
    expect(treeKeyMove(rows, 1, 'ArrowLeft')).toEqual({ collapse: '/api' })
  })
})
