/** RPO-15 step 1: the last commit that two repositories have in common, and how far apart they are. */
import { describe, expect, test } from 'bun:test'
import type { GitHostClient, HistoryPage, RepoRef } from '../../repo-sync/git-host.ts'
import { commonHistory, type HistorySide } from '../history.ts'

interface Commit {
  sha: string
  at: number
}

const REF: RepoRef = { orgId: 'o', repositoryId: 'r', owner: 'acme', name: 'shop' }
const at = (n: number) => new Date(Date.UTC(2024, 0, 1) + n * 3_600_000)

/** A repository with these commits, the newest first; `calls` counts its pages. */
function side(commits: readonly Commit[], size = 100): HistorySide & { calls: number } {
  const out = {
    calls: 0,
    ref: REF,
    commit: commits[0]?.sha ?? 'none',
    host: {
      historyPage: async (_ref: RepoRef, _sha: string, cursor: string | null): Promise<HistoryPage> => {
        out.calls++
        const from = Number(cursor ?? 0)
        return { commits: commits.slice(from, from + size).map((c) => ({ sha: c.sha, at: at(c.at) })), next: from + size < commits.length ? String(from + size) : null }
      },
    } satisfies Pick<GitHostClient, 'historyPage'>,
  }
  return out
}

/** `count` commits, the newest at `newest`, one an hour. */
const run = (name: string, count: number, newest: number): Commit[] => Array.from({ length: count }, (_, i) => ({ sha: `${name}${newest - i}`, at: newest - i }))

describe('commonHistory', () => {
  test('a fork far behind its base says how far, and does not read either history to its end', async () => {
    const shared = run('s', 10_000, 0)
    const [base, fork] = [side([...run('b', 2_000, 3_000), ...shared]), side([...run('f', 3, 5), ...shared])]
    expect(await commonHistory(base, fork)).toEqual({ state: 'common', ancestor: 's0', ancestorAt: at(0), behind: 2_000, ahead: 3 })
    expect(base.calls + fork.calls).toBeLessThan(30)
  })

  test('two repositories at the same commit, and a base that has not moved', async () => {
    const shared = run('s', 250, 0)
    expect(await commonHistory(side(shared), side(shared))).toMatchObject({ ancestor: 's0', behind: 0, ahead: 0 })
    expect(await commonHistory(side(shared), side([...run('f', 7, 20), ...shared]))).toMatchObject({ ancestor: 's0', behind: 0, ahead: 7 })
  })

  test('what the fork merged of the base counts as its own: the common commit is the last one it took', async () => {
    const shared = run('s', 120, 0)
    const upstream = run('b', 6, 20)
    // the merge brought b15 to b18 to the fork
    const base = side([...upstream, ...shared])
    const fork = side([{ sha: 'merge', at: 30 }, ...upstream.slice(2), { sha: 'f16', at: 16 }, ...shared])
    expect(await commonHistory(base, fork)).toMatchObject({ ancestor: 'b18', behind: 2, ahead: 2 })
  })

  test('work on a branch that was merged after the common commit counts, though its commits are older', async () => {
    const shared = run('s', 5_000, 0)
    // two branches of the base that began long before the copy was made: 4 commits right below the common one, 3 two pages below
    const old = [...run('x', 4, -20), ...run('y', 3, -230)].map((c) => ({ ...c, sha: `branch-${c.sha}` }))
    const list = [...run('b', 12, 30), ...shared, ...old].sort((a, b) => b.at - a.at)
    const [base, fork] = [side(list), side([...run('f', 2, 10), ...shared])]
    expect(await commonHistory(base, fork)).toMatchObject({ state: 'common', ancestor: 's0', behind: 19, ahead: 2 })
    expect(base.calls + fork.calls).toBeLessThan(20)
    // the other way round they are the fork's own; and a limit that ends the reading keeps what was found
    expect(await commonHistory(side([...run('f', 2, 10), ...shared]), side(list))).toMatchObject({ behind: 2, ahead: 19 })
    expect(await commonHistory(side(list), side([...run('f', 2, 10), ...shared]), 200)).toMatchObject({ state: 'common', ancestor: 's0', behind: 16, ahead: 2 })
  })

  test('a copy without its history has nothing in common; one that is too long to read, or a host that does not tell, is unknown', async () => {
    expect(await commonHistory(side(run('b', 130, 200)), side(run('f', 2, 500)))).toEqual({ state: 'none', ancestor: null, ancestorAt: null, behind: null, ahead: null })
    expect((await commonHistory(side(run('b', 1_000, 0)), side(run('f', 1_000, 0)), 300)).state).toBe('unknown')
    expect((await commonHistory({ ...side(run('b', 5, 0)), host: {} }, side(run('f', 5, 0)))).state).toBe('unknown')
  })

  test('of a product with a long history, a copy without one is known after a few pages', async () => {
    const [base, copy] = [side(run('b', 27_000, 3_000)), side([{ sha: 'copy', at: 2_990 }])]
    expect((await commonHistory(base, copy)).state).toBe('none')
    expect(base.calls + copy.calls).toBeLessThan(7)
    // one page of commits with a wrong clock above what both have does not end it
    const shared = run('s', 80, 0)
    expect(await commonHistory(side([...run('w', 100, -90_000), ...shared]), side(shared))).toMatchObject({ state: 'common', ancestor: 's0', behind: 100, ahead: 0 })
  })

  test('clocks that were wrong do not hide the common commit', async () => {
    const shared = run('s', 300, 0)
    // a commit of the fork that says it is from years ago, right on top of the shared ones
    const fork = side([{ sha: 'f2', at: 40 }, { sha: 'f1', at: -50_000 }, ...shared])
    const base = side([...run('b', 150, 200), ...shared])
    expect(await commonHistory(base, fork)).toMatchObject({ ancestor: 's0', behind: 150, ahead: 2 })
  })
})
