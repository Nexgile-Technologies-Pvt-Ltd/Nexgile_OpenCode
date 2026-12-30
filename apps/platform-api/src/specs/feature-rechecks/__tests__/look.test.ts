/** RUL-7: what is said of a feature's files in one repository (`compareFeature` in look.ts), without a host. */
import { describe, expect, test } from 'bun:test'
import { RECHECK_LIMITS } from '@nexgile/platform-client'
import type { TreeFile } from '../../design-docs/tree-cache.ts'
import { changesOfTrees } from '../../new-code/changes.ts'
import type { GitHostClient, RepoRef } from '../../repo-sync/git-host.ts'
import type { FeatureCode, PairToRead, TwoTrees } from '../feature-files.ts'
import { compareFeature, isWrittenDifferently, readPairs, together } from '../look.ts'

type Files = Record<string, string>
const tree = (files: Files) => new Map<string, TreeFile>(Object.entries(files).map(([path, text]) => [path, { sha: String(Bun.hash(text)), size: text.length, type: 'blob' }]))
const NAMED = new Map<string, string>()

/** Compares; answers also which files were read. */
async function compare(code: Partial<FeatureCode> & { targets: Set<string> }, before: Files, now: Files, o: { renames?: Map<string, string>; lines?: Files; lost?: boolean; room?: number; unknown?: string[] } = {}) {
  const [a, b] = [tree(before), tree(now)]
  for (const path of o.unknown ?? []) a.set(path, { ...a.get(path)!, sha: '' })
  const trees: TwoTrees = { before: a, now: b, moved: new Map([...changesOfTrees(a, b).moved, ...(o.renames ?? NAMED)]), isCode: () => true }
  const read: string[] = []
  const room = { files: o.room ?? 1_000 }
  const got = await compareFeature({ evidence: { now: [], gone: [] }, ...code }, trees, (path) => (o.lines?.[path] ? [o.lines[path]] : []), o.lost ?? false, room, async (pairs: readonly PairToRead[]) => {
    read.push(...pairs.map((p) => p.path ?? p.previousPath!))
    return pairs.map((p) => ({ ...p, before: p.previousPath === null ? null : before[p.previousPath]!.split('\n'), after: p.path === null ? null : now[p.path]!.split('\n') }))
  })
  return { got, read, left: room.files }
}
const targets = (...paths: string[]) => ({ targets: new Set(paths) })
const LIMIT = 'export function refund(amount: number) {\n  return amount > 500 ? "approval" : "paid"\n}'
const FEE = 'export function lateFee(days: number) {\n  return days > 14 ? (days - 14) * 2 : 0\n}'
const GIFT = 'export function giftCard(card: string) {\n  return card.length === 16\n}'

describe('compareFeature', () => {
  test('nothing is read when nothing changed or files only moved', async () => {
    expect(await compare(targets('src'), { 'src/a.ts': LIMIT }, { 'src/a.ts': LIMIT, 'x.ts': GIFT })).toMatchObject({ got: { verdict: 'unchanged', files: 1 }, read: [], left: 1_000 })
    expect(await compare(targets('src'), { 'src/a.ts': LIMIT }, { 'lib/a.ts': LIMIT })).toMatchObject({ got: { verdict: 'moved', moved: 1, changed: 0 }, read: [] })
    expect((await compare(targets('src'), {}, { 'x.ts': GIFT })).got).toMatchObject({ verdict: 'unknown', reason: 'no_code' })
  })

  // GitLab does not name the content of the files of a push, so the list of that commit does not either
  test('a file whose earlier content the list does not know is read, and is unchanged when its lines are the same', async () => {
    const before = { 'src/a.ts': LIMIT, 'src/b.ts': GIFT }
    expect(await compare(targets('src'), before, before, { unknown: ['src/a.ts'] })).toMatchObject({ got: { verdict: 'unchanged', moved: 0, changed: 0, pairs: [] }, read: ['src/a.ts'] })
    expect((await compare(targets('src'), before, { ...before, 'src/a.ts': LIMIT.replace('  return', '\treturn') }, { unknown: ['src/a.ts'] })).got.verdict).toBe('moved')
    expect((await compare(targets('src'), before, { 'src/a.ts': LIMIT, 'lib/b.ts': GIFT }, { unknown: ['src/a.ts'] })).got).toMatchObject({ verdict: 'moved', moved: 1 })
    // it is no changed file that the agent gets to read
    expect((await compare(targets('src'), before, { ...before, 'src/b.ts': GIFT.replace('16', '19') }, { unknown: ['src/a.ts'] })).got).toMatchObject({ verdict: 'changed', changed: 1, pairs: [{ path: 'src/b.ts', previousPath: 'src/b.ts' }] })
  })

  test('a change, code that is gone, and lost evidence', async () => {
    expect((await compare(targets('src'), { 'src/a.ts': LIMIT }, { 'src/a.ts': LIMIT.replace('500', '300') })).got).toMatchObject({ verdict: 'changed', changed: 1 })
    expect((await compare(targets('src'), { 'src/a.ts': LIMIT }, { 'x.ts': GIFT })).got).toMatchObject({ verdict: 'gone', gone: 1, files: 0 })
    // only a comment is other words, and it was what a rule is proved with
    const files = [{ 'src/a.ts': `// above 500\n${LIMIT}` }, { 'src/a.ts': LIMIT }] as const
    expect((await compare(targets('src'), ...files)).got.verdict).toBe('moved')
    expect((await compare(targets('src'), ...files, { lost: true })).got).toMatchObject({ verdict: 'changed', changed: 0 })
  })

  test('a file that is gone beside one that changed is counted once, as gone', async () => {
    const before = { 'src/a.ts': LIMIT, 'src/b.ts': GIFT, 'src/c.ts': FEE }
    expect((await compare(targets('src'), before, { 'src/a.ts': LIMIT.replace('500', '300'), 'src/c.ts': FEE })).got).toMatchObject({ verdict: 'changed', changed: 1, gone: 1, files: 2 })
    expect((await compare(targets('src'), before, { 'src/a.ts': LIMIT, 'src/c.ts': FEE })).got).toMatchObject({ verdict: 'changed', changed: 0, gone: 1, pairs: [{ path: null, previousPath: 'src/b.ts' }] })
  })

  test('code that went into a file of another feature: what else changed there is not this feature\'s', async () => {
    const rest = Array.from({ length: 30 }, (_, i) => `export const row${i} = ${i}`).join('\n')
    const before = { 'src/a.ts': LIMIT, 'lib/gift.ts': `${GIFT}\n${rest}` }
    const now = { 'lib/gift.ts': `${GIFT.replace('16', '19')}\n${rest}\n${LIMIT}` }
    const moved = await compare({ ...targets('src'), evidence: { now: ['lib/gift.ts'], gone: [] } }, before, now, { lines: { 'lib/gift.ts': '  return amount > 500 ? "approval" : "paid"' } })
    expect(moved.got).toMatchObject({ verdict: 'moved', changed: 0, gone: 1, pairs: [{ path: null, previousPath: 'src/a.ts' }], others: [{ path: 'lib/gift.ts', previousPath: 'lib/gift.ts' }] })
    // with evidence that was there before, the file is the feature's
    const own = await compare({ ...targets('src'), evidence: { now: ['lib/gift.ts'], gone: [] } }, before, now, { lines: { 'lib/gift.ts': 'export function giftCard(card: string) {' } })
    expect(own.got).toMatchObject({ verdict: 'changed', changed: 1, others: [] })
  })

  test('the numbers of a mainframe\'s cards are read by nobody: a program with new ones is the same, and lines that were kept with them are found', async () => {
    const program = ['       IDENTIFICATION DIVISION.', '       PROCEDURE DIVISION.', '           IF WS-DAYS > 14', '              MOVE 5 TO WS-FEE.']
    const numbered = (step: number, lines = program) => lines.map((l, i) => l.padEnd(72) + String((i + 1) * step).padStart(8, '0')).join('\n')
    const files: Record<string, string> = { before: program.join('\n'), after: numbered(100), other: numbered(10, program.map((l) => l.replace('14', '21'))) }
    const host = { readFileAt: async (_: unknown, commit: string) => ({ bytes: new TextEncoder().encode(files[commit]!), sha: commit }) } as unknown as GitHostClient
    const read = (from: string, to: string) => readPairs(host, {} as RepoRef, { codePage: null }, { from, to }, [{ path: 'DUE.cbl', previousPath: 'DUE.cbl' }])
    const [same] = await read('before', 'after')
    expect(same!.after).toEqual(same!.before)
    expect((await read('after', 'other'))[0]).toMatchObject({ before: program, after: program.map((l) => l.replace('14', '21')) })
    // a file of others that the lines went into: with evidence that was there before, whenever it was kept, the file is the feature's
    const own = await compare({ ...targets('src'), evidence: { now: ['lib/DUE.cbl'], gone: [] } }, { 'src/a.ts': LIMIT, 'lib/DUE.cbl': files.before! }, { 'lib/DUE.cbl': files.before!.replace('14', '21') }, { lines: { 'lib/DUE.cbl': files.after!.split('\n')[3]! } })
    expect(own.got).toMatchObject({ verdict: 'changed', changed: 1, others: [] })
  })

  test('a new file that the host takes for the successor of another feature\'s is not that one with changes', async () => {
    const before = { 'src/a.ts': `${LIMIT}\n${FEE}`, 'lib/gone.ts': GIFT }
    const now = { 'src/a.ts': LIMIT, 'lib/fee.ts': FEE }
    const renames = new Map([['lib/fee.ts', 'lib/gone.ts']])
    const got = await compare({ ...targets('src'), evidence: { now: ['lib/fee.ts'], gone: [] } }, before, now, { renames, lines: { 'lib/fee.ts': FEE } })
    expect(got.got).toMatchObject({ verdict: 'moved', changed: 0, others: [{ path: 'lib/fee.ts', previousPath: 'lib/gone.ts' }] })
  })

  test('what no link and no evidence names is read only when lines are looked for, as far as there is room', async () => {
    const before = { 'src/a.ts': `${LIMIT}\n${FEE}`, 'lib/b.ts': GIFT }
    const now = { 'src/a.ts': LIMIT, 'lib/b.ts': `${GIFT}\n${FEE}` }
    expect(await compare(targets('src'), before, now)).toMatchObject({ got: { verdict: 'moved', others: [{ path: 'lib/b.ts' }] }, read: ['src/a.ts', 'lib/b.ts'], left: 998 })
    // no room for the others: the lines count as taken out, which is the careful answer
    expect(await compare(targets('src'), before, now, { room: 1 })).toMatchObject({ got: { verdict: 'changed', others: [] }, read: ['src/a.ts'], left: 0 })
    expect(await compare(targets('src'), before, now, { room: 0 })).toMatchObject({ got: { verdict: 'unknown', reason: 'not_yet' }, read: [], left: 0 })
  })

  test('more files than are compared: nothing is read, and code that is all gone is still told', async () => {
    const many = (text: string): Files => Object.fromEntries(Array.from({ length: RECHECK_LIMITS.filesPerFeature + 1 }, (_, i) => [`src/f${i}.ts`, `${text}${i}`]))
    expect(await compare(targets('src'), many('a'), many('b'))).toMatchObject({ got: { verdict: 'unknown', reason: 'too_many_files' }, read: [], left: 1_000 })
    expect(await compare(targets('src'), many('a'), { 'x.ts': GIFT })).toMatchObject({ got: { verdict: 'gone' }, read: [] })
  })
})

describe('together', () => {
  type Seen = Parameters<typeof together>[0][number]
  const repo = (n: number, verdict: Seen['verdict'], more: Partial<Seen> = {}): Seen => ({ verdict, reason: null, commits: { repositoryId: `r${n}`, repository: `octo/r${n}`, from: 'a', to: 'b' }, moved: 0, changed: 0, gone: 0, pairs: [], ...more })
  const pairs = (n: number) => Array.from({ length: n }, (_, i) => ({ repositoryId: 'r2', path: null, previousPath: `f${i}` }))
  const of = (...all: Seen[]) => {
    const t = together(all)
    return [t.verdict, t.reason, t.pairs.length]
  }

  test('what says most is said, and counts are added up', () => {
    expect(of(repo(1, 'unchanged'), repo(2, 'moved'))).toEqual(['moved', null, 0])
    expect(of(repo(1, 'gone'), repo(2, 'gone'))).toEqual(['gone', null, 0])
    expect(together([repo(1, 'moved', { moved: 3 }), repo(2, 'changed', { moved: 1, changed: 2, gone: 1 })])).toMatchObject({ verdict: 'changed', moved: 4, changed: 2, gone: 1, all: [{ repositoryId: 'r1' }, { repositoryId: 'r2' }] })
    expect(of()).toEqual(['unknown', 'no_code', 0])
  })

  test('code that is gone in one repository and there in another is read; beside one that is silent nothing is said', () => {
    expect(of(repo(1, 'unchanged'), repo(2, 'gone', { pairs: pairs(2) }))).toEqual(['changed', null, 2])
    expect(of(repo(1, 'unknown', { reason: 'host_unavailable', commits: null }), repo(2, 'gone', { pairs: pairs(2) }))).toEqual(['unknown', 'host_unavailable', 0])
    // more files than are compared
    expect(of(repo(1, 'unchanged'), repo(2, 'gone', { pairs: pairs(RECHECK_LIMITS.filesPerFeature + RECHECK_LIMITS.otherFiles + 1) }))).toEqual(['unknown', 'too_many_files', 0])
  })

  test('a changed one says why another repository was left out, unless that one is compared from now on', () => {
    const changed = repo(1, 'changed', { pairs: pairs(1) })
    const at = { repositoryId: 'r2', repository: 'octo/r2', from: 'a', to: 'b' }
    expect(of(changed, repo(2, 'unknown', { reason: 'installation_suspended', commits: null }))).toEqual(['changed', 'installation_suspended', 1])
    expect(of(changed, repo(2, 'unknown', { reason: 'not_yet', commits: { ...at, skipped: true } }))).toEqual(['changed', 'not_yet', 1])
    expect(of(changed, repo(2, 'unknown', { reason: 'first_look', commits: { ...at, from: null } }))).toEqual(['changed', null, 1])
    expect(of(repo(1, 'moved'), repo(2, 'unknown', { reason: 'commit_gone' }))).toEqual(['unknown', 'commit_gone', 0])
  })
})

describe('evidence that a push marked as changed and that is only written differently', () => {
  const piece = (lines: string, nowLines: string | null, path = 'src/range.ts', state: 'checked' | 'changed' | 'gone' = 'changed') => ({ state, path, nowPath: null, lines, nowLines })
  const before = ['  if (!header || isNaN(size)) {', '    return null;', '  }', '  if (start === "" && end === "") {', '    return null;', '  }'].join('\n')

  test('other quotes, a line broken differently, an empty line and a comment behind the code take nothing away', () => {
    // found with Magda: a tidied file made its feature "may do something else now", with 0 changed files
    const now = ['  if (', '    !header ||', '    isNaN(size)', '  ) {', '', '    return null; // nothing to cut', '  }', "  if (start === '' && end === '') {", '    return null', '  }'].join('\n')
    expect(isWrittenDifferently(piece(before, now))).toBe(true)
    expect(isWrittenDifferently(piece('  const limit = 500\n  return limit', '  /* the limit\n   of the bank */\n  const limit = 500\n  return limit;'))).toBe(true)
    expect(isWrittenDifferently(piece('if a:\n    b()\nc()', 'if a:\n\tb()\n\nc()  # later', 'pay/late.py'))).toBe(true)
  })

  test('another number, a "not", code that became a comment, and a comment that was the evidence are looked at', () => {
    expect(isWrittenDifferently(piece('  const limit = 500', '  const limit = 300'))).toBe(false)
    expect(isWrittenDifferently(piece('if (a > b) return 1', 'if (!(a > b)) return 1'))).toBe(false)
    expect(isWrittenDifferently(piece('  check(order)\n  return 1', '  // check(order)\n  return 1'))).toBe(false)
    expect(isWrittenDifferently(piece('// the limit of the bank', '// something else entirely'))).toBe(false)
    expect(isWrittenDifferently(piece('}', '  }'))).toBe(false)
  })

  test('where the indentation says what belongs together, a line in another block is another line; other quotes count where they say something else', () => {
    expect(isWrittenDifferently(piece('if a:\n    b()\nc()', 'if a:\n    b()\n    c()', 'pay/late.py'))).toBe(false)
    expect(isWrittenDifferently(piece('x = "a"', "x = 'a'", 'pay/late.py'))).toBe(true)
    // in a shell and in Go they do, and in YAML they can
    for (const path of ['pay/late.sh', 'pay/late.go', 'pay/late.yaml']) expect(isWrittenDifferently(piece('x = "a"', "x = 'a'", path))).toBe(false)
  })

  test('only what a push marked as changed, with lines in its place', () => {
    expect(isWrittenDifferently(piece(before, null, 'src/range.ts', 'gone'))).toBe(false)
    expect(isWrittenDifferently(piece(before, before, 'src/range.ts', 'checked'))).toBe(false)
  })
})
