/**
 * A Jira Data Center in the network, as this relay lets Nexgile use it (docs/specs/connect-relay.md#a-jira-in-your-network,
 * docs/adr/0031-relay-inside-the-company-network.md).
 *
 * - **What may be asked** is what `readJiraRequest` knows (apps/platform-api/src/relay/jira-requests.ts), about a project that the relay's
 *   file lists, or a ticket of one. Whose project a number or a ticket is, this looks up in Jira itself. What changes something, and what
 *   only a change asks, needs `write` there. Everything else is refused before Jira is asked for it.
 * - **The tokens** are added here: the one that may write only to what needs `write`, and the other to all else. Each answer is searched for
 *   both (../git/credential.ts).
 * - **What names no project** is told only as far as Nexgile reads it: of the projects those that are listed, and of a person the name.
 * - **A redirect is not followed.**
 *
 * What goes wrong is a `GitFailure`, whose words are the same for every system that requests are passed to.
 */
import { RELAY_LIMITS, type RelayTracker } from '@nexgile/platform-client/schemas/relay'
import { readJiraRequest, type JiraAbout } from '../../../platform-api/src/relay/jira-requests.ts'
import type { SafeResponse } from '../../../platform-api/src/http/safe-fetch.ts'
import { secretOf, type JiraConfig } from '../config.ts'
import { SecretSearch } from '../git/credential.ts'
import { failureOf, GitFailure } from '../git/failure.ts'
import type { GitAnswer, GitOrder, GitProblem } from '../git/server.ts'
import type { Network } from '../network.ts'
import { VERSION } from '../version.ts'

export type JiraProblem = GitProblem | 'not_jira'

/** A project of the file as Jira has it. `key` null: it is not there, or this account may not see it. */
export interface FoundProject {
  listed: string
  key: string | null
  write: boolean
}

export interface JiraServer {
  readonly ref: string
  readonly told: Omit<RelayTracker, 'problem'>
  check(signal: AbortSignal): Promise<JiraProblem | null>
  request(order: GitOrder, body: Uint8Array | Blob | null, signal: AbortSignal): Promise<GitAnswer>
  /** For `check` at the console: each project that the file names. */
  projects(signal: AbortSignal): Promise<FoundProject[]>
  /** The same: whether Jira lets the token in that may write; null: there is none of its own. */
  writes(signal: AbortSignal): Promise<boolean | null>
}

const FIRST_BYTE_MS = 60_000
const QUESTION_MS = 30_000
/** The list of all projects of a large Jira. */
const LIST_MAX_BYTES = 32 * 1024 * 1024
const REFUSAL_MAX_BYTES = 1024 * 1024
/** How long it is known which project a number, a key or a ticket is of: one that is moved to another project is refused soon after. */
const FRESH_MS = 60_000
const KNOWN_MAX = 5_000
/** What comes back of Jira's headers; what the pages of a sign-in say is in no other one. */
const TOLD_HEADERS = ['content-type', 'retry-after'] as const

type Json = Record<string, unknown>
type Account = 'reads' | 'writes'
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

export function jiraServer(config: JiraConfig, network: Network, now: () => number = Date.now): JiraServer {
  const { ref, name, projects: rules } = config
  const base = config.address.replace(/\/+$/, '')
  const api = '/rest/api/2'
  /** The key of a project by what it was asked for, and of a ticket by its own. */
  const keys = new Map<string, { key: string; until: number }>()

  const secret = (account: Account): string => {
    try {
      return secretOf(account === 'writes' ? (config.writeToken ?? config.token) : config.token)
    } catch {
      throw new GitFailure('credential_refused', 'credential_not_there')
    }
  }
  /** Both of them: an answer must not have either in it. One that cannot be read now is in no answer. */
  const search = (): SecretSearch => {
    const known = (['reads', 'writes'] as const).flatMap((account) => {
      try {
        return [secret(account)]
      } catch {
        return []
      }
    })
    return new SecretSearch([...new Set(known)])
  }

  interface Sent {
    method?: GitOrder['method']
    body?: string | null
    accept?: string
    timeoutMs?: number
    stream?: boolean
  }
  async function send(path: string, account: Account, signal: AbortSignal, o: Sent = {}): Promise<SafeResponse> {
    const { method = 'GET', body = null, accept = 'application/json', timeoutMs = QUESTION_MS, stream = false } = o
    const headers = { 'user-agent': `Nexgile-Relay/${VERSION}`, accept, 'accept-encoding': 'identity', authorization: `Bearer ${secret(account)}`, ...(body === null ? {} : { 'content-type': 'application/json', 'x-atlassian-token': 'no-check' }) }
    try {
      const res = await network.request(`${base}${path}`, { method, headers, ...(body === null ? {} : { body }), signal, timeoutMs, stream, maxBytes: stream ? REFUSAL_MAX_BYTES : LIST_MAX_BYTES })
      if (res.status === 401) throw new GitFailure('credential_refused')
      return res
    } catch (err) {
      throw failureOf(err) ?? err
    }
  }
  const jsonOf = (res: SafeResponse): unknown => {
    try {
      return res.json()
    } catch {
      throw new GitFailure('wrong_answer', 'no_json')
    }
  }

  // ── what the file lists ────────────────────────────────────────────────────

  const ruleOf = (key: string) => rules.find((rule) => rule.key.toUpperCase() === key.toUpperCase()) ?? rules.find((rule) => rule.key === '*') ?? null

  function passedOn(res: SafeResponse): GitAnswer {
    const found = search()
    const headers = Object.fromEntries(TOLD_HEADERS.flatMap((field) => {
      const value = res.headers.get(field)
      return value === null || value.length > 200 ? [] : [[field, value]]
    }))
    for (const value of Object.values(headers)) found.check(value)
    return { status: res.status, headers, body: res.stream ?? new Blob([res.body as Uint8Array<ArrayBuffer>]).stream(), search: found, maxBytes: RELAY_LIMITS.gitListBytes }
  }
  const said = (value: unknown): GitAnswer => ({ status: 200, headers: { 'content-type': 'application/json' }, body: new Blob([JSON.stringify(value)]).stream(), search: search(), maxBytes: RELAY_LIMITS.gitListBytes })

  /** The key of the project that the request is about, or Jira's own answer when it has none for this account. A file has to be one of the ticket. */
  async function projectOf(about: Exclude<JiraAbout, { own: unknown }>, signal: AbortSignal): Promise<string | GitAnswer> {
    const at = 'project' in about ? `project ${about.project.toUpperCase()}` : `issue ${about.issue.toUpperCase()}`
    const known = 'file' in about ? undefined : keys.get(at)
    if (known && known.until > now()) return known.key
    // a key that the file does not have is refused without a question
    if ('project' in about && !/^\d+$/.test(about.project) && !ruleOf(about.project)) throw new GitFailure('project_not_listed')
    const res = await send('project' in about ? `${api}/project/${encodeURIComponent(about.project)}` : `${api}/issue/${encodeURIComponent(about.issue)}?fields=project${about.file ? ',attachment' : ''}`, 'reads', signal)
    if (res.status !== 200) return passedOn(res)
    const answer = obj(jsonOf(res))
    const fields = obj(answer.fields)
    const key = text('project' in about ? answer.key : obj(fields.project).key)
    if (!key) throw new GitFailure('wrong_answer', 'no_project')
    if ('file' in about && about.file && !(Array.isArray(fields.attachment) && fields.attachment.some((f) => String(obj(f).id) === about.file))) return { ...said({}), status: 404 }
    if (keys.size >= KNOWN_MAX) keys.clear()
    keys.set(at, { key, until: now() + FRESH_MS })
    return key
  }

  async function request(order: GitOrder, given: Uint8Array | Blob | null, signal: AbortSignal): Promise<GitAnswer> {
    const asked = readJiraRequest(order.method, order.path, given instanceof Blob ? await given.bytes() : given)
    if (!asked) throw new GitFailure('request_not_allowed')
    const { about, method, path, body } = asked
    const isWriter = asked.changes || asked.forWriting
    if ('own' in about) {
      if (isWriter && !rules.some((rule) => rule.write)) throw new GitFailure('write_not_allowed')
      const res = await send(path, isWriter ? 'writes' : 'reads', signal)
      if (res.status !== 200 || about.own === 'words') return passedOn(res)
      if (about.own === 'projects') {
        const all = jsonOf(res)
        if (!Array.isArray(all)) throw new GitFailure('wrong_answer', 'no_list')
        return said(all.map(obj).filter((p) => ruleOf(text(p.key) ?? '') !== null).map(({ id, key, name: title, archived, projectTypeKey }) => ({ id, key, name: title, archived, projectTypeKey })))
      }
      const { key, name: account, displayName, timeZone, emailAddress } = obj(jsonOf(res))
      return said(about.own === 'person' ? { key, name: account } : { displayName, timeZone, emailAddress })
    }
    const project = await projectOf(about, signal)
    if (typeof project !== 'string') return project
    const rule = ruleOf(project)
    if (!rule) throw new GitFailure('project_not_listed')
    if (isWriter && !rule.write) throw new GitFailure('write_not_allowed')
    return passedOn(await send(path, isWriter ? 'writes' : 'reads', signal, { method, body, ...('file' in about && about.file ? { accept: '*/*' } : {}), timeoutMs: FIRST_BYTE_MS, stream: true }))
  }

  // ── how it is ──────────────────────────────────────────────────────────────

  /** Whether Jira lets the account in: one that lets anybody read answers most questions without. */
  async function letsIn(account: Account, signal: AbortSignal): Promise<JiraProblem | null> {
    try {
      const res = await send(`${api}/myself`, account, signal)
      if (res.status === 403) return 'credential_refused'
      if (res.status === 429 || res.status >= 500) return 'unreachable'
      return res.status === 200 && text(obj(jsonOf(res)).displayName) !== null ? null : 'not_jira'
    } catch (err) {
      const word = failureOf(err)?.word
      return word === 'wrong_answer' ? 'not_jira' : word === 'address_unknown' || word === 'credential_refused' || word === 'host_not_listed' ? word : 'unreachable'
    }
  }

  async function projects(signal: AbortSignal): Promise<FoundProject[]> {
    const all = jsonOf(await send(`${api}/project`, 'reads', signal))
    if (!Array.isArray(all)) throw new GitFailure('wrong_answer', 'no_list')
    const there = all.flatMap((p) => text(obj(p).key) ?? [])
    return rules.flatMap(({ key, write }) => {
      if (key !== '*') return [{ listed: key, key: there.find((k) => k.toUpperCase() === key.toUpperCase()) ?? null, write }]
      const others = there.filter((k) => ruleOf(k)?.key === '*')
      return others.length > 0 ? others.map((k) => ({ listed: '*', key: k, write })) : [{ listed: '*', key: null, write }]
    })
  }

  return {
    ref,
    told: { ref, kind: 'jira', name, address: base },
    check: (signal) => letsIn('reads', signal),
    request,
    projects,
    writes: async (signal) => (config.writeToken ? (await letsIn('writes', signal)) === null : null),
  }
}
