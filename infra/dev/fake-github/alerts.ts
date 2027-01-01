/**
 * What GitHub itself found in a repository, and what a pipeline left there (SCN-3), as far as the platform asks for it. Read on 31 December 2026:
 * https://docs.github.com/en/rest/code-scanning/code-scanning, https://docs.github.com/en/rest/secret-scanning/secret-scanning,
 * https://docs.github.com/en/rest/dependabot/alerts and https://docs.github.com/en/rest/actions/artifacts.
 *
 * - `GET /repos/:owner/:repo/code-scanning/alerts(/:n)`, `/code-scanning/analyses`, `/secret-scanning/alerts(/:n)(/locations)`, `/dependabot/alerts(/:n)`, and
 *   `PATCH` of one alert. Each list wants its own right of the App ("Code scanning alerts", "Secret scanning alerts", "Dependabot alerts"): 403 without it. A list
 *   that is not switched on answers 403 or 404, as GitHub's own. The packages go on by a cursor (`after`), and a `page` is refused; the others by a page.
 * - A secret stands in the answer unless `hide_secret=true` is asked for.
 * - `GET /repos/:owner/:repo/actions/artifacts` (`name`) and `/actions/artifacts/:id/zip`: 302 to an address that holds for a minute and wants no key, 410 when it is
 *   over ("Actions" read).
 *
 * `POST /_dev/repos/:owner/:repo/alerts` (no auth) changes them: `{ code?: [{ rule, path, line, … }], secret?: [{ path, line }], package?: [{ name, range, fixedIn, … }],
 * off?: ["code"], analysed?: true, fixed?: { code: [1] }, artifact?: { name, files: { "a.sarif": "…" }, branch?, sha? }, permissions?: { security_events: "write" } }`.
 */
import { zipSync } from 'fflate'
import { paginate, type Bases } from './rest.ts'

type Stream = 'code' | 'secret' | 'package'
type Level = 'read' | 'write'
const RIGHTS: Record<Stream, string> = { code: 'security_events', secret: 'secret_scanning_alerts', package: 'vulnerability_alerts' }
const PATHS: Record<string, Stream> = { 'code-scanning': 'code', 'secret-scanning': 'secret', dependabot: 'package' }
const REASONS: Record<Stream, readonly string[]> = {
  code: ['false positive', "won't fix", 'used in tests', 'mitigated'], secret: ['false_positive', 'wont_fix', 'revoked', 'used_in_tests'],
  package: ['fix_started', 'inaccurate', 'no_bandwidth', 'not_used', 'tolerable_risk'],
}

export interface FakeAlert {
  number: number
  state: 'open' | 'dismissed' | 'fixed' | 'resolved' | 'auto_dismissed'
  reason: string | null
  comment: string | null
  /** What is particular to its list. */
  about: Record<string, unknown>
  createdAt: string
  /** Code: the branch on which it was seen. */
  branch: string
}
interface Artifact { id: number; name: string; zip: Uint8Array; branch: string; sha: string; expired: boolean; createdAt: string }
interface OfRepository {
  alerts: Record<Stream, FakeAlert[]>
  on: Record<Stream, boolean>
  analysedAt: string | null
  analyses: Array<{ id: number; tool: string; ref: string; sha: string; createdAt: string }>
  artifacts: Artifact[]
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } })
const said = (status: number, message: string, documentation = 'https://docs.github.com/rest') => json({ message, documentation_url: documentation }, status)
const word = (value: unknown, or = ''): string => (typeof value === 'string' && value ? value : or)

export class SecurityAlerts {
  private readonly of = new Map<string, OfRepository>()
  /** Addresses of results, until when they hold. */
  private readonly stores = new Map<string, { zip: Uint8Array; until: number }>()
  private last = 7_000
  /** How often somebody asked for secrets themselves. */
  secretsShown = 0

  constructor(private readonly now: () => number = Date.now) {}

  repository(fullName: string): OfRepository {
    const key = fullName.toLowerCase()
    let found = this.of.get(key)
    if (!found) this.of.set(key, (found = { alerts: { code: [], secret: [], package: [] }, on: { code: true, secret: true, package: true }, analysedAt: null, analyses: [], artifacts: [] }))
    return found
  }

  private at = () => new Date(this.now()).toISOString().replace(/\.\d{3}Z$/, 'Z')

  add(fullName: string, stream: Stream, about: Record<string, unknown>, branch = 'main'): FakeAlert {
    const of = this.repository(fullName)
    const alert: FakeAlert = { number: of.alerts[stream].length + 1, state: 'open', reason: null, comment: null, about, createdAt: this.at(), branch }
    of.alerts[stream].push(alert)
    return alert
  }
  /** Each tool looked at the branch now. */
  analysed(fullName: string, branch = 'main', sha = '0'.repeat(40), tools?: readonly string[]): void {
    const of = this.repository(fullName)
    for (const tool of tools ?? [...new Set(['CodeQL', ...of.alerts.code.map(({ about }) => word(about.tool, 'CodeQL'))])]) of.analyses.unshift({ id: ++this.last, tool, ref: `refs/heads/${branch}`, sha, createdAt: this.at() })
  }
  artifact(fullName: string, name: string, files: Record<string, string>, branch = 'main', sha = 'c'.repeat(40)): Artifact {
    const made: Artifact = { id: ++this.last, name, zip: zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))), branch, sha, expired: false, createdAt: this.at() }
    this.repository(fullName).artifacts.unshift(made)
    return made
  }

  /** Below `/_nexgile/stores/:key`: the packed files, without any key. */
  stored(key: string): Response {
    const found = this.stores.get(key)
    return !found || found.until < this.now() ? new Response('AuthenticationFailed', { status: 403 }) : new Response(new Uint8Array(found.zip), { headers: { 'content-type': 'application/zip' } })
  }

  /** The answer of one of the routes above, or null when it is none of them. `rights`: those of the App's token; null: a person who may do everything here. */
  async answer(req: Request, fullName: string, rest: readonly string[], rights: Readonly<Record<string, string>> | null, b: Bases): Promise<Response | null> {
    if (rest[0] === 'actions' && rest[1] === 'artifacts') return this.artifacts(req, fullName, rest.slice(2), rights, b)
    const stream = PATHS[rest[0] ?? '']
    if (!stream || !['alerts', 'analyses'].includes(rest[1] ?? '') || (rest[1] === 'analyses' && stream !== 'code')) return null
    const url = new URL(req.url)
    const need: Level = req.method === 'GET' ? 'read' : 'write'
    const has = rights === null ? 'write' : rights[RIGHTS[stream]]
    if (has !== 'write' && has !== need) return said(403, 'Resource not accessible by integration')
    const of = this.repository(fullName)
    if (!of.on[stream]) {
      return stream === 'code' ? said(403, 'Code Security must be enabled for this repository to use code scanning.') : stream === 'secret' ? said(404, 'Secret scanning is disabled on this repository.') : said(403, 'Dependabot alerts are disabled for this repository.')
    }
    if (rest[1] === 'analyses') {
      const ref = url.searchParams.get('ref')
      const { page, link } = paginate(of.analyses.filter((one) => !ref || one.ref === ref), url)
      if (of.analyses.length === 0) return said(404, 'no analysis found')
      return json(page.map((one) => ({ id: one.id, ref: one.ref, commit_sha: one.sha, analysis_key: 'scan', category: 'scan', error: '', warning: '', created_at: one.createdAt, results_count: of.alerts.code.length, rules_count: 1, url: `${b.api}/repos/${fullName}/code-scanning/analyses/${one.id}`, tool: { name: one.tool, guid: null, version: '1.0' }, deletable: true })), 200, link ? { link } : {})
    }
    const all = of.alerts[stream]
    if (stream === 'secret' && req.method === 'GET' && rest[3] !== 'locations' && url.searchParams.get('hide_secret') !== 'true') this.secretsShown++
    if (rest.length === 2 && req.method === 'GET') return this.listed(url, fullName, stream, all, b)
    const alert = all.find(({ number }) => String(number) === rest[2])
    if (!alert) return said(404, 'Not Found')
    if (rest[3] === 'locations' && stream === 'secret' && req.method === 'GET') {
      const { path, line } = alert.about
      return json([{ type: 'commit', details: { path, start_line: line, end_line: line, start_column: 1, end_column: 40, blob_sha: 'b'.repeat(40), commit_sha: 'c'.repeat(40) } }])
    }
    if (rest.length !== 3) return null
    if (req.method === 'GET') return json(alertJson(fullName, stream, alert, b, url.searchParams.get('hide_secret') === 'true'))
    if (req.method !== 'PATCH') return null
    return this.changed(alert, stream, await req.json().catch(() => null)) ?? json(alertJson(fullName, stream, alert, b, true))
  }

  private listed(url: URL, fullName: string, stream: Stream, all: readonly FakeAlert[], b: Bases): Response {
    const q = url.searchParams
    const states = q.get('state')?.split(',')
    const wanted = all.filter((one) => !states || states.includes(one.state)).toSorted((x, y) => y.number - x.number)
    const shown = (some: readonly FakeAlert[]) => some.map((one) => alertJson(fullName, stream, one, b, q.get('hide_secret') === 'true'))
    if (stream !== 'package') {
      const { page, link } = paginate(wanted, url)
      return json(shown(page), 200, link ? { link } : {})
    }
    if (q.has('page')) return said(400, 'Pagination using the `page` parameter is not supported.', 'https://docs.github.com/rest/dependabot/alerts#list-dependabot-alerts-for-a-repository')
    const most = Math.min(100, Number(q.get('per_page') ?? 30) || 30)
    const after = q.get('after')
    const from = after ? wanted.findIndex(({ number }) => number < Number(Buffer.from(after, 'base64url').toString())) : 0
    const page = from < 0 ? [] : wanted.slice(from, from + most)
    const next = new URL(url)
    next.searchParams.set('after', Buffer.from(String(page.at(-1)?.number)).toString('base64url'))
    return json(shown(page), 200, from >= 0 && from + most < wanted.length ? { link: `<${next}>; rel="next"` } : {})
  }

  /** Changes an alert as somebody said, or why not. */
  private changed(alert: FakeAlert, stream: Stream, body: unknown): Response | null {
    const { state, dismissed_reason, dismissed_comment, resolution, resolution_comment } = (body ?? {}) as Record<string, unknown>
    const closed = stream === 'secret' ? 'resolved' : 'dismissed'
    if (state !== 'open' && state !== closed) return said(stream === 'package' ? 422 : 400, `Invalid request. "state" is not a member of ["open", "${closed}"].`)
    if (alert.state === 'fixed') return said(stream === 'package' ? 409 : 400, 'Alert is fixed and cannot be changed.')
    if (state === 'open') {
      Object.assign(alert, { state: 'open', reason: null, comment: null })
      return null
    }
    const [reason, comment] = stream === 'secret' ? [resolution, resolution_comment] : [dismissed_reason, dismissed_comment]
    if (typeof reason !== 'string' || !REASONS[stream].includes(reason)) return said(422, `${stream === 'secret' ? 'resolution' : 'dismissed_reason'} is missing or not one of ${REASONS[stream].join(', ')}.`)
    if (stream !== 'secret' && typeof comment === 'string' && [...comment].length > 280) return said(422, 'dismissed_comment is too long (maximum is 280 characters).')
    Object.assign(alert, { state: closed, reason, comment: typeof comment === 'string' ? comment : null })
    return null
  }

  private artifacts(req: Request, fullName: string, rest: readonly string[], rights: Readonly<Record<string, string>> | null, b: Bases): Response | null {
    if (req.method !== 'GET') return null
    if (rights !== null && !rights.actions) return said(403, 'Resource not accessible by integration')
    const all = this.repository(fullName).artifacts
    const base = `${b.api}/repos/${fullName}/actions/artifacts`
    if (rest.length === 0) {
      const url = new URL(req.url)
      const wanted = all.filter(({ name }) => !url.searchParams.has('name') || name === url.searchParams.get('name'))
      const { page, link } = paginate(wanted, url)
      return json({
        total_count: wanted.length,
        artifacts: page.map((a) => ({
          id: a.id, node_id: `A_fake${a.id}`, name: a.name, size_in_bytes: a.zip.byteLength, url: `${base}/${a.id}`, archive_download_url: `${base}/${a.id}/zip`, expired: a.expired, created_at: a.createdAt, updated_at: a.createdAt, expires_at: a.createdAt,
          workflow_run: { id: a.id, repository_id: 1, head_repository_id: 1, head_branch: a.branch, head_sha: a.sha },
        })),
      }, 200, link ? { link } : {})
    }
    const one = all.find(({ id }) => String(id) === rest[0])
    if (!one || rest[1] !== 'zip' || rest.length !== 2) return said(404, 'Not Found')
    if (one.expired) return said(410, 'Artifact has expired')
    const key = crypto.randomUUID()
    this.stores.set(key, { zip: one.zip, until: this.now() + 60_000 })
    return new Response(null, { status: 302, headers: { location: `${b.api}/_nexgile/stores/${key}` } })
  }

  /** `POST /_dev/repos/:owner/:repo/alerts`, without `permissions`, which the server looks after. */
  dev(fullName: string, body: Record<string, unknown>, sha?: string): Response {
    const of = this.repository(fullName)
    for (const stream of ['code', 'secret', 'package'] as const) {
      for (const about of Array.isArray(body[stream]) ? (body[stream] as Array<Record<string, unknown>>) : []) this.add(fullName, stream, about, word(about.branch, 'main'))
      for (const number of ((body.fixed as Partial<Record<Stream, number[]>> | undefined)?.[stream] ?? [])) {
        const alert = of.alerts[stream].find((one) => one.number === number)
        if (alert) alert.state = 'fixed'
      }
      if (Array.isArray(body.off)) of.on[stream] = !body.off.includes(stream)
    }
    if (body.analysed === true || body.code) this.analysed(fullName, 'main', sha)
    const artifact = body.artifact as { name?: string; files?: Record<string, string>; branch?: string; sha?: string } | undefined
    if (artifact?.name && artifact.files) this.artifact(fullName, artifact.name, artifact.files, artifact.branch, artifact.sha ?? sha)
    return json({ repository: fullName, alerts: Object.fromEntries(Object.entries(of.alerts).map(([stream, all]) => [stream, all.map(({ number, state, reason, comment }) => ({ number, state, reason, comment }))])), on: of.on })
  }
}

function alertJson(fullName: string, stream: Stream, alert: FakeAlert, b: Bases, hidesSecret: boolean): Record<string, unknown> {
  const a = alert.about
  const closedAt = alert.state === 'open' ? null : alert.createdAt
  const page = { code: 'code-scanning', secret: 'secret-scanning', package: 'dependabot' }[stream]
  const shared = { number: alert.number, state: alert.state, created_at: alert.createdAt, updated_at: alert.createdAt, url: `${b.api}/repos/${fullName}/${page}/alerts/${alert.number}`, html_url: `${b.web}/${fullName}/security/${page}/${alert.number}` }
  if (stream === 'secret') {
    return {
      ...shared, resolution: alert.reason, resolution_comment: alert.comment, resolved_at: closedAt, resolved_by: null, secret_type: word(a.type, 'made_up_service_token'), secret_type_display_name: word(a.label, 'Made-up Service Token'),
      validity: word(a.validity, 'unknown'), publicly_leaked: false, push_protection_bypassed: false, ...(hidesSecret ? {} : { secret: `mus_${'made-up'.repeat(4)}${alert.number}` }),
    }
  }
  const dismissed = { dismissed_at: alert.state === 'dismissed' ? closedAt : null, dismissed_by: null, dismissed_reason: alert.reason, dismissed_comment: alert.comment, fixed_at: alert.state === 'fixed' ? closedAt : null }
  if (stream === 'code') {
    const rule = word(a.rule, 'js/sql-injection')
    return {
      ...shared, ...dismissed, instances_url: `${shared.url}/instances`,
      rule: { id: rule, name: rule, severity: word(a.severity, 'error'), security_severity_level: word(a.level, 'high'), description: word(a.title, 'Database query built from user-controlled sources'), full_description: word(a.description, 'A person can change the query.'), tags: ['security', ...(Array.isArray(a.cwe) ? a.cwe : [89]).map((n) => `external/cwe/cwe-${String(n).padStart(3, '0')}`)], help: '', help_uri: '' },
      tool: { name: word(a.tool, 'CodeQL'), guid: null, version: '2.24.0' },
      most_recent_instance: {
        ref: `refs/heads/${alert.branch}`, analysis_key: 'scan', environment: '{}', category: 'scan', state: alert.state, commit_sha: 'c'.repeat(40), message: { text: word(a.message, 'This query depends on a value that a person gives.') },
        location: { path: word(a.path, 'src/search.ts'), start_line: Number(a.line ?? 1), end_line: Number(a.endLine ?? a.line ?? 1), start_column: 1, end_column: 80 }, classifications: [],
      },
    }
  }
  const [name, ecosystem] = [word(a.name, 'lodash'), word(a.ecosystem, 'npm')]
  const id = `${fullName}:${alert.number}`
  const ghsa = word(a.ghsa, `GHSA-${Bun.hash(id).toString(36).padStart(12, 'x').slice(0, 12).replace(/(.{4})(.{4})(.{4})/, '$1-$2-$3')}`)
  return {
    ...shared, ...dismissed, auto_dismissed_at: null,
    dependency: { package: { ecosystem, name }, manifest_path: word(a.path, 'package-lock.json'), scope: 'runtime', relationship: 'direct' },
    security_advisory: {
      ghsa_id: ghsa, cve_id: a.cve ?? null, summary: word(a.title, `A weakness in ${name}`), description: word(a.description, 'Made up.'), severity: word(a.severity, 'high'), cvss: { vector_string: null, score: 0 }, cwes: [{ cwe_id: 'CWE-1321', name: 'Prototype pollution' }],
      identifiers: [{ type: 'GHSA', value: ghsa }, ...(a.cve ? [{ type: 'CVE', value: a.cve }] : [])], references: [], published_at: alert.createdAt, updated_at: alert.createdAt, withdrawn_at: null,
    },
    security_vulnerability: { package: { ecosystem, name }, severity: word(a.severity, 'high'), vulnerable_version_range: word(a.range, '< 4.17.21'), first_patched_version: a.fixedIn === null ? null : { identifier: word(a.fixedIn, '4.17.21') } },
  }
}
