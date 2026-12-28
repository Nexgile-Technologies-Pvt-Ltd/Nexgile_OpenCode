/**
 * A Jira Data Center in the network, as this relay lets Nexgile use it (docs/specs/connect-relay.md#a-jira-in-your-network,
 * docs/adr/0031-relay-inside-the-company-network.md).
 *
 * - **What may be asked** is what `readJiraRequest` knows (apps/platform-api/src/relay/jira-requests.ts), about a project that the relay's
 *   file lists, or a ticket of one. Whose project a number or a ticket is, this looks up in Jira itself. What changes something, and what
 *   only a change asks, needs `write` there. Everything else is refused before Jira is asked for it.
 * - **The tokens** are added here: the one that may write only to what needs `write`, and the other to all else. Each answer is searched for
 *   both (../rest.ts).
 * - **What names no project** is told only as far as Nexgile reads it: of the projects those that are listed, and of a person the name.
 */
import type { RelayTracker } from '@nexgile/platform-client/schemas/relay'
import { readJiraRequest, type JiraAbout } from '../../../platform-api/src/relay/jira-requests.ts'
import type { JiraConfig } from '../config.ts'
import { failureOf, GitFailure } from '../git/failure.ts'
import type { GitAnswer, GitOrder, GitProblem } from '../git/server.ts'
import type { Network } from '../network.ts'
import { FIRST_BYTE_MS, obj, restOf, text } from '../rest.ts'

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

/** How long it is known which project a number, a key or a ticket is of: one that is moved to another project is refused soon after. */
const FRESH_MS = 60_000
const KNOWN_MAX = 5_000

export function jiraServer(config: JiraConfig, network: Network, now: () => number = Date.now): JiraServer {
  const { ref, name, projects: rules } = config
  const base = config.address.replace(/\/+$/, '')
  const api = '/rest/api/2'
  /** The key of a project by what it was asked for, and of a ticket by its own. */
  const keys = new Map<string, { key: string; until: number }>()

  const { send, jsonOf, passedOn, said } = restOf(config.address, { reads: config.token, writes: config.writeToken ?? config.token }, 'no-check', network)

  // ── what the file lists ────────────────────────────────────────────────────

  const ruleOf = (key: string) => rules.find((rule) => rule.key.toUpperCase() === key.toUpperCase()) ?? rules.find((rule) => rule.key === '*') ?? null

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
    if ('file' in about && about.file && !(Array.isArray(fields.attachment) && fields.attachment.some((f) => String(obj(f).id) === about.file))) return said({}, 404)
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
  async function letsIn(account: 'reads' | 'writes', signal: AbortSignal): Promise<JiraProblem | null> {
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
