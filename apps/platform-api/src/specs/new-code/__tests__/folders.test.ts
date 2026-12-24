/** RPO-8: the rows of new code after a look at the branch (`../folders.ts`). */
import { describe, expect, test } from 'bun:test'
import type { BranchChanges } from '../changes.ts'
import { FILES_KEPT, foldersAfter, FOLDERS_KEPT, isIn, type NewFolder } from '../folders.ts'

const T0 = new Date('2026-12-01T10:00:00Z')
const T1 = new Date('2026-12-08T10:00:00Z')
const C0 = 'a'.repeat(40)
const C1 = 'b'.repeat(40)

const row = (folder: string, files: string[], o: Partial<NewFolder> = {}): NewFolder => ({ id: `row-${folder}`, folder, files, more: 0, firstCommit: C0, firstSeenAt: T0, lastAddedAt: T0, leftOut: false, ...o })

function look(rows: NewFolder[], branch: string[], o: { added?: string[]; moved?: Record<string, string>; covered?: string[]; notCode?: string[] } = {}) {
  const changes: BranchChanges = { added: o.added ?? [], moved: new Map(Object.entries(o.moved ?? {})) }
  const covered = (p: string) => (o.covered ?? []).some((c) => p === c || p.startsWith(`${c}/`))
  return foldersAfter(rows, { changes, files: new Map(branch.map((p) => [p, true])), isUncovered: (p) => !covered(p) && !(o.notCode ?? []).includes(p), commit: C1, at: T1 })
}
const short = (rows: NewFolder[]) => rows.map((r) => [r.folder, r.files.length + r.more])

describe('which folder', () => {
  test('eight files of a new module are one row, at the topmost folder that came', () => {
    const files = ['refund.ts', 'policy.ts', 'store.ts', 'routes.ts', 'api/create.ts', 'api/list.ts', 'jobs/remind.ts', 'jobs/close.ts'].map((f) => `src/refunds/${f}`)
    const { rows } = look([], ['src/pay/pay.ts', ...files], { added: files })
    expect(rows).toEqual([{ id: null, folder: 'src/refunds', files: [...files].sort(), more: 0, firstCommit: C1, firstSeenAt: T1, lastAddedAt: T1, leftOut: false }])
  })

  test('a test, a text and a moved file of the module do not make its folder an old one', () => {
    const { rows } = look([], ['src/a.ts', 'src/refunds/x.ts', 'src/refunds/x.test.ts', 'src/refunds/README.md', 'src/refunds/in/moved.ts', 'src/refunds/in/y.ts'], {
      added: ['src/refunds/x.ts', 'src/refunds/x.test.ts', 'src/refunds/README.md', 'src/refunds/in/y.ts'],
      moved: { 'src/refunds/in/moved.ts': 'src/moved.ts' },
      notCode: ['src/refunds/x.test.ts', 'src/refunds/README.md'],
    })
    expect(rows.map((r) => [r.folder, r.files])).toEqual([['src/refunds', ['src/refunds/in/y.ts', 'src/refunds/x.ts']]])
  })

  test('a new file in a folder that was there is listed under its own folder, one at the root under the root', () => {
    const { rows } = look([], ['src/pay/old.ts', 'src/pay/new.ts', 'src/pay/deep/new/z.ts', 'main.ts', 'old.ts'], { added: ['src/pay/new.ts', 'src/pay/deep/new/z.ts', 'main.ts'] })
    expect(rows.map((r) => [r.folder, r.files])).toEqual([
      ['', ['main.ts']],
      ['src/pay', ['src/pay/new.ts']],
      ['src/pay/deep', ['src/pay/deep/new/z.ts']],
    ])
  })

  test('a whole new repository gives its top folders, never the root for what is below', () => {
    const { rows } = look([], ['a.ts', 'src/x/y.ts', 'web/z.ts'], { added: ['a.ts', 'src/x/y.ts', 'web/z.ts'] })
    expect(short(rows)).toEqual([['', 1], ['src', 1], ['web', 1]])
  })

  test('folders whose names begin alike are not mixed up', () => {
    expect(isIn('src/refunds-v2/a.ts', 'src/refunds')).toBe(false)
    expect(isIn('src/refunds/a.ts', '')).toBe(false)
    const { rows } = look([row('src/refunds', ['src/refunds/a.ts'])], ['src/refunds/a.ts', 'src/refunds-v2/a.ts'], { added: ['src/refunds-v2/a.ts'] })
    expect(short(rows)).toEqual([['src/refunds', 1], ['src/refunds-v2', 1]])
  })

  test('covered files, and files that are no code of the product, are not listed', () => {
    const { rows } = look([], ['src/pay/a.ts', 'src/pay/b.test.ts', 'gen/x.ts'], { added: ['src/pay/a.ts', 'src/pay/b.test.ts', 'gen/x.ts'], covered: ['src/pay'], notCode: ['gen/x.ts'] })
    expect(rows).toEqual([])
  })
})

describe('the next pushes', () => {
  test('files of a listed folder join its row, whose age stays', () => {
    const { rows } = look([row('src/refunds', ['src/refunds/a.ts'])], ['src/refunds/a.ts', 'src/refunds/api/b.ts'], { added: ['src/refunds/api/b.ts'] })
    expect(rows).toEqual([row('src/refunds', ['src/refunds/a.ts', 'src/refunds/api/b.ts'], { lastAddedAt: T1 })])
  })

  test('a new module below a folder that was there has a row of its own, also when a new file listed that folder before', () => {
    const src = row('src', ['src/loose.ts'])
    const branch = ['src/loose.ts', 'src/old.ts', 'src/pay/old.ts', 'src/pay/new.ts', 'src/refunds/a.ts', 'src/refunds/api/b.ts', 'src/refunds/README.md']
    const added = ['src/pay/new.ts', 'src/refunds/a.ts', 'src/refunds/api/b.ts', 'src/refunds/README.md']
    const { rows } = look([src], branch, { added, notCode: ['src/refunds/README.md'] })
    // A file in a folder that was there goes on joining the row above it.
    expect(rows.map((r) => [r.folder, r.files, r.firstCommit])).toEqual([
      ['src', ['src/loose.ts', 'src/pay/new.ts'], C0],
      ['src/refunds', ['src/refunds/a.ts', 'src/refunds/api/b.ts'], C1],
    ])
    // What came later joins the module, not the folder above it.
    const next = look(rows.map((r) => ({ ...r, id: r.folder })), [...branch, 'src/refunds/jobs/c.ts'], { added: ['src/refunds/jobs/c.ts'], notCode: ['src/refunds/README.md'] })
    expect(short(next.rows)).toEqual([['src', 2], ['src/refunds', 3]])
    // The rest of the folder has a document, or is no code: it may have come whole, and its row takes what comes.
    expect(short(look([src], branch, { added, covered: ['src/old.ts', 'src/pay/old.ts'], notCode: ['src/refunds/README.md'] }).rows)).toEqual([['src', 4]])
    // Somebody left the folder out, with everything that comes into it.
    expect(short(look([row('src', ['src/loose.ts'], { leftOut: true })], branch, { added, notCode: ['src/refunds/README.md'] }).rows)).toEqual([['src', 4]])
  })

  test('the same change seen twice adds nothing', () => {
    const once = look([], ['src/x/a.ts', 'b.ts'], { added: ['src/x/a.ts'] }).rows
    expect(look(once, ['src/x/a.ts', 'b.ts'], { added: ['src/x/a.ts'] }).rows).toEqual(once)
  })

  test('a folder left out takes them too, and does not come back', () => {
    const out = row('src/refunds', [], { leftOut: true })
    const { rows } = look([out], ['src/refunds/a.ts', 'src/refunds/api/b.ts'], { added: ['src/refunds/a.ts', 'src/refunds/api/b.ts'] })
    expect(rows).toEqual([{ ...out, files: ['src/refunds/a.ts', 'src/refunds/api/b.ts'], lastAddedAt: T1 }])
  })

  test('the row of the deepest listed folder gets the file', () => {
    const { rows } = look([row('src', ['src/x.ts']), row('src/pay', [], { leftOut: true })], ['src/x.ts', 'src/pay/a.ts', 'src/other/b.ts'], { added: ['src/pay/a.ts', 'src/other/b.ts'] })
    expect(short(rows)).toEqual([['src', 2], ['src/pay', 1]])
  })

  test('a row goes when its folder is documented or gone; one that was left out stays', () => {
    const rows = [row('src/a', ['src/a/1.ts', 'src/a/2.ts']), row('src/b', ['src/b/1.ts']), row('src/c', ['src/c/1.ts'], { leftOut: true })]
    expect(look(rows, ['src/a/1.ts', 'src/a/2.ts'], { covered: ['src/a/1.ts'] }).rows).toEqual([row('src/a', ['src/a/2.ts']), row('src/c', [], { leftOut: true })])
    expect(short(look(rows, ['src/a/1.ts', 'src/a/2.ts', 'src/b/1.ts'], { covered: ['src/a'] }).rows)).toEqual([['src/b', 1], ['src/c', 0]])
  })
})

describe('moves', () => {
  test('a moved file is not new', () => {
    expect(look([], ['src/pay/a.ts'], { moved: { 'src/pay/a.ts': 'lib/a.ts' } }).rows).toEqual([])
  })

  test('a listed folder that moves keeps its commit and its age', () => {
    const { rows } = look([row('src/refunds', ['src/refunds/a.ts', 'src/refunds/b.ts'])], ['main.ts', 'src/returns/a.ts', 'src/returns/b.ts', 'src/returns/c.ts'], {
      moved: { 'src/returns/a.ts': 'src/refunds/a.ts', 'src/returns/b.ts': 'src/refunds/b.ts' },
      added: ['src/returns/c.ts'],
    })
    expect(rows).toEqual([row('src', ['src/returns/a.ts', 'src/returns/b.ts', 'src/returns/c.ts'], { id: null, folder: 'src', lastAddedAt: T1 })])
  })

  test('one that was left out is not listed again elsewhere', () => {
    const { rows } = look([row('src/refunds', ['src/refunds/a.ts'], { leftOut: true })], ['src/x.ts', 'src/returns/a.ts'], { moved: { 'src/returns/a.ts': 'src/refunds/a.ts' } })
    expect(short(rows)).toEqual([['src/refunds', 0]])
  })
})

describe('very large changes', () => {
  test('a folder keeps the names of its first files and counts the others', () => {
    const files = Array.from({ length: FILES_KEPT + 250 }, (_, i) => `src/big/f${String(i).padStart(5, '0')}.ts`)
    const first = look([], ['main.ts', ...files], { added: files }).rows
    expect(first).toHaveLength(1)
    expect([first[0]!.files.length, first[0]!.more]).toEqual([FILES_KEPT, 250])
    expect(short(look(first, ['main.ts', ...files]).rows)).toEqual([['src', FILES_KEPT + 250]])
    // documented or removed: the counted ones go too
    expect(look(first, ['main.ts', ...files], { covered: ['src/big'] }).rows).toEqual([])
    expect(look(first, ['main.ts']).rows).toEqual([])
  })

  test('at most so many folders, the ones with the most files', () => {
    const files = Array.from({ length: FOLDERS_KEPT + 20 }, (_, i) => `m${i}/old.ts`)
    const added = files.map((f, i) => (i < 3 ? [f.replace('old', 'a'), f.replace('old', 'b')] : [f.replace('old', 'a')])).flat()
    const { rows, dropped } = look([], [...files, ...added], { added })
    expect(rows).toHaveLength(FOLDERS_KEPT)
    expect(dropped).toBe(20)
    expect(rows.filter((r) => r.files.length === 2)).toHaveLength(3)
  })

  test('100,000 new files take well under a few seconds', () => {
    const files = Array.from({ length: 100_000 }, (_, i) => `src/area${i % 40}/part${i % 400}/f${i}.ts`)
    const started = performance.now()
    const { rows } = look([], ['old.ts', ...files], { added: files })
    expect(rows).toHaveLength(1)
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})
