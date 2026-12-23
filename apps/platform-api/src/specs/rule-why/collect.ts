/**
 * What was written about the lines of code a rule rests on (DBR-3.2): the commits that changed them, from the runner; the
 * pull request of each commit, from the repository's host; and the tickets that these texts name, from the project's
 * connected Jira or the host's issues.
 *
 * Nothing here is kept or logged but counts. What one source does not answer leaves the others to speak: `notRead` says
 * what may be missing. The calls of a host are bounded, and one that failed is not asked again.
 */
import type { CodeHistoryAnswer, CodeHistoryNone } from '@nexgile/shared/protocol'
import type { RuleWhyAnswer } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { CHANGE_REASON_LIMITS, commentsInDifference, ticketRefs, withoutNames, type ChangeText, type ChangeTextKind, type ReasonChange, type TicketRef } from '@nexgile/spec-model/change-reason'
import type { Logger } from '../../observability/logger.ts'
import { commitPage } from '../repo-sync/host-pages.ts'
import { codeLinesUrl, type CodeRepositoryAddress } from '../rule-evidence/rows.ts'
import type { GitHostClient, HostChangeText, RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'

export const RULE_WHY_LIMITS = {
  /** Places of code of one rule that are looked up. */
  pieces: 3,
  /** Of the commits that changed them: the newest ones, and the oldest. */
  newest: 6,
  oldest: 2,
  pullRequestsPerCommit: 2,
  /** How long the hosts are asked, in all. */
  hostMs: 45_000,
  callsAtOnce: 4,
} as const

/** Lines of code that a rule rests on, with the repository they are in. */
export interface RuleCode extends CodeRepositoryAddress {
  repository: ConnectedRepository
  path: string
  lineFrom: number
  lineTo: number
  commit: string
}

/** A ticket of the project's connected ticket system. */
export interface FoundTicket {
  title: string
  body: string
  url: string | null
}

export interface CollectDeps {
  /** The history of the lines, or null when the runner could not say. */
  history(code: RuleCode): Promise<CodeHistoryAnswer | null>
  /** The host of a repository, with its pull requests and issues read; null for one without. */
  host(repository: ConnectedRepository): Pick<GitHostClient, 'pullRequestsOf' | 'readIssue'> | null
  /** The tickets with these keys that the project has here. */
  tickets(keys: readonly string[]): Promise<Map<string, FoundTicket>>
  orgId: string
  logger: Logger
  now(): number
}

export interface CollectedChange extends ReasonChange {
  code: RuleCode
  /** The whole commit id, and when it was written (ISO 8601). */
  sha: string
  at: string
  from: number
  to: number
  pullRequest: { name: string; title: string; url: string | null } | null
}

export interface CollectedText extends ChangeText {
  url: string | null
  /** The repository it is from, or whose code names it. */
  code: RuleCode
}

export interface Collected {
  changes: CollectedChange[]
  texts: CollectedText[]
  /** The tickets each change names, by its place. */
  tickets: RuleWhyAnswer['tickets'][]
  /** How many commits changed the lines, listed or not. */
  total: number
  /** Who wrote these texts: only to take their names out of the answer. */
  people: string[]
  notRead: RuleWhyAnswer['notRead']
  /** Why no change was found; null when one was. */
  none: CodeHistoryNone | null
}

/** The texts that say most come first: a prompt has room for so many. */
const ORDER: Record<ChangeTextKind, number> = { commit: 0, pull_request: 1, ticket: 2, code_comment: 3, pull_request_comment: 4 }

const refName = (ref: TicketRef) => (ref.kind === 'key' ? ref.key : `${ref.kind === 'issue' ? '#' : '!'}${ref.number}`)

/** Runs `fn` for each at most `size` at a time, in order of the answers. */
async function each<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const at = next++
      out[at] = await fn(items[at]!)
    }
  }))
  return out
}

export async function collectChanges(deps: CollectDeps, pieces: readonly RuleCode[]): Promise<Collected> {
  const L = RULE_WHY_LIMITS
  const notRead = new Set<RuleWhyAnswer['notRead'][number]>()
  const people = new Set<string>()
  const found = new Map<string, CollectedChange>()
  const messages = new Map<CollectedChange, string>()
  const notes: Array<{ code: RuleCode; commit: string | null; line: number; text: string }> = []
  let none: CodeHistoryNone | null = null
  let total = 0
  // one after the other: the runner reads one history at a time
  for (const code of pieces.slice(0, L.pieces)) {
    const answer = await deps.history(code)
    if (!answer) {
      notRead.add('history')
      continue
    }
    if (answer.state === 'none') {
      none ??= answer.code
      if (answer.code === 'time' || answer.code === 'unreachable' || answer.code === 'not_opened') notRead.add('history')
      continue
    }
    if (answer.end !== 'first') notRead.add('history')
    for (const person of answer.people) people.add(person)
    for (const comment of answer.comments) notes.push({ code, commit: answer.commentsCommit, line: comment.line, text: comment.text })
    total += answer.total
    for (const c of answer.changes) {
      // two places of a rule are often changed by one commit
      const key = `${code.repository.id} ${c.commit}`
      const known = found.get(key)
      if (known) {
        total--
        if (known.file !== c.file || known.from !== c.from) known.difference += `\n${c.file}:\n${c.difference}`
        continue
      }
      const change: CollectedChange = { code, sha: c.commit, commit: c.commit.slice(0, 12), at: c.date, date: c.date.slice(0, 10), how: c.how, file: c.file, from: c.from, to: c.to, difference: c.difference, pullRequest: null }
      found.set(key, change)
      messages.set(change, c.message)
    }
  }
  const all = [...found.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const changes = all.length > L.newest + L.oldest ? [...all.slice(0, L.newest), ...all.slice(-L.oldest)] : all

  const until = deps.now() + L.hostMs
  const failed = new Set<string>()
  /** One question to a repository's host; null when it does not answer, or did not before. */
  const ask = async <T>(repository: ConnectedRepository, what: 'pull_requests' | 'tickets', question: (host: NonNullable<ReturnType<CollectDeps['host']>>, ref: RepoRef) => Promise<T> | undefined): Promise<T | null> => {
    if (failed.has(repository.id) || deps.now() > until) {
      notRead.add(what)
      return null
    }
    try {
      const host = deps.host(repository)
      return host ? ((await question(host, { orgId: deps.orgId, repositoryId: repository.id, owner: repository.owner, name: repository.name })) ?? null) : null
    } catch (err) {
      failed.add(repository.id)
      notRead.add(what)
      deps.logger.warn('What was written about a change could not be read', { event: 'specs.rule_why.host_silent', repository_id: repository.id, what, error: err instanceof Error ? err.name : 'unknown' })
      return null
    }
  }

  const texts: CollectedText[] = []
  /** By change, what its texts say, to find the tickets in. */
  const said = new Map<CollectedChange, string[]>()
  const pullRequests = new Map<string, HostChangeText>()
  for (const change of changes) {
    const message = messages.get(change)!
    said.set(change, [message])
    texts.push({ kind: 'commit', name: `commit ${change.commit}`, title: null, text: message, change: changes.indexOf(change), url: commitPage(change.code, change.sha), code: change.code })
  }
  const ofCommits = await each(changes, L.callsAtOnce, (change) => ask(change.code.repository, 'pull_requests', (host, ref) => host.pullRequestsOf?.(ref, change.sha, L.pullRequestsPerCommit)))
  ofCommits.forEach((list, i) => {
    const change = changes[i]!
    for (const pr of list ?? []) {
      for (const person of pr.people) people.add(person)
      change.pullRequest ??= { name: pr.name, title: pr.title, url: pr.url }
      said.get(change)!.push(pr.title, pr.body)
      const key = `${change.code.repository.id} ${pr.name}`
      if (pullRequests.has(key)) continue
      pullRequests.set(key, pr)
      texts.push({ kind: 'pull_request', name: pr.name, title: pr.title, text: pr.body, change: i, url: pr.url, code: change.code })
      for (const comment of pr.comments) texts.push({ kind: 'pull_request_comment', name: pr.name, title: null, text: comment, change: i, url: pr.url, code: change.code })
    }
  })

  // the tickets they name, each looked up once
  const keyOf = (change: CollectedChange, ref: TicketRef) => (ref.kind === 'key' ? ref.key : `${change.code.repository.id} ${refName(ref)}`)
  const named = changes.map((change) => {
    const refs = new Map<string, TicketRef>()
    for (const text of said.get(change)!) for (const ref of ticketRefs(text)) if (!pullRequests.has(keyOf(change, ref))) refs.set(refName(ref), ref)
    return [...refs.values()]
  })
  const wanted = new Map<string, { ref: TicketRef; change: CollectedChange }>()
  named.forEach((refs, i) => {
    for (const ref of refs) {
      const key = keyOf(changes[i]!, ref)
      if (!wanted.has(key) && wanted.size < CHANGE_REASON_LIMITS.tickets) wanted.set(key, { ref, change: changes[i]! })
    }
  })
  const keys = [...wanted.values()].flatMap(({ ref }) => (ref.kind === 'key' ? [ref.key] : []))
  const tickets = keys.length > 0 ? await deps.tickets(keys) : new Map<string, FoundTicket>()
  await each([...wanted], L.callsAtOnce, async ([key, { ref, change }]) => {
    if (ref.kind === 'key') return
    const issue = await ask(change.code.repository, 'tickets', (host, at) => host.readIssue?.(at, ref.kind, ref.number))
    if (!issue) return
    for (const person of issue.people) people.add(person)
    tickets.set(key, { title: issue.title, body: issue.body, url: issue.url })
  })
  const ticketsOf = named.map((refs, i) =>
    refs.slice(0, 20).map((ref) => {
      const ticket = tickets.get(keyOf(changes[i]!, ref))
      return { key: refName(ref).slice(0, 60), title: ticket?.title ?? null, url: ticket?.url ?? null }
    }),
  )
  for (const [key, { ref, change }] of wanted) {
    const ticket = tickets.get(key)
    if (ticket) texts.push({ kind: 'ticket', name: refName(ref), title: ticket.title, text: ticket.body, change: changes.indexOf(change), url: ticket.url, code: change.code })
  }

  changes.forEach((change, i) => {
    const comments = commentsInDifference(change.difference)
    if (comments) texts.push({ kind: 'code_comment', name: `${change.file}:${change.from}`, title: null, text: comments, change: i, url: codeLinesUrl(change.code, { path: change.file, lineFrom: change.from, lineTo: change.to, commit: change.sha }), code: change.code })
  })
  for (const note of notes) texts.push({ kind: 'code_comment', name: `${note.code.path}:${note.line}`, title: null, text: note.text, change: null, url: codeLinesUrl(note.code, { path: note.code.path, lineFrom: note.line, lineTo: note.line, commit: note.commit }), code: note.code })

  // nobody is named, whatever text they are named in, and no credential goes on
  const names = [...people]
  const plain = (text: string) => withoutNames(redactSecretsInText(text), names).trim()
  const shown = (title: string) => plain(title).replace(/\s+/g, ' ').slice(0, 300)
  return {
    changes: changes.map((c) => ({ ...c, difference: withoutNames(c.difference, names), pullRequest: c.pullRequest && { ...c.pullRequest, title: shown(c.pullRequest.title) } })),
    texts: texts.map((t) => ({ ...t, title: t.title === null ? null : shown(t.title), text: plain(t.text) })).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]),
    tickets: ticketsOf.map((list) => list.map((t) => ({ ...t, title: t.title === null ? null : shown(t.title) }))),
    total,
    people: names,
    notRead: [...notRead],
    none: changes.length > 0 ? null : (none ?? 'not_found'),
  }
}

/** The first line of a commit's text. */
const subjectOf = (text: string) => text.split('\n').find((l) => l.trim())?.trim().slice(0, 300) ?? ''

/** The answer about one change, and the text its reason is from. */
export function answerOf(c: Collected, change: number, reason: { text: string; source: CollectedText; quote: string } | null): RuleWhyAnswer {
  const at = c.changes[change]
  const nothing = { reason: null, source: null, change: null, tickets: [], changes: c.total, notRead: c.notRead }
  if (!at) return { ...nothing, outcome: 'not_found' }
  const { source } = reason ?? {}
  return {
    outcome: reason ? 'reason' : 'no_reason',
    reason: reason?.text ?? null,
    source: reason && source ? { kind: source.kind, name: source.name, title: source.kind === 'commit' ? subjectOf(source.text) || null : source.title, url: source.url, quote: reason.quote } : null,
    change: {
      commit: at.sha,
      date: new Date(at.at).toISOString(),
      url: commitPage(at.code, at.sha),
      how: at.how,
      repository: at.code.repository.fullName,
      file: at.file,
      lineFrom: at.from,
      lineTo: at.to,
      pullRequest: at.pullRequest,
    },
    tickets: c.tickets[change] ?? [],
    changes: c.total,
    notRead: c.notRead,
  }
}
