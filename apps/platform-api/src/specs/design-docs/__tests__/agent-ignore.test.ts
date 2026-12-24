/** #1262: what a repository's `.nexgileignore` files hide from the agent, for what the platform reads from the host. */
import { describe, expect, test } from 'bun:test'
import { InMemoryGitHostClient } from '../../repo-sync/__tests__/memory-host.ts'
import type { ConnectedRepository } from '../../repo-sync/store.ts'
import { hiddenBy, hiddenFromAgent } from '../agent-ignore.ts'
import { TreeCache } from '../tree-cache.ts'

const repo = { id: 'r1', gitRepositoryId: 'g1', provider: 'github', owner: 'octo', name: 'shop', fullName: 'octo/shop', defaultBranch: 'main' } as ConnectedRepository
const ref = { orgId: 'o1', repositoryId: 'r1', owner: 'octo', name: 'shop' }

describe('what is hidden from the agent', () => {
  test('patterns of the root and of folders, each for what is under it; the deeper file wins', () => {
    const hides = hiddenBy([
      { path: 'db/.nexgileignore', text: '!schema.sql\n/dump.csv\n' },
      { path: '.nexgileignore', text: '# not for the agent\n*.sql\nsecret/\n' },
    ])
    expect(['a.sql', 'db/seed.sql', 'db/dump.csv', 'app/secret/key.txt', 'SECRET/key.txt'].map(hides)).toEqual([true, true, true, true, true])
    expect(['a.ts', 'db/schema.sql', 'app/dump.csv', 'app/secret.ts'].map(hides)).toEqual([false, false, false, false])
    expect(hiddenBy([])('a.sql')).toBe(false)
  })

  test('the files of the default branch decide, and are read once a commit', async () => {
    const host = new InMemoryGitHostClient('main', { '.nexgileignore': 'rates.ts\n', 'src/.nexgileignore': 'old/\n', 'src/rates.ts': '1', 'src/old/a.ts': '1', 'src/pay.ts': '1' })
    const env = { trees: new TreeCache() }
    const hides = await hiddenFromAgent(env, host, ref, repo)
    expect(['src/rates.ts', 'src/old/a.ts', 'src/pay.ts'].map(hides)).toEqual([true, true, false])
    expect(await hiddenFromAgent(env, host, ref, repo)).toBe(hides)
  })

  test('a host that does not answer is not taken for one that hides nothing', async () => {
    const host = Object.assign(new InMemoryGitHostClient('main', {}), { getBranchHead: () => Promise.reject(new Error('down')) })
    await expect(hiddenFromAgent({ trees: new TreeCache() }, host, ref, repo)).rejects.toThrow('down')
  })
})
