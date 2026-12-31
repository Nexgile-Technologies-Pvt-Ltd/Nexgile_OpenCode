/**
 * The runner's part of the code index on the platform (WIS-1, `@nexgile/server-core/services/code-index`'s code-packs.ts): a repository's index and
 * code graph as files that platform-api takes. Which repository it is comes as platform-api's id: one that the workspace checks out, or one that it
 * opens on demand (RPO-5.1). Those are opened for a session of their own, so that the last five stay open: the next push needs no clone.
 */
import { CodePacks, type CodePacksOptions, type GraphPacker, type RepoCodeIndexes } from '@nexgile/server-core/services/code-index'
import type { ReadingRepositories } from './github/reading.ts'
import { logEvent } from './log.ts'

/** Who holds the repositories that are opened for this. */
export const CODE_PACKS_SESSION = 'code-packs'

export interface RunnerCodePacksOptions {
  /** The repositories that are checked out now, those that are open on demand among them. */
  connected: () => ReadonlyArray<{ id: string; nameWithOwner: string; reading?: boolean }>
  reading: Pick<ReadingRepositories, 'repositoryOf' | 'openAndWait' | 'notFetched'>
  /** Reads the connected list again: a repository connected since the last heartbeat. */
  refresh: () => Promise<void>
  indexes: Pick<RepoCodeIndexes, 'commitOf' | 'hasNoCommit' | 'open' | 'refresh' | 'still'>
  graph: GraphPacker | null
  folder: string
  overrides?: Partial<CodePacksOptions>
}

export function startRunnerCodePacks(opts: RunnerCodePacksOptions): CodePacks {
  const known = (id: string) => {
    const found = opts.connected().find(c => c.id === id)
    if (found && !found.reading) return { name: found.nameWithOwner, onDemand: false }
    const name = opts.reading.repositoryOf(id)?.fullName ?? found?.nameWithOwner
    return name === undefined ? null : { name, onDemand: true }
  }
  return new CodePacks({
    repositoryOf: async id => {
      if (!known(id)) await opts.refresh()
      return known(id)
    },
    open: async (id, newest) => {
      const { state, error } = await opts.reading.openAndWait(id, CODE_PACKS_SESSION, { newest })
      return state === 'open' ? { failed: null, old: opts.reading.notFetched(id) } : { failed: error?.code ?? 'git_error', old: null }
    },
    indexes: opts.indexes,
    graph: opts.graph,
    folder: opts.folder,
    log: (event, fields, level) => logEvent(event, fields, level ?? 'info'),
    ...opts.overrides,
  })
}
