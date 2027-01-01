/** Pull requests as the routes give them (PRQ-4). */
import { PULL_REQUEST_LIMITS, type PullRequestAuthor, type PullRequestEntry, type PullRequestFile, type PullRequestLook, type PullRequestPageAnswer, type PullRequestSearchAnswer } from '@nexgile/platform-client'
import { parsePatch } from '../review/diff.ts'
import { isOneOf, type HostAccount } from './people.ts'
import type { Change, Known, Shown } from './read.ts'
import { kept, type EntryRow, type KeptFile, type LookRow, type RepositoryRow } from './store.ts'

const iso = (at: Date | null): string | null => at?.toISOString() ?? null
/** What a host writes as a time, when it is one. */
const time = (at: string | null): string | null => (at !== null && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null)
export const knownView = ({ at, problem }: Known): PullRequestPageAnswer['known'] => ({ at: at.toISOString(), problem })

/** For whom an agent opened it; where it did so in a person's name (PRQ-6), the Git host says who that is. */
const agentView = (agent: { forName: string | null; threadId: string | null }, { isProgram, name }: Pick<PullRequestAuthor, 'isProgram' | 'name'>) => ({ forName: agent.forName ?? (isProgram ? null : name), threadId: agent.threadId })

export const entryView = (row: EntryRow): PullRequestEntry => ({
  repository: { id: row.repositoryId, name: row.repositoryName, provider: row.provider }, number: row.number, title: row.title, url: row.url, state: row.state,
  author: { name: row.authorName, isProgram: row.byProgram, isMe: row.isMe, agent: row.isAgents ? agentView(row, { isProgram: row.byProgram, name: row.authorName }) : null },
  checks: row.checks, review: row.review, waitsForMe: row.waitsForMe, additions: row.additions, deletions: row.deletions, files: row.files, openedAt: iso(row.openedAt), changedAt: iso(row.changedAt),
})

const PROBLEMS_SHOWN = 20
export function lookView(row: LookRow, open: readonly string[] | null): PullRequestLook {
  const mine = open === null ? row.problems : row.problems.filter((p) => open.includes(p.id))
  return {
    isReading: row.isReading, repositories: row.repositories, read: row.read, at: iso(row.at), problemCount: mine.length,
    problems: mine.slice(0, PROBLEMS_SHOWN).map(({ id, name, provider, problem, at }) => ({ repository: { id, name, provider }, problem, at: iso(at) })),
  }
}

export function pageView(repository: RepositoryRow, { request, known }: Shown, who: { accounts: readonly HostAccount[]; agent: { threadId: string | null; userId: string | null; forName: string | null } | null }): Omit<PullRequestPageAnswer, 'may'> {
  const isMe = (person: Parameters<typeof isOneOf>[2]) => isOneOf(who.accounts, repository, person)
  const body = kept(request.body, PULL_REQUEST_LIMITS.bodyChars)
  const name = request.author && kept(request.author.name, 320)
  const author: PullRequestAuthor = { name, isProgram: request.isByProgram, isMe: isMe(request.author), agent: who.agent && agentView(who.agent, { isProgram: request.isByProgram, name }) }
  return {
    repository: { id: repository.id, name: repository.fullName, provider: repository.provider, url: repository.htmlUrl }, number: request.number, title: kept(request.title, 1_000), url: kept(request.url, 2_048), state: request.state, author,
    head: request.headSha, headRef: kept(request.headRef, 1_000), baseRef: kept(request.baseRef, 1_000), body, isBodyCut: body.length < request.body.length,
    checks: request.checks.slice(0, 500).map(({ name, state, url }) => ({ name: kept(name, 1_000), state, url: url && url.length <= 2_048 ? url : null })), checksAre: request.summary.checks, review: request.summary.review,
    reviewers: request.reviewers.slice(0, 500).map((r) => ({ name: kept(r.name, 320), state: r.state, isTeam: r.isTeam, isMe: !r.isTeam && isMe(r) })),
    approvalsMissing: request.approvalsMissing, waitsForMe: request.reviewers.some((r) => r.state === 'asked' && !r.isTeam && isMe(r)) && (request.state === 'open' || request.state === 'draft'),
    additions: request.additions, deletions: request.deletions, files: request.files, commits: request.commits,
    openedAt: time(request.openedAt), changedAt: time(request.changedAt), mergedAt: time(request.mergedAt), known: knownView(known),
  }
}

/** Unread again when the change is another one than the person read. */
export const fileView = (file: KeptFile, read: ReadonlyMap<string, string>): PullRequestFile => ({
  path: file.path, previousPath: file.previousPath, status: file.status, additions: file.additions, deletions: file.deletions, without: file.without, quiet: file.quiet, isMoved: file.isMoved, isPicture: file.isPicture, digest: file.digest,
  isRead: read.get(file.path) === file.digest,
})

const AROUND = 100
/** The part of a line around what was found. */
function around(text: string, at: number, length: number): string {
  if (text.length <= 300) return text
  const from = Math.max(0, at - AROUND)
  return `${from > 0 ? '…' : ''}${kept(text.slice(from), 290 - (from > 0 ? 1 : 0))}${from + 290 < text.length && at + length < from + 290 ? '…' : ''}`.toWellFormed()
}

/** Where the words stand in the names of the files and in the lines that the difference shows. */
export function searchIn(files: readonly Change[], words: string): Pick<PullRequestSearchAnswer, 'hits' | 'isMore'> {
  const wanted = words.toLowerCase()
  const hits: PullRequestSearchAnswer['hits'] = []
  for (const [file, f] of files.entries()) {
    if (f.path.toLowerCase().includes(wanted)) hits.push({ file, side: f.status === 'removed' ? 'old' : 'new', line: null, text: kept(f.path, 300) })
    // most files do not have it: nothing is taken apart for them
    if (f.patch?.toLowerCase().includes(wanted)) {
      for (const { lines } of parsePatch(f.patch)) {
        for (const l of lines) {
          const at = l.text.toLowerCase().indexOf(wanted)
          if (at >= 0) hits.push({ file, side: l.sign === '-' ? 'old' : 'new', line: l.newLine ?? l.oldLine, text: around(l.text, at, wanted.length) })
          if (hits.length > PULL_REQUEST_LIMITS.searchHits) return { hits: hits.slice(0, PULL_REQUEST_LIMITS.searchHits), isMore: true }
        }
      }
    }
  }
  return { hits: hits.slice(0, PULL_REQUEST_LIMITS.searchHits), isMore: hits.length > PULL_REQUEST_LIMITS.searchHits }
}
