/**
 * SOU-5: what is kept of everything that somebody asked for, and how it is compared (`@nexgile/spec-model/rule-reasons`). Pure.
 *
 * A change of the code that names a ticket of the project belongs to that ticket: its commits and files are the ticket's. One that names
 * none is a wish of its own when it says something ("Resellers bought everything: at most 20 of one product"); "fix" says nothing.
 *
 * Commits are compared by names: the commit itself, `ticket:SHP-77` and `request:<repository>:12`. So a line that a commit inside of a
 * merge wrote belongs to the ticket which its own text, or its pull request, names.
 */
import type { MergedWork } from '@nexgile/shared/protocol'
import type { ChangeRequest } from '@nexgile/spec-model/change-requests'
import type { Wish } from '@nexgile/spec-model/rule-reasons'
import { RULE_REASON_REVIEW_LIMITS } from '@nexgile/platform-client'
import { ticketKeyIn, type KeyedTracker } from '../../trackers/keys.ts'
import type { HostMergedRequest } from '../repo-sync/git-host.ts'
import { cut, kept, oneLine, saysNothing, textOf, ticketsOf, type People } from '../past-work/sources.ts'
import type { WishRow, WishToRead } from './store.ts'

const L = RULE_REASON_REVIEW_LIMITS
const NAMED = 20
export const digestOf = (...parts: readonly string[]): string => new Bun.CryptoHasher('md5').update(parts.join('\n')).digest('hex')
const day = (at: string): string => new Date(at).toISOString().slice(0, 10)

/** A piece of merged work; null when it names no ticket and says nothing of what was done, or agents may not read its files. */
export function changeOf(work: MergedWork, repositoryId: string, people: People): WishRow | null {
  if (work.isHidden) return null
  const { title, tickets } = textOf(work, null, people)
  if (tickets.length === 0 && work.request === null && saysNothing(title)) return null
  const body = cut(kept([work.message, ...work.subjects].join('\n').trim(), people), L.textChars)
  return {
    id: Bun.randomUUIDv7(),
    kind: 'change',
    trackerItemId: null,
    fileId: null,
    repositoryId,
    key: work.commit,
    name: work.request === null ? work.commit.slice(0, 12) : `#${work.request}`,
    title: cut(title, L.titleChars),
    body,
    section: null,
    outcome: 'done',
    askedOn: day(work.writtenAt),
    doneOn: day(work.at),
    digest: digestOf(title, body),
    requestNumber: work.request,
    url: null,
    named: tickets.slice(0, NAMED),
    files: [...new Set(work.files)],
  }
}

/** The change with what its pull request says. */
export function withRequest(change: Pick<WishToRead, 'title' | 'body' | 'named'>, request: HostMergedRequest, people: People): Pick<WishRow, 'title' | 'body' | 'named' | 'name' | 'url' | 'requestNumber' | 'digest'> {
  const clean = (text: string, max: number) => cut(kept(cut(text, 2 * max), people, request.people), max)
  const title = clean(oneLine(request.title), L.titleChars) || change.title
  const body = cut([clean(request.body, L.textChars / 2), change.body].filter(Boolean).join('\n\n'), L.textChars)
  return {
    title,
    body,
    named: [...new Set([...change.named, ...ticketsOf(request.title, '', request.body)])].slice(0, NAMED),
    name: request.name.slice(0, 300),
    url: request.url && request.url.length <= 8_000 && /^https?:\/\//.test(request.url) ? request.url : null,
    requestNumber: request.number,
    digest: digestOf(title, body),
  }
}

const withoutEnding = (name: string) => name.replace(/\.[A-Za-z0-9]{1,8}$/, '')

/** An entry of a file of Knowledge. People call it by its number, and one whose number begins again in each file by the file too. */
export function requestOf(entry: ChangeRequest, file: { id: string; name: string }, people: People): WishRow {
  const title = cut(kept(entry.title, people), L.titleChars)
  const body = cut(kept(entry.text, people), L.textChars)
  const isOwn = entry.key !== null && /^\p{Lu}[\p{Lu}\p{N}]*-\d/u.test(entry.key)
  const name = isOwn ? entry.key! : `${cut(oneLine(withoutEnding(file.name)), 200)}, ${entry.key ? entry.key.toLowerCase() : cut(title, 200)}`
  return {
    id: Bun.randomUUIDv7(),
    kind: 'request',
    trackerItemId: null,
    fileId: file.id,
    repositoryId: null,
    key: cut(entry.key ?? `${entry.section ?? ''}\n${entry.title}`, 600),
    name,
    title,
    body,
    section: entry.section === null ? null : cut(entry.section, 500),
    outcome: entry.outcome,
    askedOn: entry.on,
    doneOn: entry.outcome === 'done' ? entry.on : null,
    digest: digestOf(title, body),
    requestNumber: null,
    url: null,
    named: [],
    files: [],
  }
}

export const ticketName = (key: string) => `ticket:${key}`
export const requestName = (repositoryId: string, number: number | string) => `request:${repositoryId}:${number}`

/** The keys of the project's tickets that a text of a repository names (`#12` is one of the copied project of that repository). */
export function keysNamed(named: readonly string[], repository: string, trackers: readonly KeyedTracker[], known: ReadonlySet<string>): string[] {
  const out = new Set<string>()
  for (const said of named) {
    for (const tracker of trackers) {
      if (/^[!]/.test(said)) continue
      // an issue of a Git host is one of the repository whose text names it
      if (said.startsWith('#') && tracker.kind !== 'azure_devops' && !repository.toLowerCase().endsWith(tracker.key.toLowerCase().split('/').at(-1)!)) continue
      const key = ticketKeyIn(tracker, said)
      if (known.has(key)) out.add(key)
    }
  }
  return [...out]
}

export interface Compared {
  wishes: Wish[]
  /** Merged work that belongs to a ticket, or says nothing by itself. */
  parts: string[]
}

/** Everything that is compared: tickets with the commits and files of the work that names them, change requests, and changes that name nothing. */
export function comparedWishes(rows: readonly WishToRead[], trackers: readonly KeyedTracker[], repositories: ReadonlyMap<string, string>): Compared {
  const byKey = new Map(rows.flatMap((r) => (r.kind === 'ticket' ? [[r.key, r] as const] : [])))
  const known = new Set(byKey.keys())
  const commits = new Map<string, Set<string>>()
  const files = new Map<string, Set<string>>()
  const done = new Map<string, string>()
  const parts: string[] = []
  const wishes: Wish[] = []
  for (const row of rows) {
    if (row.kind !== 'change' || row.repositoryId === null) continue
    const own = [row.key, ...(row.requestNumber === null ? [] : [requestName(row.repositoryId, row.requestNumber)])]
    const paths = row.files.map((f) => `${row.repositoryId}:${f}`)
    const keys = keysNamed(row.named, repositories.get(row.repositoryId) ?? '', trackers, known)
    if (keys.length === 0) {
      if (saysNothing(row.title)) parts.push(row.id)
      else wishes.push({ id: row.id, title: row.title, text: row.body, outcome: row.outcome, on: row.askedOn, done: row.doneOn, commits: own, files: paths })
      continue
    }
    parts.push(row.id)
    for (const key of keys) {
      const of = commits.get(key) ?? new Set<string>()
      const at = files.get(key) ?? new Set<string>()
      for (const c of own) of.add(c)
      for (const f of paths) at.add(f)
      commits.set(key, of)
      files.set(key, at)
      // the last work on it is when it came into the code
      if (row.doneOn !== null && (done.get(key) ?? '') < row.doneOn) done.set(key, row.doneOn)
    }
  }
  for (const row of rows) {
    if (row.kind === 'change' || row.gone) continue
    const isTicket = row.kind === 'ticket'
    wishes.push({
      id: row.id,
      title: row.title,
      text: row.body,
      ...(row.group ? { group: row.group } : {}),
      outcome: row.outcome,
      on: row.askedOn,
      done: (isTicket ? done.get(row.key) : null) ?? row.doneOn,
      commits: isTicket ? [ticketName(row.key), ...(commits.get(row.key) ?? [])] : [],
      files: isTicket ? [...(files.get(row.key) ?? [])] : [],
    })
  }
  return { wishes, parts }
}
