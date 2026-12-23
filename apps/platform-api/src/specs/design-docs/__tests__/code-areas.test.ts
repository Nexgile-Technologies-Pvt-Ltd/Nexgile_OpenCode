/** RPO-6: which folders a project is proposed to index first, what a run's paths mean, and how much an index has room for; no database. */
import { describe, expect, test } from 'bun:test'
import { INDEX_MIN_FILES as RUNNER_MIN_FILES } from '@nexgile/server-core/services/code-index'
import { madeUpFile } from '../../../../../../packages/shared/src/codebase-index/__tests__/made-up-repository.ts'
import { filesOfAreas, folderInRepository, INDEX_MIN_FILES, OPEN_AREAS, proposeAreas, roomOf } from '../code-areas.ts'
import type { KeptStatus } from '../../../code-index/store.ts'

const many = (folder: string, n: number) => Array.from({ length: n }, (_, i) => `${folder}/f${i}.ts`)
/** 8,300 files: two large systems of three parts each, a flat folder, and documents. */
const FILES = [...many('systems/billing/core/src', 900), ...many('systems/billing/api', 600), ...many('systems/billing/ui', 500), ...many('systems/claims/core', 1200), ...many('systems/claims/api', 700), ...many('systems/claims/old', 100), ...many('flat', 4000), ...many('docs', 300)]
const rows = (r: ReturnType<typeof proposeAreas>) => r.map((x) => [x.path, x.reason, x.files, x.linked, x.changes])

describe('the proposal', () => {
  test('nothing while all files have room', () => {
    expect(proposeAreas({ files: FILES, room: FILES.length, linked: FILES.slice(0, 5), changes: null, chosen: [] })).toEqual([])
    expect(proposeAreas({ files: FILES, room: Number.POSITIVE_INFINITY, linked: FILES, changes: [], chosen: [] })).toEqual([])
    expect(proposeAreas({ files: [], room: 1, linked: ['a'], changes: [], chosen: [] })).toEqual([])
  })

  test('the folders with the most linked files, then the ones that changed most, each a part of the product and not half of it', () => {
    const proposed = proposeAreas({
      files: FILES,
      room: 5000,
      linked: ['systems/claims/api/f1.ts', 'systems/claims/api/f2.ts', 'systems/claims/api/f2.ts', 'systems/billing/ui/f1.ts', 'systems/claims/api', 'gone/x.ts', 'README.md', 'systems', ''],
      changes: [{ folder: 'systems/billing/ui', changes: 3 }, { folder: 'systems/billing/api/deep/gone', changes: 40 }, { folder: 'docs', changes: 7 }, { folder: 'systems/claims/old', changes: 90 }, { folder: 'systems', changes: 500 }, { folder: '', changes: 9 }],
      chosen: [],
    })
    expect(rows(proposed)).toEqual([
      ['systems/claims/api', 'documents', 700, 3, 0],
      ['systems/billing/ui', 'documents', 500, 1, 3],
      ['systems/claims/old', 'changes', 100, 0, 90],
      ['systems/billing/api', 'changes', 600, 0, 40],
      ['docs', 'changes', 300, 0, 7],
    ])
  })

  test('a folder without folders is one row, however large; a large one with a link in it is too', () => {
    expect(rows(proposeAreas({ files: FILES, room: 5000, linked: ['flat/f3.ts', 'systems/billing/core/src/f1.ts'], changes: null, chosen: [] }))).toEqual([
      ['flat', 'documents', 4000, 1, null],
      ['systems/billing/core/src', 'documents', 900, 1, null],
    ])
  })

  test('until the room is filled: what is chosen counts, and is not proposed again, nor a folder in it', () => {
    const changes = ['systems/billing/core/src', 'systems/billing/api', 'systems/claims/core', 'flat', 'docs'].map((folder, i) => ({ folder, changes: 100 - i }))
    expect(proposeAreas({ files: FILES, room: 1500, linked: [], changes, chosen: [] }).map((r) => r.path)).toEqual(['systems/billing/core/src', 'systems/billing/api'])
    expect(proposeAreas({ files: FILES, room: 3000, linked: [], changes, chosen: ['systems/billing'] }).map((r) => r.path)).toEqual(['systems/claims/core'])
    expect(proposeAreas({ files: FILES, room: 1500, linked: [], changes, chosen: ['systems/billing'] })).toEqual([])
    const small = Array.from({ length: 60 }, (_, i) => many(`p${i}`, 50)).flat()
    expect(proposeAreas({ files: small, room: 2900, linked: [], changes: Array.from({ length: 60 }, (_, i) => ({ folder: `p${i}`, changes: i + 1 })), chosen: [] })).toHaveLength(20)
  })

  test('90,000 files in a moment, and the folders fit', () => {
    const files = Array.from({ length: 90_000 }, (_, i) => madeUpFile(i).path)
    const started = performance.now()
    const proposed = proposeAreas({ files, room: 45_000, linked: files.filter((_, i) => i % 1000 === 3), changes: files.filter((_, i) => i % 50 === 0).map((p, i) => ({ folder: p.slice(0, p.lastIndexOf('/')), changes: 1 + (i % 7) })), chosen: [] })
    expect(performance.now() - started).toBeLessThan(3000)
    expect(proposed.length).toBeGreaterThan(5)
    for (const p of proposed) expect(p.files).toBeLessThanOrEqual(5000)
    expect(filesOfAreas(files, proposed.map((p) => p.path))).toEqual(proposed.map((p) => p.files))
  }, 20_000)
})

test('the files of areas: one that is in two counts for the first', () => {
  expect(filesOfAreas(FILES, ['systems/billing/api', 'systems/billing', 'nowhere', 'docs/f1.ts'])).toEqual([600, 1400, 0, 1])
  expect(filesOfAreas(FILES, [])).toEqual([])
})

test("a run's paths are folders of the repository they name, or of each", () => {
  const of = (path: string) => folderInRepository(path, 'Acme/Billing')
  expect([of('src/billing'), of('src/billing/'), of('./src/billing/**'), of('src/billing/*'), of('acme/billing//src/x'), of('other/repo//src/x'), of('acme/billing//'), of('../x'), of('/etc'), of('src/a.ts')]).toEqual(['src/billing', 'src/billing', 'src/billing', 'src/billing', 'src/x', null, null, null, null, 'src/a.ts'])
})

test('the room: what a full index holds, everything when all of it fitted, the least before any index', () => {
  const status = (o: Partial<KeptStatus>) => ({ state: 'ready', fileCount: 0, chunkCount: 0, symbolCount: 0, fileTotal: null, truncated: false, areas: [], commit: null, updatedAt: null, lastError: null, leftOut: null, ...o }) as KeptStatus
  expect([roomOf(null), roomOf(status({})), roomOf(status({ fileCount: 42_000, truncated: true })), roomOf(status({ fileCount: 42_000 }))]).toEqual([INDEX_MIN_FILES, INDEX_MIN_FILES, 42_000, Number.POSITIVE_INFINITY])
})

test('the numbers that the runner and its schema have too', async () => {
  expect(INDEX_MIN_FILES).toBe(RUNNER_MIN_FILES)
  const { RunnerRepository } = await import('@nexgile/platform-client/internal')
  const { CODE_AREA_LIMITS, CODE_INDEX_AREAS } = await import('@nexgile/platform-client')
  const repository = { id: 'r', fullName: 'a/b', cloneUrl: 'https://x.test/a/b.git', defaultBranch: 'main', mountPath: '/w/a/b' }
  const list = (n: number) => Array.from({ length: n }, (_, i) => `src/${i}`)
  expect(RunnerRepository.safeParse({ ...repository, codeAreas: list(CODE_AREA_LIMITS.areas), openAreas: list(OPEN_AREAS) }).success).toBe(true)
  expect(RunnerRepository.safeParse({ ...repository, codeAreas: list(CODE_AREA_LIMITS.areas + 1) }).success).toBe(false)
  expect(RunnerRepository.safeParse({ ...repository, openAreas: list(OPEN_AREAS + 1) }).success).toBe(false)
  expect(CODE_INDEX_AREAS).toBe(CODE_AREA_LIMITS.areas + OPEN_AREAS)
})
