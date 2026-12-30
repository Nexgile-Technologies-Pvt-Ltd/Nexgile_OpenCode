/**
 * PAS-1: which merges the pull requests of a page of the host's list brought in. Pure.
 *
 * The commit of the merge says it for sure. A number alone does not: `(#12)` at the end of a commit's first line may be an issue,
 * or a pull request of the repository that this one was copied from. It counts where the host itself wrote the line, or where the
 * titles are the same.
 */
import type { HostMergedRequest } from '../repo-sync/git-host.ts'
import { cut, kept, oneLine } from './sources.ts'
import type { LooseSource, RawText } from './store.ts'

const HOSTS_LINE = /^(?:Merge pull request #\d+\b|Merged PR \d+: |Merged in \S+ \(pull request #\d+\)|Pull request #\d+: )/
const words = (s: string) => oneLine(s).toLowerCase().replace(/\s*\((?:pull request )?#\d+\)\s*$/, '')

export type RequestSource = Pick<LooseSource, 'id' | 'sha' | 'requestNumber' | 'raw' | 'name'>
export interface FoundRequest {
  id: string
  requestNumber: number
  name: string
  url: string | null
  raw: RawText
}

function isOf(source: RequestSource, request: HostMergedRequest): boolean {
  const message = source.raw!.message
  if (HOSTS_LINE.test(message) || /^See merge request /m.test(message)) return true
  const [mine, theirs] = [words(message.split('\n', 1)[0]!), words(request.title)]
  return theirs !== '' && (mine.startsWith(theirs.slice(0, 60)) || theirs.startsWith(mine.slice(0, 60)))
}

/** The merges among `sources` whose pull requests these are. */
export function requestsFound(sources: readonly RequestSource[], requests: readonly HostMergedRequest[]): FoundRequest[] {
  const out = new Map<string, FoundRequest>()
  const byNumber = Map.groupBy(sources.filter((s) => s.requestNumber !== null), (s) => s.requestNumber!)
  // Bitbucket names the first 12 characters of a commit
  const byCommit = new Map(sources.flatMap((s) => (s.sha === null ? [] : [[s.sha.slice(0, 12), s] as const])))
  for (const request of requests) {
    const byItsCommit = request.commit ? byCommit.get(request.commit.slice(0, 12).toLowerCase()) : undefined
    const sure = byItsCommit?.sha?.startsWith(request.commit!.toLowerCase()) ? byItsCommit : undefined
    const source = sure ?? byNumber.get(request.number)?.find((s) => isOf(s, request) && !out.has(s.id))
    if (!source?.raw) continue
    const text = (s: string, max: number) => cut(kept(cut(s, max), request.people), max)
    out.set(source.id, {
      id: source.id,
      requestNumber: request.number,
      name: request.name.slice(0, 260),
      url: request.url && request.url.length <= 8_000 && /^https?:\/\//.test(request.url) ? request.url : null,
      raw: { ...source.raw, request: { title: text(request.title, 400), body: text(request.body, 2_000) } },
    })
  }
  return [...out.values()]
}
