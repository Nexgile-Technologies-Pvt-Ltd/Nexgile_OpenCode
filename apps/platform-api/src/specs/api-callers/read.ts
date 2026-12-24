/**
 * Who calls an API, as one person reads it (IMP-4): the routes of the contract with their callers in code, in logs and added
 * by people, and when a log last saw each of them called.
 *
 * - Calls in a repository that the person cannot open on its host are counted, never named.
 * - Who owns a calling file is what the repository's CODEOWNERS says; for a caller outside it is the contact somebody wrote
 *   down under the caller's name.
 * - "Not called for 13 months" is said for the days that every log covers together, and only for those: a log of one gateway
 *   says nothing of what came through another.
 */
import type { OrgTx } from '@nexgile/db'
import { API_CALLER_LIMITS, type ApiCallerRoute, type ApiCallers, type ApiInsideCall, type ApiLogPeriod, type ApiOutsideCaller } from '@nexgile/platform-client'
import type { ApiSurface } from '@nexgile/spec-model/contracts/surface'
import { routeKeyOf } from '@nexgile/spec-model/contracts/surface'
import { codeUrl } from '../agent-chat/citations.ts'
import { keptOwners } from '../code-owners/files.ts'
import { readFiles } from '../code-owners/store.ts'
import { connectedCode, type ConnectedCode } from '../code-uses/machine.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { handCallers, logCallers, logsOf, looksOf, repositoriesOf, type HandCaller, type LogCaller, type LogRow, type LookRepository, type LookRow, type StoredCall } from './store.ts'

const L = API_CALLER_LIMITS

// ---- the days that logs cover ----

const DAY_MS = 86_400_000
const msOf = (day: string) => Date.parse(`${day}T00:00:00Z`)

/** Whole months from one day to another. */
export function monthsBetween(from: string, to: string): number {
  const [a, b] = [new Date(msOf(from)), new Date(msOf(to))]
  // the last day counts: 1 January to 31 January is a month
  b.setUTCDate(b.getUTCDate() + 1)
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth()
  return Math.max(0, months - (b.getUTCDate() < a.getUTCDate() ? 1 : 0))
}

/** The days that all logs cover: of each its newest import, with earlier ones for as long as no day is missing between them. */
export function coveredDays(logs: readonly Pick<LogRow, 'name' | 'from' | 'to'>[]): ApiLogPeriod | null {
  let from: string | null = null
  let to: string | null = null
  for (const imports of Map.groupBy(logs, (l) => l.name.toLowerCase()).values()) {
    const sorted = [...imports].sort((a, b) => (a.to < b.to ? 1 : a.to > b.to ? -1 : a.from < b.from ? -1 : 1))
    let start = sorted[0]!.from
    for (const one of sorted) if (one.from < start && msOf(one.to) >= msOf(start) - DAY_MS) start = one.from
    if (from === null || start > from) from = start
    if (to === null || sorted[0]!.to < to) to = sorted[0]!.to
  }
  return from !== null && to !== null && from <= to ? { from, to, months: monthsBetween(from, to) } : null
}

/** Whole months without a call before the end of the period; null for a route that was called in the last of them. */
export function quietMonths(period: ApiLogPeriod | null, lastUse: string | null): number | null {
  if (!period) return null
  // what a log says of days before the period is known too
  const since = lastUse === null ? period.from : lastUse > period.to ? null : lastUse
  if (since === null) return null
  const months = lastUse === null ? period.months : monthsBetween(new Date(msOf(since) + DAY_MS).toISOString().slice(0, 10), period.to)
  return months > 0 ? months : null
}

// ---- reading ----

export interface KnownCallers {
  apiId: string | null
  look: LookRow | null
  open: LookRow | null
  failedAt: Date | null
  repositories: LookRepository[]
  logs: LogRow[]
  fromLogs: LogCaller[]
  byHand: HandCaller[]
  code: Map<string, ConnectedCode>
}

/** All that is stored of an API's callers. `apiId` null: nothing yet. */
export async function knownCallers(tx: OrgTx, projectId: string, apiId: string | null): Promise<KnownCallers> {
  if (apiId === null) return { apiId, look: null, open: null, failedAt: null, repositories: [], logs: [], fromLogs: [], byHand: [], code: new Map() }
  const { done, open, failedAt } = await looksOf(tx, apiId)
  const repositories = done ? await repositoriesOf(tx, done.id) : []
  return {
    apiId,
    look: done,
    open,
    failedAt,
    repositories,
    logs: await logsOf(tx, apiId),
    fromLogs: await logCallers(tx, apiId),
    byHand: await handCallers(tx, apiId),
    code: new Map(repositories.length > 0 ? (await connectedCode(tx, projectId)).map((r) => [r.gitRepositoryId, r]) : []),
  }
}

/** The names that CODEOWNERS has for files of repositories; nobody where a repository has none. */
export type OwnersOf = (gitRepositoryId: string, file: string) => string[]

export async function ownersOfFiles(tx: OrgTx, projectId: string, known: Pick<KnownCallers, 'repositories'>): Promise<OwnersOf> {
  if (known.repositories.every((r) => r.calls.length === 0)) return () => []
  const connected = new Map((await projectRepositories(tx, projectId)).map((r) => [r.id, r]))
  const said = await keptOwners(tx, await readFiles(tx, projectId), connected)
  const byGit = new Map([...said].map(([id, owners]) => [connected.get(id)!.gitRepositoryId, owners]))
  return (gitRepositoryId, file) => (byGit.get(gitRepositoryId)?.of(file) ?? []).slice(0, L.owners)
}

/** A call with what is shown of it. */
export interface ReadCall extends Omit<ApiInsideCall, 'route'> {
  /** The key of its route. */
  key: string
  gitRepositoryId: string
}

const namesOf = (call: StoredCall, repository: LookRepository): string[] => [...new Set(call.readers.flatMap((r) => repository.readers[r]?.names.map((n) => n.name) ?? []))]

/** The calls of the repositories that the person may open: those of programs before those of tests. */
export function callsOf(known: KnownCallers, unread: ReadonlySet<string>, ownersOf: OwnersOf): ReadCall[] {
  return known.repositories
    .filter((r) => !unread.has(r.gitRepositoryId))
    .flatMap((r) => {
      const code = known.code.get(r.gitRepositoryId)
      return r.calls.map((c) => ({
        key: c.route,
        gitRepositoryId: r.gitRepositoryId,
        repository: r.fullName,
        file: c.file,
        line: c.line,
        url: code ? codeUrl(code, c.file, c.line, r.commit) : null,
        routine: c.routine,
        how: c.how,
        isSure: c.isSure,
        through: c.through,
        isTest: c.isTest,
        fields: namesOf(c, r),
        owners: ownersOf(r.gitRepositoryId, c.file),
      }))
    })
    .sort((a, b) => Number(a.isTest) - Number(b.isTest))
}

export interface OutsideCaller extends Omit<ApiOutsideCaller, 'route'> {
  /** The key of its route; null when nobody said which. */
  key: string | null
}

/** Callers in logs with the contacts that people wrote down, then those that people added and no log has on the route. */
export function outsideCallers(known: Pick<KnownCallers, 'fromLogs' | 'byHand'>): OutsideCaller[] {
  const contacts = new Map(known.byHand.map((c) => [c.name.toLowerCase(), c.contact]))
  const out: OutsideCaller[] = known.fromLogs.map((c) => ({ key: c.route, name: c.caller, log: c.log, calls: c.calls, lastSeen: c.lastSeen, contact: contacts.get(c.caller.toLowerCase()) ?? null }))
  const seen = new Set(known.fromLogs.map((c) => `${c.route}\u0000${c.caller.toLowerCase()}`))
  const named = new Set(known.fromLogs.map((c) => c.caller.toLowerCase()))
  for (const c of known.byHand) {
    const name = c.name.toLowerCase()
    const rest = { name: c.name, log: null, calls: null, lastSeen: null, contact: c.contact }
    // without a route it only says who a caller of a log is, where a log has one of the name
    if (c.routes.length === 0 && !named.has(name)) out.push({ key: null, ...rest })
    for (const key of new Set(c.routes.map(routeKeyOf))) if (!seen.has(`${key}\u0000${name}`)) out.push({ key, ...rest })
  }
  return out
}

/** The route of a key that the contract does not have: `GET /orders/{}`. */
const goneRoute = (key: string) => {
  const [first, ...rest] = key.split(' ')
  const isHttp = /^[A-Z]+$/.test(first!) && rest.length > 0
  return { id: key, key, method: isHttp ? first!.toLowerCase() : null, path: isHttp ? rest.join(' ') : key, operationId: null, deprecated: false, fields: null, isGone: true }
}

export interface CallersFor {
  documentId: string
  name: string
  mayEdit: boolean
  surface: ApiSurface | null
  /** The digest of what would be looked for now; null when that is not known. */
  surfaceKey: string | null
}

export function callersJson(known: KnownCallers, unread: ReadonlySet<string>, ownersOf: OwnersOf, on: CallersFor): ApiCallers {
  const { look, open } = known
  const calls = callsOf(known, unread, ownersOf)
  const outside = outsideCallers(known)
  const period = coveredDays(known.logs)

  const routes = (on.surface?.routes ?? []).map((r) => ({ ...r, isGone: false }))
  const keys = new Set(routes.map((r) => r.key))
  for (const key of [...known.repositories.flatMap((r) => r.calls.map((c) => c.route)), ...outside.flatMap((c) => (c.key === null ? [] : [c.key]))]) {
    if (keys.has(key)) continue
    keys.add(key)
    routes.push(goneRoute(key))
  }
  const listed = routes.slice(0, L.routes)
  const place = new Map(listed.map((r, i) => [r.key, i]))
  const count = <T>(all: readonly T[], key: (one: T) => string | null) => {
    const n = new Map<string, number>()
    for (const one of all) if (key(one) !== null) n.set(key(one)!, (n.get(key(one)!) ?? 0) + 1)
    return n
  }
  const inCode = count(calls.filter((c) => !c.isTest), (c) => c.key)
  const inTests = count(calls.filter((c) => c.isTest), (c) => c.key)
  const names = new Map<string, Set<string>>()
  const lastUse = new Map<string, string>()
  for (const c of outside) {
    if (c.key === null) continue
    names.set(c.key, (names.get(c.key) ?? new Set()).add(c.name.toLowerCase()))
    if (c.lastSeen !== null && c.lastSeen > (lastUse.get(c.key) ?? '')) lastUse.set(c.key, c.lastSeen)
  }
  // a file that calls several routes names the fields of them all: beside a call stand those of its own route
  const own = new Map((on.surface?.routes ?? []).flatMap((r) => (r.fields ? [[r.key, new Set(r.fields.map((i) => on.surface!.fields[i]!))] as const] : [])))
  const fieldsOf = (c: ReadCall) => c.fields.filter((f) => own.get(c.key)?.has(f) ?? true).slice(0, L.fields)
  const placed = calls.flatMap((call) => {
    const { key, gitRepositoryId: _, ...c } = call
    return place.has(key) ? [{ route: place.get(key)!, ...c, fields: fieldsOf(call) }] : []
  })
  const outsidePlaced = outside.filter((c) => c.key === null || place.has(c.key)).map(({ key, ...c }): ApiOutsideCaller => ({ route: key === null ? null : place.get(key)!, ...c }))
  return {
    documentId: on.documentId,
    name: on.name,
    mayEdit: on.mayEdit,
    isReadable: on.surface !== null,
    look: look?.finishedAt
      ? {
          finishedAt: look.finishedAt.toISOString(),
          askedByName: look.askedByName,
          isOld: on.surfaceKey !== null && look.surfaceKey !== null && on.surfaceKey !== look.surfaceKey,
          repositories: known.repositories.slice(0, L.repositories).map((r) => ({ fullName: r.fullName, commit: r.commit, readAt: r.readAt.toISOString(), files: r.files, calls: r.calls.length + r.more, more: r.more, isCut: r.isCut })),
          missing: look.missing.slice(0, L.repositories * 2),
        }
      : null,
    looking: open && { askedAt: open.askedAt.toISOString(), askedByName: open.askedByName, state: open.status === 'waiting' ? 'waiting' : 'queued', wake: open.wake },
    failedAt: known.failedAt?.toISOString() ?? null,
    logs: known.logs.slice(0, L.logs).map((l) => ({ ...l, importedAt: l.importedAt.toISOString() })),
    period,
    routes: listed.map(({ id, key, method, path, deprecated, isGone }): ApiCallerRoute => {
      const last = lastUse.get(key) ?? null
      return { id, method, path, deprecated, isGone, inside: inCode.get(key) ?? 0, tests: inTests.get(key) ?? 0, outside: names.get(key)?.size ?? 0, lastUse: last, quietMonths: quietMonths(period, last) }
    }),
    moreRoutes: (on.surface?.omitted ?? 0) + routes.length - listed.length,
    inside: placed.slice(0, L.inside),
    moreInside: Math.max(0, placed.length - L.inside) + known.repositories.reduce((n, r) => n + (unread.has(r.gitRepositoryId) ? 0 : r.more), 0),
    hidden: known.repositories.reduce((n, r) => n + (unread.has(r.gitRepositoryId) ? r.calls.length + r.more : 0), 0),
    outside: outsidePlaced.slice(0, L.outside),
    moreOutside: Math.max(0, outsidePlaced.length - L.outside),
    byHand: known.byHand.map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString() })),
  }
}
