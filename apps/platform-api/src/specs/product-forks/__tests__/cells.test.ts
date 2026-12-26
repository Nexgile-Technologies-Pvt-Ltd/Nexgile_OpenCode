/** RPO-15 step 2: what a fork does with a feature, without what is only written differently. */
import { describe, expect, test } from 'bun:test'
import { FORK_LIMITS } from '@nexgile/platform-client'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { compareItem, compareItems, type ReadPair, type Seen, type Sides, type StoredPair } from '../cells.ts'
import { counterpartsOf, itemsOf, pairFiles, type Files } from '../files.ts'

type Repo = Record<string, string | null>
const sha = (text: string | null) => (text === null ? 'binary' : new Bun.CryptoHasher('sha1').update(text).digest('hex'))
const tree = (files: Repo): Files => new Map(Object.entries(files).map(([path, text]): [string, TreeFile] => [path, { sha: sha(text), size: text?.length ?? 9, type: 'blob' }]))
const foldersOf = (files: Repo) => new Set(Object.keys(files).flatMap((p) => p.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))))
const OLD = { 'src/refund.ts': 'old' }

/** What is compared of two repositories, with these folders as features; a file with the text null cannot be read. */
function prepared(base: Repo, fork: Repo, folders: string[], before?: Repo) {
  const [b, f] = [tree(base), tree(fork)]
  const files = pairFiles({ base: b, fork: f, ancestor: before ? { files: tree(before), toBase: new Map(), toFork: new Map() } : null })
  const where = counterpartsOf(files)
  const code = { base: () => true, fork: () => true }
  const { items, differing } = itemsOf(files, { base: b, fork: f }, folders.map((path) => ({ documentId: path.split('/').at(-1)!, targets: new Set([path]), evidence: new Set() })), code, [], 60, where)
  const asked: string[] = []
  const readBefore = async (path: string) => {
    asked.push(path)
    return before![path]?.split('\n') ?? null
  }
  const sides: Sides = { base: { files: b, folders: foldersOf(base) }, fork: { files: f, folders: foldersOf(fork) }, where, before: before ? readBefore : null }
  const reads: string[] = []
  const read = async (pairs: readonly StoredPair[]) =>
    pairs.map((file): ReadPair => {
      reads.push(file.base ?? file.fork!)
      const [before, after] = [file.base === null ? null : base[file.base]!, file.fork === null ? null : fork[file.fork]!]
      const unread = (file.base !== null && before === null) || (file.fork !== null && after === null)
      return { file, unread, path: file.fork, previousPath: file.base, before: before?.split('\n') ?? null, after: after?.split('\n') ?? null }
    })
  return { items, sides, differing, read, reads, asked }
}

/** Compares the folder `src/refunds` of two repositories. */
async function compare(base: Repo, fork: Repo, opts: { before?: Repo; room?: number } = {}): Promise<Seen & { reads: number; asked: string[] }> {
  const { items, sides, differing, read, reads, asked } = prepared(base, fork, ['src/refunds'], opts.before)
  const seen = await compareItem(items[0]!, sides, differing, { files: opts.room ?? 2_000 }, read)
  return { ...seen, reads: reads.length, asked }
}

const REFUND = `import { db } from './db'
export function refund(order, amount) {
  if (amount > 500) {
    throw new Error('A refund over 500 needs a manager')
  }
  return db.save({ order, amount, at: Date.now() })
}`
const REPORT = `export function monthlyReport(orders) {
  const rows = orders.filter((o) => o.refunded).map((o) => [o.id, o.amount])
  return rows.map((r) => r.join(';')).join('\\n')
}`

describe('compareItem', () => {
  test('the same files are never read, and still open on both sides', async () => {
    const both = { 'src/refunds/refund.ts': REFUND }
    const seen = await compare(both, { 'app/refunds/refund.ts': REFUND })
    expect(seen).toMatchObject({ verdict: 'same', reads: 0, pairs: [], files: { same: 1, changed: 0, missing: 0, only: 0 }, places: [{ kind: 'same', base: { path: 'src/refunds/refund.ts', from: null }, fork: { path: 'app/refunds/refund.ts', from: null } }] })
  })

  test('another format, other imports, comments and a file that was cut in two are no difference', async () => {
    const formatted = `// Acme GmbH\nimport { db } from '../db/index'\n\nexport function refund(order, amount)\n{\n    if (amount > 500)\n    {\n        throw new Error("A refund over 500 needs a manager");\n    }\n    return db.save({\n        order,\n        amount,\n        at: Date.now(),\n    });\n}\n`
    expect(await compare({ 'src/refunds/refund.ts': REFUND }, { 'src/refunds/refund.ts': formatted })).toMatchObject({ verdict: 'same', cause: null, pairs: [], files: { same: 1, changed: 0 } })
    const cut = await compare({ 'src/refunds/refund.ts': `${REFUND}\n${REPORT}` }, { 'src/refunds/refund.ts': REFUND, 'lib/report.ts': REPORT })
    expect(cut).toMatchObject({ verdict: 'same', files: { same: 1, changed: 0, only: 0 } })
  })

  test('a changed rule names its lines on both sides, and who changed it', async () => {
    const seen = await compare({ 'src/refunds/refund.ts': REFUND, 'src/refunds/report.ts': REPORT }, { 'src/refunds/refund.ts': REFUND.replace('> 500', '> 200'), 'src/refunds/report.ts': REPORT }, { before: { 'src/refunds/refund.ts': REFUND, 'src/refunds/report.ts': REPORT } })
    expect(seen).toMatchObject({
      verdict: 'different',
      cause: 'fork',
      readable: true,
      files: { same: 1, changed: 1, missing: 0, only: 0 },
      pairs: [{ base: 'src/refunds/refund.ts', fork: 'src/refunds/refund.ts', cause: 'fork' }],
      places: [{ kind: 'different', base: { path: 'src/refunds/refund.ts', from: 1, to: 7 }, fork: { path: 'src/refunds/refund.ts', from: 1, to: 7 } }],
    })
    expect(seen.digest).toHaveLength(64)
  })

  test('a file that both changed: each place says who changed those lines, and a side that only formatted it changed nothing', async () => {
    const path = 'src/refunds/refund.ts'
    const file = `${REFUND}\n${'const line = 1\n'.repeat(20)}${REPORT}`
    const formatted = file.replaceAll('  ', '    ').replaceAll("'", '"')
    const newer = file.replace('> 500', '> 300')
    // the fork ran a formatter only: what is different is what the product went on with
    const later = await compare({ [path]: newer }, { [path]: formatted }, { before: { [path]: file } })
    expect(later).toMatchObject({ verdict: 'different', cause: 'base', asked: [path], pairs: [{ base: path, fork: path, cause: 'base' }], places: [{ cause: 'base' }] })
    expect(later.pairs[0]).not.toHaveProperty('was')
    // both changed a rule: the file is both sides', and each place is one's
    const both = await compare({ [path]: newer }, { [path]: formatted.replace('o.amount]', 'o.amount, o.currency]') }, { before: { [path]: file } })
    expect(both).toMatchObject({ cause: 'both', pairs: [{ cause: 'both', was: path }], places: [{ cause: 'base', base: { from: 1 } }, { cause: 'fork', base: { from: 23 } }] })
    // nobody asks when one side alone changed the file, and nobody guesses when its text of then is not known, or there is no room to ask
    expect((await compare({ [path]: file }, { [path]: newer }, { before: { [path]: file } })).asked).toEqual([])
    const unknown = { cause: 'both', pairs: [{ cause: 'both', was: path }], places: [{ cause: 'both' }] }
    expect(await compare({ [path]: newer }, { [path]: formatted }, { before: { [path]: null } })).toMatchObject(unknown)
    expect(await compare({ [path]: newer }, { [path]: formatted }, { before: { [path]: file }, room: 1 })).toMatchObject({ ...unknown, asked: [] })
  })

  test('what the fork took away is missing there; what came to the base later was never there', async () => {
    const base = { 'src/refunds/refund.ts': REFUND, 'src/a.ts': 'a' }
    const fork = { 'src/a.ts': 'a' }
    const gone = await compare(base, fork, { before: { ...base } })
    expect(gone).toMatchObject({ verdict: 'missing', cause: 'fork', files: { missing: 1 }, places: [{ kind: 'missing', base: { path: 'src/refunds/refund.ts' }, fork: { folder: 'src' } }] })
    expect(await compare(base, fork, { before: { 'src/a.ts': 'a', ...OLD } })).toMatchObject({ verdict: 'missing', cause: 'base' })
  })

  test('a folder that the fork does not have is missing with its empty files too', async () => {
    const base = { 'src/refunds/refund.ts': REFUND, 'src/refunds/__init__.py': '', 'src/a.ts': 'a' }
    const gone = await compare(base, { 'src/a.ts': 'a' }, { before: { ...base } })
    expect(gone).toMatchObject({ verdict: 'missing', cause: 'fork', files: { same: 0, changed: 0, missing: 2, only: 0 } })
    expect(gone.places.map((p) => p.kind)).toEqual(['missing', 'missing'])
  })

  test('one file less or one more of a feature is a difference of the feature', async () => {
    const base = { 'src/refunds/refund.ts': REFUND, 'src/refunds/report.ts': REPORT }
    expect(await compare(base, { 'src/refunds/refund.ts': REFUND })).toMatchObject({ verdict: 'different', files: { same: 1, missing: 1 }, places: [{ kind: 'missing', fork: { folder: 'src/refunds' } }] })
    expect(await compare({ 'src/refunds/refund.ts': REFUND }, base)).toMatchObject({ verdict: 'different', files: { same: 1, only: 1 }, places: [{ kind: 'only', base: { folder: 'src/refunds' }, fork: { path: 'src/refunds/report.ts' } }] })
  })

  test('a feature that went into another file with a change is not called missing', async () => {
    const seen = await compare({ 'src/refunds/refund.ts': REFUND, 'src/pay.ts': 'export const pay = 1' }, { 'src/pay.ts': `export const pay = 1\n${REFUND.replace('> 500', '> 200')}` })
    expect(seen).toMatchObject({ verdict: 'different', files: { missing: 1 } })
    expect(seen.pairs).toContainEqual({ base: 'src/pay.ts', fork: 'src/pay.ts', cause: null, other: true })
  })

  test('a feature without code in the base says so, and a file without text counts as changed', async () => {
    expect(await compare({ 'src/a.ts': 'a' }, { 'src/a.ts': 'a', 'src/refunds/x.ts': REFUND })).toMatchObject({ verdict: 'unknown', reason: 'no_code' })
    const [base, fork] = [new Map(tree({ 'src/refunds/a.ts': null })), { 'src/refunds/a.ts': REFUND }]
    expect(base.size).toBe(1)
    expect(await compare({ 'src/refunds/a.ts': null }, fork)).toMatchObject({ verdict: 'different', readable: false, files: { changed: 1 } })
  })

  test('more files than it may read: nothing is guessed, except that nothing of it is there', async () => {
    const many = (text: string) => Object.fromEntries(Array.from({ length: FORK_LIMITS.filesPerItem + 1 }, (_, i) => [`src/refunds/f${i}.ts`, `${text} ${i}`]))
    expect(await compare(many('a'), many('b'))).toMatchObject({ verdict: 'unknown', reason: 'too_many_files', reads: 0 })
    const missing = await compare(many('a'), { 'src/z.ts': 'z' })
    expect(missing).toMatchObject({ verdict: 'missing', reads: 0, morePlaces: FORK_LIMITS.filesPerItem + 1 - FORK_LIMITS.places })
    expect(await compare({ 'src/refunds/a.ts': 'a', 'src/refunds/b.ts': 'b' }, { 'src/refunds/a.ts': 'c', 'src/refunds/b.ts': 'd' }, { room: 1 })).toMatchObject({ reason: 'too_many_files', reads: 0 })
  })

  test('the sign of what is read changes with the content and with who changed it, not with the rest', async () => {
    const [base, fork] = [{ 'src/refunds/refund.ts': REFUND }, { 'src/refunds/refund.ts': REFUND.replace('> 500', '> 200') }]
    const { digest } = await compare(base, fork)
    expect((await compare({ ...base, 'src/z.ts': '1' }, { ...fork, 'src/z.ts': '2' })).digest).toBe(digest)
    expect((await compare(base, { 'src/refunds/refund.ts': REFUND.replace('> 500', '> 300') })).digest).not.toBe(digest)
    expect((await compare(base, fork, { before: base })).digest).not.toBe(digest)
  })
})

describe('compareItems', () => {
  const folders = ['src/a', 'src/b', 'src/c']
  const all = (texts: Partial<Record<string, string>>): Repo => Object.fromEntries(folders.map((f) => [`${f}/main.ts`, texts[f] ?? 'export const same = 1']))

  test('what looks for lines of a file that went away leaves the room that the features after it need', async () => {
    // the first two lost a file each, so any file that differs may hold its lines now
    const base: Repo = { 'src/a/refund.ts': REFUND, 'src/b/report.ts': REPORT, ...all({ 'src/c': 'export const days = 14' }) }
    const fork: Repo = { ...all({ 'src/c': 'export const days = 30' }) }
    const { items, sides, differing, read, reads } = prepared(base, fork, folders)
    const seen = await compareItems(items, sides, differing, { files: 3 }, read)
    expect(seen.slice(0, 3).map((s) => [s.verdict, s.reason])).toEqual([['different', null], ['different', null], ['different', null]])
    expect(reads).toEqual(['src/a/refund.ts', 'src/b/report.ts', 'src/c/main.ts'])
  })

  test('without room for all, what the fork changed itself comes first', async () => {
    const before = all({})
    const [base, fork] = [all({ 'src/a': 'export const newer = 2', 'src/b': 'export const newer = 3' }), all({ 'src/c': 'export const own = 4' })]
    const { items, sides, differing, read, reads } = prepared(base, fork, folders, before)
    const seen = await compareItems(items, sides, differing, { files: 2 }, read)
    expect(seen.slice(0, 3).map((s) => [s.verdict, s.reason])).toEqual([['different', null], ['unknown', 'too_many_files'], ['different', null]])
    expect(reads).toEqual(['src/c/main.ts', 'src/a/main.ts'])
  })

  test('in one folder too: what the fork changed stands before what only the product went on with', async () => {
    const before: Repo = { 'src/a/admin.ts': 'export const a = 1', 'src/a/limits.ts': 'export const max = 500' }
    const { items, sides, differing, read } = prepared({ ...before, 'src/a/admin.ts': 'export const a = 2' }, { ...before, 'src/a/limits.ts': 'export const max = 200' }, ['src/a'], before)
    const [seen] = await compareItems(items, sides, differing, { files: 100 }, read)
    expect(seen).toMatchObject({ cause: 'both', pairs: [{ base: 'src/a/limits.ts', cause: 'fork' }, { base: 'src/a/admin.ts', cause: 'base' }], places: [{ base: { path: 'src/a/limits.ts' } }, { base: { path: 'src/a/admin.ts' } }] })
  })
})
