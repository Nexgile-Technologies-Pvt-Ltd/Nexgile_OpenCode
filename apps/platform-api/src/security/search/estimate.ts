/**
 * What a search will cost, before it begins (SCN-2): from the names and sizes of the files at the Git host and a sample of them that is read there, without a
 * workspace. Of a small repository that is all of it. Once the search runs, its first step counts what is really there, and the page shows that from then on.
 */
import type { CodeSearchKind, CodeSearchScope } from '@nexgile/platform-client'
import { CODE_SEARCH_LIMITS } from '@nexgile/platform-client'
import { isCoverageFile } from '@nexgile/shared/security-scan/coverage'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { isSearchedCode, surveyRepository } from '@nexgile/shared/security-scan/survey'
import { ApiError } from '../../http/errors.ts'
import { connected, type Connected, openSource, type Source, SourceError, sourceErrorOf } from '../../wiki/source.ts'
import type { RepositoryRow } from '../../wiki/store.ts'
import type { SearchEnv } from './env.ts'
import { searchModel } from './model.ts'
import { bytesOf, costOf, costOfParts, guessedParts, type PlannedPart, sampleOf } from './plan.ts'
import { profileOf, readsParts, type SearchProfile } from './profiles.ts'
import { usualRatio } from './run.ts'
import { lastCompleted, type SearchRow } from './store.ts'
import { UNUSED_MAX } from './unused.ts'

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

/** A larger test is not read for a guess. */
const TEST_BYTES = 200_000
/** Pieces of code that nobody uses, in a hundred files: what the code graph lists is known only when it was asked. */
const UNUSED_IN_100 = 4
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

/** What was read of a commit, for as long as somebody chooses a limit: the same question comes again with each choice, and when the search begins. */
const KEPT = { ms: 15 * 60_000, entries: 100 } as const
type ProbablePart = Pick<PlannedPart, 'bytes' | 'places'>
const kept = new Map<string, { until: number; parts: Promise<ProbablePart[]> }>()

function keptParts(env: SearchEnv, key: string, make: () => Promise<ProbablePart[]>): Promise<ProbablePart[]> {
  const now = env.now()
  for (const [old, { until }] of kept) if (until <= now || kept.size >= KEPT.entries) kept.delete(old)
  const known = kept.get(key)
  if (known) return known.parts
  const parts = make()
  kept.set(key, { until: now + KEPT.ms, parts })
  parts.catch(() => kept.delete(key))
  return parts
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).split('.')[0]!.toLowerCase()
/** For the search for missing tests: tests that are called like a file of the sample, and what the repository's own coverage file says. Without them everything looks untested. */
function testsBeside(sample: ReadonlyArray<{ path: string }>, all: Source['files']): Array<{ path: string; bytes: number }> {
  const names = new Set(sample.map(({ path }) => nameOf(path)).filter((name) => name.length > 2))
  const files = [...all.values()].map(({ path, size }) => ({ path, bytes: size ?? 0 })).filter(({ bytes }) => bytes <= TEST_BYTES)
  const isOf = (path: string): boolean => isTestPath(path) && names.has(nameOf(path).replace(/^(?:test|tests)[-_]?|[-_]?(?:tests?|specs?)$/g, ''))
  return [...files.filter(({ path }) => isOf(path)).slice(0, 60), ...files.filter(({ path }) => isCoverageFile(path)).slice(0, 2)]
}

/** The parts that a search of these files will probably have. */
async function probableParts(source: Source, files: ReadonlyArray<{ path: string; bytes: number }>, { search, harm }: SearchProfile): Promise<ProbablePart[]> {
  const sample = sampleOf(files)
  const read = search === 'missing_tests' ? [...sample, ...testsBeside(sample, source.files)] : sample
  const texts = new Map<string, string>()
  // a Git host that shows the names but not the files, or not as many of them at the moment: what is usual counts then
  await source.readAll(read.map((file) => file.path)).then(
    (all) => all.forEach((file) => file && texts.set(file.path, file.lines.join('\n'))),
    (err: unknown) => {
      if (!(err instanceof SourceError)) throw err
    },
  )
  const survey = await surveyRepository({ ...(search === 'weaknesses' ? {} : { search }), commit: source.commit, files: read.filter((f) => texts.has(f.path)).map(({ path, bytes: size }) => ({ path, size })), ruleFiles: [], since: null, read: async (path) => texts.get(path) ?? null })
  return guessedParts(files, new Set(texts.keys()), new Map(survey.files.map((file) => [file.path, file])), harm).map(({ bytes, places }) => ({ bytes, places }))
}

export async function estimateSearch(env: SearchEnv, orgId: string, asked: Asked): Promise<Estimate> {
  const profile = profileOf(asked.search)
  const isRead = readsParts(profile)
  const { model, ratio, base } = await env.db.withOrg(
    orgId,
    async (tx) => ({
      model: await searchModel(tx),
      ratio: await usualRatio(tx, { repositoryId: asked.repository.id, search: asked.search }),
      base: asked.scope === 'changed' && isRead ? await lastCompleted(tx, asked.repository.id, asked.search, [asked.branch, asked.repository.defaultBranch ?? asked.branch]) : null,
    }),
    { name: 'code_search.estimate' },
  )
  const about = { scope: base ? ('changed' as const) : ('all' as const), model: model.name, isPriceKnown: model.isKnown, base }
  const unknown = (why: 'plain_server' | 'host_unavailable'): Estimate => ({ ...about, usd: null, why, files: 0, parts: 0, suggestedLimitUsd: CODE_SEARCH_LIMITS.usd, head: null })
  try {
    const at = connected(env.source, orgId, asked.repository)
    const head = await headOfBranch(at, asked.branch)
    const source = base?.commitSha === head.commitSha ? null : await openSource(env.source, at, head)
    let files = [...(source?.files.values() ?? [])].filter((file) => isSearchedCode(file.path, file.size ?? 0, asked.search))
    const inAll = bytesOf(files.map((file) => ({ bytes: file.size ?? 0 })))
    if (base?.commitSha && files.length > 0) {
      const old = await at.host.getCommit(at.ref, base.commitSha).catch((err: unknown) => {
        throw sourceErrorOf(err)
      })
      if (old) {
        const before = await openSource(env.source, at, old)
        files = files.filter((file) => before.files.get(file.path)?.sha !== file.sha)
      }
    }
    if (!isRead) {
      const questions = Math.ceil(Math.min(UNUSED_MAX, 1 + (files.length * UNUSED_IN_100) / 100) / profile.claims)
      const usd = questions * costOf.disprove(model.price, inAll) * profile.disproveTimes * ratio
      return { ...about, usd: Math.round(usd * 100) / 100, why: null, files: files.length, parts: questions, suggestedLimitUsd: limitFor(usd), head: head.commitSha }
    }
    const parts = source ? await keptParts(env, [orgId, asked.repository.id, asked.search, head.commitSha, base?.commitSha ?? ''].join(), () => probableParts(source, files.map((file) => ({ path: file.path, bytes: file.size ?? 0 })), profile)) : []
    const times = base ? WITH_USERS : 1
    const usd = costOfParts(model.price, parts, base ? inAll : undefined, profile.claimsEach) * ratio * times
    return { ...about, usd: Math.round(usd * 100) / 100, why: null, files: files.length, parts: parts.length * times, suggestedLimitUsd: limitFor(usd), head: head.commitSha }
  } catch (err) {
    if (!(err instanceof SourceError)) throw err
    if (err.problem === 'no_branch') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.branch', message: 'is not a branch of this repository' }] })
    return unknown(err.problem === 'plain_server' ? 'plain_server' : 'host_unavailable')
  }
}
