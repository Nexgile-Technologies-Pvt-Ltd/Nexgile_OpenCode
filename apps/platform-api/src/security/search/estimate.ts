/**
 * What a search will cost, before it begins (SCN-2): from the sizes of the files at the Git host, without a workspace and without reading any of them. Once the
 * search runs, its first step counts what is really there, and the page shows that from then on.
 */
import type { CodeSearchKind, CodeSearchScope } from '@nexgile/platform-client'
import { CODE_SEARCH_LIMITS } from '@nexgile/platform-client'
import { isSearchedCode } from '@nexgile/shared/security-scan/survey'
import { ApiError } from '../../http/errors.ts'
import { connected, type Connected, openSource, type Source, SourceError, sourceErrorOf } from '../../wiki/source.ts'
import type { RepositoryRow } from '../../wiki/store.ts'
import type { SearchEnv } from './env.ts'
import { searchModel } from './model.ts'
import { costOfParts, guessedParts } from './plan.ts'
import { usualRatio } from './run.ts'
import { lastCompleted, type SearchRow } from './store.ts'

export interface Estimate {
  usd: number | null
  why: 'plain_server' | 'host_unavailable' | null
  scope: CodeSearchScope
  files: number
  parts: number
  suggestedLimitUsd: number
  model: string | null
  isPriceKnown: boolean
  /** The commit that the branch is at, and the last search that came to its end; null when nobody knows. */
  head: string | null
  base: Pick<SearchRow, 'commitSha' | 'branch'> | null
}

export interface Asked {
  repository: RepositoryRow
  search: CodeSearchKind
  scope: CodeSearchScope
  branch: string
}

/** For one file that changed, about one more that uses it is read. */
const WITH_USERS = 2
/** A limit with room for an estimate that was a third too low, in steps of half a dollar. */
export const limitFor = (usd: number): number => Math.min(CODE_SEARCH_LIMITS.maxUsd, Math.max(CODE_SEARCH_LIMITS.minUsd, Math.ceil(usd * 1.35 * 2) / 2))

/** The commit that a branch is at. Rejects with {@link SourceError}, `no_branch` for one that is not there. */
export async function headOfBranch({ host, ref }: Connected, branch: string): Promise<{ commitSha: string; treeSha: string }> {
  try {
    const head = await host.getBranchHead(ref, branch)
    if (head) return head
    await host.assertReadable?.(ref)
  } catch (err) {
    throw sourceErrorOf(err)
  }
  throw new SourceError('no_branch')
}

export async function estimateSearch(env: SearchEnv, orgId: string, asked: Asked): Promise<Estimate> {
  const { model, ratio, base } = await env.db.withOrg(
    orgId,
    async (tx) => ({
      model: await searchModel(tx),
      ratio: await usualRatio(tx, { repositoryId: asked.repository.id, search: asked.search }),
      base: asked.scope === 'changed' ? await lastCompleted(tx, asked.repository.id, asked.search, [asked.branch, asked.repository.defaultBranch ?? asked.branch]) : null,
    }),
    { name: 'code_search.estimate' },
  )
  const about = { scope: base ? ('changed' as const) : ('all' as const), model: model.name, isPriceKnown: model.isKnown, base }
  const unknown = (why: 'plain_server' | 'host_unavailable'): Estimate => ({ ...about, usd: null, why, files: 0, parts: 0, suggestedLimitUsd: CODE_SEARCH_LIMITS.usd, head: null })
  try {
    const at = connected(env.source, orgId, asked.repository)
    const head = await headOfBranch(at, asked.branch)
    const code = (source: Source) => [...source.files.values()].filter((file) => isSearchedCode(file.path, file.size ?? 0))
    let files = base?.commitSha === head.commitSha ? [] : code(await openSource(env.source, at, head))
    if (base?.commitSha && files.length > 0) {
      const old = await at.host.getCommit(at.ref, base.commitSha).catch((err: unknown) => {
        throw sourceErrorOf(err)
      })
      if (old) {
        const before = await openSource(env.source, at, old)
        files = files.filter((file) => before.files.get(file.path)?.sha !== file.sha)
      }
    }
    const parts = guessedParts(files.map((file) => ({ path: file.path, bytes: file.size ?? 0 })))
    const times = base ? WITH_USERS : 1
    const usd = costOfParts(model.price, parts) * ratio * times
    return { ...about, usd: Math.round(usd * 100) / 100, why: null, files: files.length, parts: parts.length * times, suggestedLimitUsd: limitFor(usd), head: head.commitSha }
  } catch (err) {
    if (!(err instanceof SourceError)) throw err
    if (err.problem === 'no_branch') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.branch', message: 'is not a branch of this repository' }] })
    return unknown(err.problem === 'plain_server' ? 'plain_server' : 'host_unavailable')
  }
}
