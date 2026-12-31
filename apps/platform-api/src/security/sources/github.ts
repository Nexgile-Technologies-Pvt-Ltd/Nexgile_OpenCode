/**
 * What GitHub itself found (SCN-3): in the code (https://docs.github.com/en/rest/code-scanning/code-scanning), secrets
 * (https://docs.github.com/en/rest/secret-scanning/secret-scanning) and packages (https://docs.github.com/en/rest/dependabot/alerts). Through the App of the
 * organisation, with a token that holds nothing but these three rights. Each is optional: what the App may not read, or what a repository has not switched on,
 * is left out, and nothing that was read before is taken for repaired because of it.
 */
import { type GitHubClient, GitHubAuthError, GitHubNotFoundError, GitHubRateLimitError, GitHubRequestError, nextLink } from '../../modules/git/github/client.ts'
import type { PermissionLevel, PermissionMap } from '../../modules/git/github/permission-sets.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import type { IncomingFinding } from '../findings/types.ts'
import { advisoriesOf, at, cwesOf, dateOf, ecosystemOf, lineOf, list, type Page, type ScannerReader, severityOf, SourceTrouble, text, type ThereEntry, type ThereNow, type ThereProject, type Wanted } from './scanner.ts'
import { smallestFix } from './versions.ts'

const PAGE = 100
/** So long after a push GitHub may still show a package that the push raised. */
const SETTLES_MS = 15 * 60_000
/** A dismissal's words hold no more there. */
const COMMENT = 280

/** The three lists, each with the right that it needs and how somebody there closes an entry. */
const STREAMS = {
  code: { right: 'security_events', path: 'code-scanning/alerts', dismissed: { not_a_problem: { state: 'dismissed', dismissed_reason: 'false positive' }, accepted: { state: 'dismissed', dismissed_reason: "won't fix" } }, comment: 'dismissed_comment' },
  secret: { right: 'secret_scanning_alerts', path: 'secret-scanning/alerts', dismissed: { not_a_problem: { state: 'resolved', resolution: 'false_positive' }, accepted: { state: 'resolved', resolution: 'wont_fix' } }, comment: 'resolution_comment' },
  package: { right: 'vulnerability_alerts', path: 'dependabot/alerts', dismissed: { not_a_problem: { state: 'dismissed', dismissed_reason: 'inaccurate' }, accepted: { state: 'dismissed', dismissed_reason: 'tolerable_risk' } }, comment: 'dismissed_comment' },
} as const satisfies Record<string, { right: keyof PermissionMap; path: string; dismissed: Record<Exclude<Wanted['state'], 'open'>, Record<string, string>>; comment: string }>
export type GitHubStream = keyof typeof STREAMS
const NAMES = Object.keys(STREAMS) as GitHubStream[]

export interface GitHubScannerOptions {
  client: GitHubClient
  /** `owner/name`. */
  repository: string
  /** What the organisation gave the App. */
  granted: Readonly<Record<string, string>>
  token(permissions: PermissionMap): Promise<string>
  now: () => number
}

const mayRead = (granted: Readonly<Record<string, string>>, stream: GitHubStream): boolean => ['read', 'write'].includes(granted[STREAMS[stream].right] ?? '')
/** The lists that the App may read in an installation with these rights. */
export const readableStreams = (granted: Readonly<Record<string, string>>): GitHubStream[] => NAMES.filter((name) => mayRead(granted, name))

/** Every refusal of GitHub as a word that a person can do something with. */
export function gitHubTrouble(op: string, error: unknown): unknown {
  if (error instanceof GitHubRateLimitError) return new SourceTrouble('wait', op, error.resetAt, error.status)
  if (error instanceof GitHubInstallationUnavailableError) return new SourceTrouble('connection_gone', op)
  // a token that GitHub does not know is not a right that is missing
  if (error instanceof GitHubAuthError) return new SourceTrouble(error.status === 401 ? 'away' : 'no_right', op, null, error.status)
  if (error instanceof GitHubTokenRefusedError) return new SourceTrouble('no_right', op)
  if (error instanceof GitHubNotFoundError) return new SourceTrouble('not_there', op, null, 404)
  if (error instanceof GitHubRequestError) return new SourceTrouble(error.retryable ? 'away' : 'odd_answer', op, null, error.status)
  return error
}

export function gitHubAlerts({ client, repository, granted, token, now }: GitHubScannerOptions): ScannerReader {
  const [owner, name] = repository.split('/') as [string, string]
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
  const readable = readableStreams(granted)
  /** Lists that this repository has not switched on. */
  const off = new Set<GitHubStream>()

  async function call(op: string, stream: GitHubStream, path: string, { level = 'read', ...more }: { level?: PermissionLevel; method?: 'PATCH'; query?: Record<string, string>; json?: unknown } = {}) {
    try {
      const auth = { kind: 'token' as const, token: await token({ [STREAMS[stream].right]: level, metadata: 'read' }) }
      return await client.request<unknown>({ endpoint: `security.${op}`, path: `${base}/${STREAMS[stream].path}${path}`, auth, ...more })
    } catch (error) {
      throw gitHubTrouble(op, error)
    }
  }

  /** When each tool looked at the default branch last; empty when that cannot be read. */
  let analysed: Promise<ReadonlyMap<string, string>> | null = null
  const analyses = (branch: string | null) => (analysed ??= (async () => {
    const last = new Map<string, string>()
    try {
      const auth = { kind: 'token' as const, token: await token({ security_events: 'read', metadata: 'read' }) }
      const { data } = await client.request<unknown>({ endpoint: 'security.analyses', path: `${base}/code-scanning/analyses`, auth, query: { per_page: String(PAGE), ...(branch ? { ref: `refs/heads/${branch}` } : {}) } })
      for (const one of Array.isArray(data) ? data : []) {
        const [tool, made] = [text(one, 'tool', 'name') ?? '', dateOf(one, 'created_at')?.toISOString()]
        if (made && made > (last.get(tool) ?? '')) last.set(tool, made)
      }
    } catch (error) {
      const trouble = gitHubTrouble('analyses', error)
      if (!(trouble instanceof SourceTrouble) || trouble.problem === 'wait' || trouble.problem === 'away') throw trouble
    }
    return last
  })())

  /** The page after this list: that of the next list that the App may read. */
  const after = (stream: GitHubStream): string | null => {
    const next = readable[readable.indexOf(stream) + 1]
    return next ? `${next}:` : null
  }

  async function open(project: Pick<ThereProject, 'branch'>, next: string | null): Promise<Page> {
    if (readable.length === 0) throw new SourceTrouble('no_right', 'alerts')
    const [stream, cursor] = next === null ? [readable[0]!, ''] : ([next.slice(0, next.indexOf(':')), next.slice(next.indexOf(':') + 1)] as [GitHubStream, string])
    let answer
    try {
      // the list of packages goes on by a cursor, the others by a number
      answer = await call(`${stream}_alerts`, stream, '', { query: { state: 'open', per_page: String(PAGE), ...(stream === 'secret' ? { hide_secret: 'true' } : {}), ...(cursor ? { [stream === 'package' ? 'after' : 'page']: cursor } : {}) } })
    } catch (error) {
      // 403 and 404: this repository has not switched it on
      if (cursor === '' && error instanceof SourceTrouble && (error.problem === 'no_right' || error.problem === 'not_there')) {
        const following = after(stream)
        off.add(stream)
        if (following === null && off.size === readable.length) throw new SourceTrouble('not_switched_on', error.op, null, error.status)
        return { entries: [], next: following }
      }
      throw error
    }
    const entries: ThereEntry[] = []
    for (const alert of Array.isArray(answer.data) ? answer.data : []) {
      const number = text(alert, 'number')
      if (!number) continue
      const url = text(alert, 'html_url')
      const finding = stream === 'code' ? codeFinding(alert) : stream === 'package' ? packageFinding(alert) : secretFinding(alert, await placeOf(number))
      const lookedAt = stream === 'code' ? ((await analyses(project.branch)).get(text(alert, 'tool', 'name') ?? '') ?? null) : stream === 'package' ? new Date(now() - SETTLES_MS).toISOString() : null
      entries.push({ key: `${stream}/${number}`, number: `#${number}`, url, finding: { ...finding, key: `${stream}/${number}`, url, lookedAt } })
    }
    const link = nextLink(answer.headers.get('link'))
    const further = link && new URL(link).searchParams.get(stream === 'package' ? 'after' : 'page')
    return { entries, next: further ? `${stream}:${further}` : after(stream) }
  }

  /** Where a secret stands; null when that cannot be read. */
  async function placeOf(number: string): Promise<unknown> {
    try {
      const { data } = await call('secret_places', 'secret', `/${encodeURIComponent(number)}/locations`, { query: { per_page: String(PAGE) } })
      return (Array.isArray(data) ? data : []).find((one) => text(one, 'type') === 'commit') ?? null
    } catch (error) {
      if (error instanceof SourceTrouble && error.problem === 'wait') throw error
      return null
    }
  }

  return {
    open,
    async look(_project, keys) {
      const found = new Map<string, ThereNow>()
      for (const key of keys) {
        const [stream, number] = key.split('/') as [GitHubStream, string]
        // what the App may not read any more is not closed because of that
        if (!readable.includes(stream)) continue
        try {
          const { data } = await call(`${stream}_alert`, stream, `/${encodeURIComponent(number)}`, stream === 'secret' ? { query: { hide_secret: 'true' } } : {})
          found.set(key, nowOf(stream, data))
        } catch (error) {
          if (!(error instanceof SourceTrouble) || !['no_right', 'not_there', 'not_switched_on'].includes(error.problem)) throw error
          // 404 for one of many: whether the entry is gone or the whole list was switched off, only the list knows
          if (error.problem === 'not_there' && (await isListThere(stream))) found.set(key, { state: 'gone', said: null, until: null })
        }
      }
      return found
    },
    async say(_project, key, { state, reason }) {
      const [stream, number] = key.split('/') as [GitHubStream, string]
      const { dismissed, comment, right } = STREAMS[stream]
      if (granted[right] !== 'write') throw new SourceTrouble('no_right', 'say')
      const json = state === 'open' ? { state: 'open' } : { ...dismissed[state], ...(reason ? { [comment]: [...reason].slice(0, COMMENT).join('') } : {}) }
      await call('say', stream, `/${encodeURIComponent(number)}`, { level: 'write', method: 'PATCH', json })
    },
  }

  async function isListThere(stream: GitHubStream): Promise<boolean> {
    try {
      await call(`${stream}_alerts`, stream, '', { query: { state: 'open', per_page: '1' } })
      return true
    } catch (error) {
      if (error instanceof SourceTrouble && (error.problem === 'no_right' || error.problem === 'not_there')) return false
      throw error
    }
  }
}

function nowOf(stream: GitHubStream, alert: unknown): ThereNow {
  const state = text(alert, 'state')
  if (state === 'open') return { state: 'open', said: null, until: null }
  const [reason, said] = stream === 'secret' ? [text(alert, 'resolution'), text(alert, 'resolution_comment')] : [text(alert, 'dismissed_reason'), text(alert, 'dismissed_comment')]
  // a key that was drawn back is worth nothing any more
  if (state === 'fixed' || state === 'auto_dismissed' || reason === 'revoked' || reason === 'pattern_deleted') return { state: 'fixed', said: null, until: null }
  return { state: ['false positive', 'used in tests', 'false_positive', 'used_in_tests', 'inaccurate', 'not_used'].includes(reason ?? '') ? 'not_a_problem' : 'accepted', said: said ?? reason, until: null }
}

function codeFinding(alert: unknown): IncomingFinding {
  const [rule, place] = [at(alert, 'rule'), at(alert, 'most_recent_instance')]
  const message = text(place, 'message', 'text')
  return {
    rule: text(rule, 'id'), severity: severityOf(text(rule, 'security_severity_level'), text(rule, 'severity')), confidence: 'likely', title: text(rule, 'description') ?? text(rule, 'name') ?? message ?? 'A weakness',
    description: [message, text(rule, 'full_description')].filter(Boolean).join('\n\n') || null, cwe: cwesOf(list(rule, 'tags').map(String)), path: text(place, 'location', 'path'),
    startLine: lineOf(place, 'location', 'start_line'), endLine: lineOf(place, 'location', 'end_line'),
  }
}

function secretFinding(alert: unknown, place: unknown): IncomingFinding {
  const kind = text(alert, 'secret_type_display_name') ?? text(alert, 'secret_type')
  return {
    kind: 'secret_in_code', rule: text(alert, 'secret_type'), severity: text(alert, 'validity') === 'active' ? 'critical' : 'high', confidence: text(alert, 'validity') === 'active' ? 'sure' : 'likely',
    title: kind ? `${kind} in the code` : 'A secret in the code', description: null, path: text(place, 'details', 'path'), startLine: lineOf(place, 'details', 'start_line'), endLine: lineOf(place, 'details', 'end_line'),
  }
}

function packageFinding(alert: unknown): IncomingFinding {
  const [advisory, weak] = [at(alert, 'security_advisory'), at(alert, 'security_vulnerability')]
  const name = text(weak, 'package', 'name') ?? text(alert, 'dependency', 'package', 'name') ?? 'package'
  // GitHub does not say which version is there, only which ones are weak
  const version = text(weak, 'vulnerable_version_range') ?? 'unknown'
  const fixed = text(weak, 'first_patched_version', 'identifier')
  const ids = [text(advisory, 'ghsa_id'), text(advisory, 'cve_id'), ...list(advisory, 'identifiers').map((one) => text(one, 'value'))]
  return {
    kind: 'vulnerable_dependency', rule: text(advisory, 'ghsa_id'), severity: severityOf(text(weak, 'severity'), text(advisory, 'severity')), confidence: 'likely', title: `${name}: ${text(advisory, 'summary') ?? 'a known weakness'}`,
    description: text(advisory, 'description'), cwe: cwesOf(list(advisory, 'cwes').map((one) => text(one, 'cwe_id'))), advisories: advisoriesOf(ids), path: text(alert, 'dependency', 'manifest_path'),
    dependency: { ecosystem: ecosystemOf(text(weak, 'package', 'ecosystem') ?? text(alert, 'dependency', 'package', 'ecosystem')), name, version, fixedIn: fixed ? smallestFix(null, [fixed]) : null },
  }
}
