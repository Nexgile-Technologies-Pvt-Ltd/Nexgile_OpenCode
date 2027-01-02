/**
 * What was merged into a default branch (PAS-1), in repositories that Git itself made: with merges, squashed, commits
 * right on the branch, and branches of branches.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { MergedWork, MergedWorkAnswer, MergedWorkRequest } from '@nexgile/shared/protocol'
import { removeFolderNow } from '@nexgile/shared/utils/remove-folder'
import { answerMergedWorkRequest } from '../merged.ts'
import { AUTHOR, BuiltRepository, git } from './repository.ts'

// Each of these starts dozens of programs, and Windows needs long to start one
setDefaultTimeout(30_000)

const asked = (over: Partial<MergedWorkRequest> = {}): MergedWorkRequest => ({
  repository: 'acme/shop', repositoryId: 'r1', session: 'job:0b8f2f39-5f57-4a65-9a3c-3e2ac4b6c7d1', cursor: null, until: null, since: null, most: 300, ...over,
})
const ask = (root: string, over: Partial<MergedWorkRequest> = {}, defaultBranch = 'main') =>
  answerMergedWorkRequest({ root, workspaceRootPath: root, defaultBranch, fetchSettings: ['-c', 'protocol.file.allow=always'] }, asked(over))
const answered = (answer: MergedWorkAnswer) => {
  if (answer.state !== 'answered') throw new Error(`none: ${answer.code}`)
  return answer
}
const first = (work: MergedWork) => work.message.split('\n')[0]!
const titles = async (...args: Parameters<typeof ask>) => answered(await ask(...args)).works.map(first)

const made: BuiltRepository[] = []
const clones: string[] = []
const built = () => {
  const one = new BuiltRepository()
  made.push(one)
  return one
}
const cloned = (repo: BuiltRepository, ...options: string[]) => {
  const path = repo.clone(...options)
  clones.push(path)
  return path
}
/** A branch with commits, merged the way a host's page does it. */
function merge(repo: BuiltRepository, branch: string, message: string, commits: Array<[string, Record<string, string | null>]>, into = 'main'): void {
  repo.git('checkout', '-q', '-b', branch)
  for (const [text, files] of commits) repo.commit(text, files)
  repo.git('checkout', '-q', into)
  repo.git('merge', '-q', '--no-ff', '-m', message, branch)
}

afterAll(() => {
  for (const repo of made) repo.remove()
  for (const path of clones) removeFolderNow(dirname(path))
})

describe('the three kinds of history', () => {
  test('merges are told with the commits that they brought', async () => {
    const repo = built()
    repo.commit('First version', { 'a.ts': '1' })
    merge(repo, 'basket', 'Merge pull request #12 from acme/basket\n\nBasket with a sum', [['wip', { 'web/basket.ts': '1' }], ['Sum in the basket', { 'web/sum.ts': '1' }]])
    merge(repo, 'mail', "Merge branch 'mail' into 'main'\n\nSend a mail\n\nSee merge request acme/shop!31", [['Mail after an order', { 'api/mail.ts': '1' }]])
    const { works, next, people, head } = answered(await ask(cloned(repo, '--filter=blob:none')))
    expect(works.map(first)).toEqual(["Merge branch 'mail' into 'main'", 'Merge pull request #12 from acme/basket', 'First version'])
    expect(works.map(work => work.request)).toEqual([31, 12, null])
    expect(works[1]).toMatchObject({ isMerge: true, joins: 0, commits: 2, subjects: ['wip', 'Sum in the basket'], files: ['web/basket.ts', 'web/sum.ts'], fileCount: 2, isHidden: false })
    expect(works[2]).toMatchObject({ isMerge: false, commits: 1, subjects: [], files: ['a.ts'] })
    expect(next).toBeNull()
    expect(head).toBe(repo.git('rev-parse', 'HEAD'))
    expect(people.sort()).toEqual([AUTHOR, 'paula@acme.test'])
  })

  test('squashed pull requests and commits right on the branch are one each', async () => {
    const repo = built()
    repo.commit('Prices with tax (#7)\n\n* wip\n* tests\n\nCo-authored-by: Bo Berg <bo@acme.test>', { 'price.ts': '1' })
    repo.commit('Merged PR 41: Search by colour', { 'search.ts': '1' })
    repo.commit('Merged in feature/ship (pull request #5)\n\nShip abroad', { 'ship.ts': '1' })
    repo.commit('fixed the typo', { 'ship.ts': '2' })
    const { works, people } = answered(await ask(cloned(repo)))
    expect(works.map(work => work.request)).toEqual([null, 5, 41, 7])
    expect(works[3]!.message).toBe('Prices with tax (#7)\n\n* wip\n* tests')
    expect(people).toContain('Bo Berg')
    expect(people).toContain('bo@acme.test')
  })

  test('a customer whose address stands beside the name is one of the people to leave out', async () => {
    const repo = built()
    repo.commit('Fix the bill of Rosalind Quist, rosalind.quist@guest-mail.test (#16)', { 'bill.ts': '1' })
    const { works, people } = answered(await ask(cloned(repo)))
    expect(works[0]!.message).toBe('Fix the bill of Rosalind Quist, <email> (#16)')
    expect(people).toContain('Rosalind Quist')
  })

  test('works that a release or a shared branch joined are told one by one, each commit once', async () => {
    const repo = built()
    repo.commit('Start', { 'a.ts': '1' })
    repo.git('checkout', '-q', '-b', 'develop')
    merge(repo, 'a', "Merge branch 'a' into develop", [['A one', { 'a1.ts': '1' }], ['A two', { 'a2.ts': '1' }]], 'develop')
    // made from the branch of A, not from develop
    repo.git('checkout', '-q', 'a')
    merge(repo, 'b', "Merge branch 'b' into develop", [['B one', { 'b1.ts': '1' }]], 'develop')
    repo.commit('Straight on develop', { 'c.ts': '1' })
    repo.git('checkout', '-q', 'main')
    repo.git('merge', '-q', '--no-ff', '-m', "Merge branch 'develop'", 'develop')
    const { works } = answered(await ask(cloned(repo)))
    expect(works.map(work => [first(work), work.joins, work.subjects])).toEqual([
      ["Merge branch 'develop'", 3, []],
      ['Straight on develop', 0, []],
      ["Merge branch 'b' into develop", 0, ['B one']],
      ["Merge branch 'a' into develop", 0, ['A one', 'A two']],
      ['Start', 0, []],
    ])
  })

  test('a pull request that was brought up to date on its way stays one piece of work', async () => {
    const repo = built()
    repo.commit('Start', { 'a.ts': '1' })
    repo.git('checkout', '-q', '-b', 'long')
    for (const n of [1, 2, 3]) {
      repo.commit(`Part ${n}`, { [`p${n}.ts`]: '1' })
      repo.git('checkout', '-q', 'main')
      repo.commit(`On main ${n}`, { [`m${n}.ts`]: '1' })
      repo.git('checkout', '-q', 'long')
      repo.git('merge', '-q', '--no-ff', '-m', "Merge branch 'main' into long", 'main')
    }
    repo.git('checkout', '-q', 'main')
    repo.git('merge', '-q', '--no-ff', '-m', 'Merge pull request #3 from acme/long', 'long')
    const { works } = answered(await ask(cloned(repo)))
    expect(works.map(first)).toEqual(['Merge pull request #3 from acme/long', 'On main 3', 'On main 2', 'On main 1', 'Start'])
    expect(works[0]).toMatchObject({ joins: 0, commits: 3, subjects: ['Part 1', 'Part 2', 'Part 3'], files: ['p1.ts', 'p2.ts', 'p3.ts'] })
  })
})

describe('some at a time', () => {
  let repo: BuiltRepository
  let root: string
  beforeAll(() => {
    repo = built()
    for (let i = 1; i <= 25; i++) repo.commit(`Work ${i}`, { [`f${i}.ts`]: '1' })
    repo.git('tag', 'v1.0')
    repo.git('checkout', '-q', '-b', 'develop')
    for (let i = 1; i <= 6; i++) merge(repo, `x${i}`, `Merge pull request #${i} from acme/x${i}`, [[`X ${i}`, { [`x${i}.ts`]: '1' }]], 'develop')
    repo.git('checkout', '-q', 'main')
    repo.git('merge', '-q', '--no-ff', '-m', "Merge branch 'develop'", 'develop')
    repo.git('tag', '-a', 'v2.0', '-m', 'second')
    root = cloned(repo, '--no-tags')
  })
  const read = async (over: Partial<MergedWorkRequest>) => {
    const all: MergedWork[] = []
    let cursor: MergedWorkRequest['cursor'] = null
    let answers = 0
    do {
      const answer = answered(await ask(root, { ...over, cursor }))
      expect(answer.works.length).toBeLessThanOrEqual(over.most ?? 300)
      all.push(...answer.works)
      cursor = answer.next
      answers++
    } while (cursor)
    return { all, answers }
  }

  test('small answers give the same as a large one, without a gap and without one twice', async () => {
    const { all } = await read({})
    expect(all).toHaveLength(32)
    for (const most of [3, 7, 31]) expect((await read({ most })).all.map(work => work.commit)).toEqual(all.map(work => work.commit))
  }, 30_000)

  test('a second reading tells only what is new', async () => {
    const before = answered(await ask(root)).head!
    expect(await titles(root, { until: before })).toEqual([])
    repo.commit('Work 26', { 'f26.ts': '1' })
    expect(await titles(root, { until: before })).toEqual(['Work 26'])
    // a commit that the repository no longer has
    expect((await titles(root, { until: 'a'.repeat(40) })).length).toBe(33)
  })

  test('nothing from before the day that somebody named, also over several answers', async () => {
    // "Work 20" is of 21 January 2020
    const { all } = await read({ since: '2020-01-21', most: 4 })
    expect(all.map(first).slice(-2)).toEqual(['Work 21', 'Work 20'])
    expect(await titles(root, { since: '2031-01-01' })).toEqual([])
    expect((await read({ since: '1999-01-01', most: 9 })).all).toHaveLength((await read({})).all.length)
  })

  test('releases come with the first answer, with the tags that the clone does not have', async () => {
    const answer = answered(await ask(root, { most: 5 }))
    expect(answer.releases.map(release => release.name).sort()).toEqual(['v1.0', 'v2.0'])
    expect(answer.releases.find(release => release.name === 'v1.0')!.at).toStartWith('2020-01-26')
    expect(git(root, ['tag', '--list'])).toBe('')
    expect(answered(await ask(root, { most: 5, cursor: answer.next })).releases).toEqual([])
  })
})

describe('what an answer never has', () => {
  test('secrets, and what agents may not read', async () => {
    const repo = built()
    const key = ['AKIA', 'IOSFODNN7', 'EXAMPLQ'].join('')
    repo.commit('Hidden paths', { '.nexgileignore': 'secret/\n' })
    repo.commit('The plan of the merger', { 'secret/plan.md': 'x' })
    repo.commit(`Upload with ${key}`, { 'up.ts': '1', 'secret/other.md': 'x' })
    const root = cloned(repo)
    writeFileSync(join(root, '.nexgileignore'), 'secret/\n')
    const { works } = answered(await ask(root))
    expect(JSON.stringify(works)).not.toContain(key)
    expect(works[0]).toMatchObject({ files: ['up.ts'], fileCount: 1, isHidden: false })
    expect(works[1]).toMatchObject({ message: '', files: [], fileCount: 0, isHidden: true })
    expect(JSON.stringify(works)).not.toContain('merger')
  })

  test('more files than fit: some from all over, and how many there were', async () => {
    const repo = built()
    repo.commit('Everything', Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`d${String(i).padStart(3, '0')}/f.ts`, '1'])))
    const [work] = answered(await ask(cloned(repo))).works
    expect(work!.fileCount).toBe(120)
    expect(work!.files).toHaveLength(40)
    expect(work!.files.at(-1)).toBe('d117/f.ts')
  })
})

describe('when it cannot be read', () => {
  test('a branch without a commit, a host that does not answer, a cursor that is gone', async () => {
    const empty = built()
    expect(await ask(cloned(empty))).toEqual({ state: 'none', code: 'empty' })
    const repo = built()
    repo.commit('One', { 'a.ts': '1' })
    const root = cloned(repo)
    expect(await ask(root, { cursor: { commit: 'b'.repeat(40), skip: 0 } })).toEqual({ state: 'none', code: 'commit_not_found' })
    git(root, ['config', 'remote.origin.url', 'file:///nowhere/at/all'])
    expect(await ask(root)).toEqual({ state: 'none', code: 'unreachable' })
    // without a remote the branch as it is here
    git(root, ['remote', 'remove', 'origin'])
    expect(await titles(root)).toEqual(['One'])
  })
})
