/** Which repository platform-api means by its id, and how one that is opened on demand is opened for its file (WIS-1). */
import { afterAll, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODE_PACKS_SESSION, startRunnerCodePacks } from '../code-packs.ts'

const dir = mkdtempSync(join(tmpdir(), 'runner-packs-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const COMMIT = 'c'.repeat(40)

it('takes a repository that is checked out as it is, opens one on demand, and reads the list again for one it does not know', async () => {
  const [main, demand, late, nobody] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const opened: string[] = []
  const list = new Map<string, string>([[demand, 'acme/on-demand']])
  let refreshed = 0
  const packs = startRunnerCodePacks({
    connected: () => [{ id: main, nameWithOwner: 'acme/main' }, { id: demand, nameWithOwner: 'acme/on-demand', reading: true }],
    reading: {
      repositoryOf: id => (list.has(id) ? { fullName: list.get(id)! } as never : undefined),
      notFetched: () => null,
      openAndWait: async (id, session, how) => {
        opened.push(`${session} ${list.get(id)}${how?.newest ? ' newest' : ''}`)
        return (id === late ? { state: 'failed', error: { code: 'auth_failed', message: '' } } : { state: 'open' }) as never
      },
    },
    refresh: async () => { refreshed++; list.set(late, 'acme/late') },
    indexes: {
      commitOf: () => COMMIT,
      hasNoCommit: async () => false,
      open: async () => { throw new Error('it is there already') },
      refresh: async () => { throw new Error('it is there already') },
      still: async (repository, work) => work({ copy: repository, root: dir, commit: COMMIT, total: 1 }),
    },
    graph: null,
    folder: join(dir, 'packs'),
    overrides: { writeIndex: async (at, out) => { writeFileSync(out, at.copy); return { files: 1, total: 1, version: 1 } } },
  })
  const made = async (repositoryId: string, kind: 'index' | 'graph' = 'index') => {
    const ask = randomUUID()
    await packs.ask({ repositoryId, kind, ask }, dir)
    expect(packs.busy()).toBe(true)
    await packs.settled()
    return packs.ask({ repositoryId, kind, ask }, dir)
  }
  expect(await made(main)).toMatchObject({ state: 'ready', commit: COMMIT, bytes: 'acme/main'.length })
  expect(opened).toEqual([])
  expect(await made(demand)).toMatchObject({ state: 'ready', bytes: 'acme/on-demand'.length })
  expect(refreshed).toBe(0)
  expect(await made(late)).toEqual({ state: 'failed', code: 'auth_failed' })
  expect(refreshed).toBe(1)
  expect(await made(nobody)).toEqual({ state: 'failed', code: 'unknown_repository' })
  expect(await made(main, 'graph')).toEqual({ state: 'failed', code: 'not_available' })
  expect(opened).toEqual([`${CODE_PACKS_SESSION} acme/on-demand newest`, `${CODE_PACKS_SESSION} acme/late newest`])
  packs.dispose()
})
