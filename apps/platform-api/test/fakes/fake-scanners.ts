/**
 * A SonarQube and a Snyk for tests and the local stack (SCN-3): the calls that Nexgile makes, answered as the products document them, read on 31 December 2026.
 *
 * SonarQube (https://sonarcloud.io/api/webservices/list, and https://docs.sonarsource.com/sonarqube-server/latest/extension-guide/web-api):
 * `components/search`, `project_branches/list`, `alm_settings/get_binding`, `navigation/component`, `project_analyses/search`, `issues/search`, `issues/do_transition`,
 * `issues/add_comment`, `hotspots/search`, `hotspots/show`, `hotspots/change_status`, `rules/show`.
 *
 * Snyk (https://api.snyk.io/rest/openapi/2024-10-15, https://docs.snyk.io/snyk-api/reference/ignores-v1): `projects`, `projects/{id}`, `issues`, `issues/{id}`, `policies`,
 * and the ignores of a project of the older interface.
 *
 * Both are strict: a parameter that the product does not know, one that it wants and does not get, and a step that an entry cannot take are refused with the
 * status and the body that the product gives. Nothing here calls anything.
 */
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

type Json = Record<string, unknown>
const page = <T>(rows: readonly T[], p: number, ps: number): T[] => rows.slice((p - 1) * ps, p * ps)

// ── SonarQube ───────────────────────────────────────────────────────────────

export interface SonarIssue {
  key: string
  rule: string
  message: string
  file: string
  line: number
  severity: 'BLOCKER' | 'CRITICAL' | 'MAJOR' | 'MINOR' | 'INFO'
  status: 'OPEN' | 'CONFIRMED' | 'REOPENED' | 'RESOLVED' | 'CLOSED'
  resolution: 'FIXED' | 'REMOVED' | 'WONTFIX' | 'FALSE-POSITIVE' | null
  comments: string[]
}
export interface SonarHotspot {
  key: string
  rule: string
  /** What it is about, as `hotspots/search` calls it: `sql-injection`, `weak-cryptography`, `insecure-conf`, … */
  category: string
  message: string
  file: string
  line: number
  probability: 'HIGH' | 'MEDIUM' | 'LOW'
  status: 'TO_REVIEW' | 'REVIEWED'
  resolution: 'SAFE' | 'FIXED' | 'ACKNOWLEDGED' | null
  comments: string[]
}
export interface SonarProject {
  key: string
  name: string
  branch: string
  /** The repository that it is bound to. */
  url: string | null
  analysed: number
  issues: SonarIssue[]
  hotspots: SonarHotspot[]
}
export interface FakeSonar extends SourceFake {
  token(value: string, may?: { administer?: boolean; sees?: readonly string[] }): void
  revoke(value: string): void
  rule(key: string, name: string, cwe: readonly number[]): void
  project(key: string, of?: Partial<Omit<SonarProject, 'key' | 'issues' | 'hotspots'>>): SonarProject
  issue(project: string, of?: Partial<SonarIssue>): SonarIssue
  hotspot(project: string, of?: Partial<SonarHotspot>): SonarHotspot
  /** The next answers name the rows in another order each time, as the product may. */
  shuffles: boolean
  readonly projects: ReadonlyMap<string, SonarProject>
}

/** `2026-12-11T17:12:45+0100`, as the product writes a date. */
const sonarDate = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}+0000`
const SONAR: Readonly<Record<string, { method: 'GET' | 'POST'; knows: readonly string[]; needs: readonly string[] }>> = {
  'components/search': { method: 'GET', knows: ['ps', 'p', 'q', 'qualifiers', 'organization'], needs: [] },
  'project_branches/list': { method: 'GET', knows: ['project', 'branchIds'], needs: ['project'] },
  'alm_settings/get_binding': { method: 'GET', knows: ['project'], needs: ['project'] },
  'navigation/component': { method: 'GET', knows: ['component', 'branch', 'pullRequest'], needs: ['component'] },
  'project_analyses/search': { method: 'GET', knows: ['project', 'branch', 'category', 'from', 'to', 'p', 'ps', 'pullRequest'], needs: ['project'] },
  'issues/search': { method: 'GET', knows: ['componentKeys', 'components', 'projects', 'types', 'resolved', 'issues', 'ps', 'p', 's', 'asc', 'additionalFields', 'branch', 'organization', 'impactSoftwareQualities', 'issueStatuses', 'resolutions', 'statuses'], needs: [] },
  'issues/do_transition': { method: 'POST', knows: ['issue', 'transition', 'comment'], needs: ['issue', 'transition'] },
  'issues/add_comment': { method: 'POST', knows: ['issue', 'text'], needs: ['issue', 'text'] },
  'hotspots/search': { method: 'GET', knows: ['projectKey', 'project', 'status', 'resolution', 'ps', 'p', 'branch', 'hotspots'], needs: [] },
  'hotspots/show': { method: 'GET', knows: ['hotspot'], needs: ['hotspot'] },
  'hotspots/change_status': { method: 'POST', knows: ['hotspot', 'status', 'resolution', 'comment'], needs: ['hotspot', 'status'] },
  'rules/show': { method: 'GET', knows: ['key', 'organization', 'actives'], needs: ['key'] },
}
const MOST_ROWS = 10_000

export function createFakeSonar({ host, organization = null, now = Date.now }: { host: string; /** The key of the organisation: this is the cloud. */ organization?: string | null; now?: () => number }): FakeSonar {
  const tokens = new Map<string, { administer: boolean; sees: ReadonlySet<string> | null }>()
  const rules = new Map<string, { name: string; cwe: readonly number[] }>()
  const projects = new Map<string, SonarProject>()
  let [n, turn] = [0, 0]
  const refuse = (status: number, msg: string): SourceAnswer => ({ status, body: { errors: [{ msg }] } })
  const of = (key: string) => {
    const project = projects.get(key)
    if (!project) throw new Error(`no project ${key}`)
    return project
  }
  const issueJson = (project: SonarProject, one: SonarIssue): Json => ({
    key: one.key, rule: one.rule, severity: one.severity, component: `${project.key}:${one.file}`, project: project.key, line: one.line, textRange: { startLine: one.line, endLine: one.line, startOffset: 0, endOffset: 10 }, flows: [],
    status: one.status, ...(one.resolution ? { resolution: one.resolution } : {}), issueStatus: one.resolution === 'WONTFIX' ? 'ACCEPTED' : one.resolution === 'FALSE-POSITIVE' ? 'FALSE_POSITIVE' : one.resolution ? 'FIXED' : one.status === 'CONFIRMED' ? 'CONFIRMED' : 'OPEN',
    message: one.message, tags: ['cwe'], type: 'VULNERABILITY', impacts: [{ softwareQuality: 'SECURITY', severity: { BLOCKER: 'BLOCKER', CRITICAL: 'HIGH', MAJOR: 'MEDIUM', MINOR: 'LOW', INFO: 'INFO' }[one.severity] }],
    ...(one.comments.length > 0 ? { comments: one.comments.map((markdown, i) => ({ key: `c${i}`, login: 'mia', htmlText: markdown, markdown, updatable: false })) } : {}),
  })
  const componentsOf = (project: SonarProject, files: readonly string[]) => [...new Set(files)].map((file) => ({ key: `${project.key}:${file}`, enabled: true, qualifier: 'FIL', name: file.split('/').at(-1), longName: file, path: file }))

  function answer(what: string, q: URLSearchParams, may: { administer: boolean; sees: ReadonlySet<string> | null }): SourceAnswer {
    const [p, ps] = [Number(q.get('p') ?? 1), Number(q.get('ps') ?? 100)]
    if (!Number.isInteger(ps) || ps < 0 || ps > 500) return refuse(400, `'ps' value (${ps}) must be less than 500`)
    if (organization && ['components/search'].includes(what) && q.get('organization') !== organization) return refuse(404, `No organization with key '${q.get('organization') ?? ''}'`)
    if (organization && q.has('organization') && q.get('organization') !== organization) return refuse(404, `No organization for key '${q.get('organization')}'`)
    const seen = (project: SonarProject | undefined): project is SonarProject => project !== undefined && (may.sees === null || may.sees.has(project.key))
    const paging = (total: number) => ({ pageIndex: p, pageSize: ps, total })
    const issueOf = (key: string | null) => { for (const project of projects.values()) for (const one of project.issues) if (one.key === key && seen(project)) return { project, one }; return null }
    const spotOf = (key: string | null) => { for (const project of projects.values()) for (const one of project.hotspots) if (one.key === key && seen(project)) return { project, one }; return null }
    switch (what) {
      case 'components/search': {
        if (!organization && !q.has('qualifiers')) return refuse(400, "The 'qualifiers' parameter is missing")
        const rows = [...projects.values()].filter(seen).sort((a, b) => a.name.localeCompare(b.name))
        return { status: 200, body: { paging: paging(rows.length), components: page(rows, p, ps).map(({ key, name }) => ({ organization: organization ?? 'default-organization', key, qualifier: 'TRK', name, project: key })) } }
      }
      case 'project_branches/list':
      case 'project_analyses/search':
      case 'alm_settings/get_binding':
      case 'navigation/component': {
        const key = q.get('project') ?? q.get('component')!
        const project = projects.get(key)
        if (!seen(project)) return refuse(404, `Project '${key}' not found`)
        if (what === 'project_branches/list') return { status: 200, body: { branches: [{ name: project.branch, isMain: true, type: 'LONG' }, { name: 'feature/other', isMain: false, type: 'SHORT' }] } }
        if (what === 'project_analyses/search') return { status: 200, body: { paging: paging(1), analyses: page([{ key: `a-${project.analysed}`, date: sonarDate(project.analysed), events: [] }], p, ps) } }
        if (what === 'navigation/component') return { status: 200, body: { key, name: project.name, ...(project.url ? { alm: { key: 'github', url: project.url } } : {}) } }
        if (!may.administer) return refuse(403, 'Insufficient privileges')
        return project.url ? { status: 200, body: { key: 'github', alm: 'github', repository: project.url.replace(/^https?:\/\/[^/]+\//, ''), url: 'https://api.github.com', monorepo: false } } : refuse(404, `Project '${key}' is not bound to any DevOps Platform`)
      }
      case 'issues/search': {
        const named = q.get('issues')?.split(',') ?? null
        const keys = (q.get('componentKeys') ?? q.get('components') ?? q.get('projects'))?.split(',') ?? null
        if (named && named.length > 500) return refuse(400, "'issues' can contains only 500 values")
        const rows = [...projects.values()].filter((project) => seen(project) && (keys === null || keys.includes(project.key))).flatMap((project) => project.issues.map((one) => ({ project, one })))
          .filter(({ one }) => (named === null || named.includes(one.key)) && (q.get('resolved') !== 'false' || one.resolution === null) && (q.get('resolved') !== 'true' || one.resolution !== null))
        if (fake.shuffles && rows.length > 0) rows.push(...rows.splice(0, ++turn % rows.length))
        if (p * ps > MOST_ROWS) return refuse(400, `Can return only the first ${MOST_ROWS} results. ${p * ps}th result asked.`)
        const now = page(rows, p, ps)
        const comments = q.get('additionalFields')?.split(',').some((one) => one === 'comments' || one === '_all')
        return {
          status: 200,
          body: { total: rows.length, p, ps, paging: paging(rows.length), issues: now.map(({ project, one }) => { const { comments: said, ...rest } = issueJson(project, one); return comments && said ? { ...rest, comments: said } : rest }), components: now.flatMap(({ project, one }) => componentsOf(project, [one.file])) },
        }
      }
      case 'issues/add_comment':
      case 'issues/do_transition': {
        const found = issueOf(q.get('issue'))
        if (!found) return refuse(404, `Issue with key '${q.get('issue')}' does not exist`)
        const { project, one } = found
        if (what === 'issues/add_comment') one.comments.push(q.get('text')!)
        else {
          const step = q.get('transition')!
          const isOpen = one.resolution === null
          const to = ({ accept: ['WONTFIX', isOpen], wontfix: ['WONTFIX', isOpen], falsepositive: ['FALSE-POSITIVE', isOpen], reopen: [null, !isOpen && one.status !== 'CLOSED'], confirm: [null, isOpen], unconfirm: [null, isOpen] } as const)[step as 'accept']
          if (!to) return refuse(400, `Value of parameter 'transition' (${step}) must be one of: [confirm, unconfirm, reopen, resolve, falsepositive, wontfix, accept]`)
          if (!to[1]) return refuse(400, `The transition ${step} is not possible with state ${one.status}`)
          if (!may.administer && step !== 'confirm') return refuse(403, 'Insufficient privileges')
          one.resolution = to[0]
          one.status = to[0] ? 'RESOLVED' : 'REOPENED'
        }
        return { status: 200, body: { issue: issueJson(project, one), components: componentsOf(project, [one.file]), rules: [], users: [] } }
      }
      case 'hotspots/search': {
        const key = q.get('projectKey') ?? q.get('project')
        if (!key && !q.has('hotspots')) return refuse(400, "A value must be provided for either parameter 'project' or parameter 'hotspots'")
        const project = projects.get(key ?? '')
        if (!seen(project)) return refuse(404, `Project '${key}' not found`)
        const rows = project.hotspots.filter((one) => !q.has('status') || one.status === q.get('status'))
        const now = page(rows, p, ps)
        return {
          status: 200,
          body: {
            paging: paging(rows.length), components: componentsOf(project, now.map(({ file }) => file)),
            hotspots: now.map((one) => ({ key: one.key, component: `${project.key}:${one.file}`, project: project.key, securityCategory: one.category, vulnerabilityProbability: one.probability, status: one.status, ...(one.resolution ? { resolution: one.resolution } : {}), line: one.line, message: one.message, ruleKey: one.rule, textRange: { startLine: one.line, endLine: one.line, startOffset: 0, endOffset: 4 }, flows: [] })),
          },
        }
      }
      case 'hotspots/show': {
        const found = spotOf(q.get('hotspot'))
        if (!found) return refuse(404, `Hotspot '${q.get('hotspot')}' does not exist`)
        const { project, one } = found
        return { status: 200, body: { key: one.key, component: { key: `${project.key}:${one.file}`, path: one.file }, project: { key: project.key }, rule: { key: one.rule, vulnerabilityProbability: one.probability }, status: one.status, ...(one.resolution ? { resolution: one.resolution } : {}), line: one.line, message: one.message, comment: one.comments.map((markdown, i) => ({ key: `h${i}`, login: 'mia', markdown })), changelog: [], users: [] } }
      }
      case 'hotspots/change_status': {
        const found = spotOf(q.get('hotspot'))
        if (!found) return refuse(404, `Hotspot '${q.get('hotspot')}' does not exist`)
        if (!may.administer) return refuse(403, 'Insufficient privileges')
        const [status, resolution] = [q.get('status'), q.get('resolution')]
        if (status === 'REVIEWED' && !['FIXED', 'SAFE', 'ACKNOWLEDGED'].includes(resolution ?? '')) return refuse(400, "Argument 'REVIEWED' of parameter 'status' needs a resolution")
        if (status === 'TO_REVIEW' && resolution) return refuse(400, "Parameter 'resolution' must not be specified when Parameter 'status' has value 'TO_REVIEW'")
        if (status !== 'REVIEWED' && status !== 'TO_REVIEW') return refuse(400, `Value of parameter 'status' (${status}) must be one of: [TO_REVIEW, REVIEWED]`)
        found.one.status = status
        found.one.resolution = resolution as SonarHotspot['resolution']
        if (q.has('comment')) found.one.comments.push(q.get('comment')!)
        return { status: 204 }
      }
      default: {
        const rule = rules.get(q.get('key')!)
        if (!rule) return refuse(404, `Rule not found: ${q.get('key')}`)
        return { status: 200, body: { rule: { key: q.get('key'), repo: 'x', name: rule.name, severity: 'MAJOR', status: 'READY', htmlDesc: `<p>${rule.name}</p><ul>${rule.cwe.map((id) => `<li>CWE - <a>CWE-${id}</a></li>`).join('')}</ul>`, sysTags: ['cwe'], tags: [], type: 'VULNERABILITY' }, actives: [] } }
      }
    }
  }

  const fake: FakeSonar = {
    shuffles: false,
    projects,
    token: (value, may = {}) => void tokens.set(value, { administer: may.administer ?? false, sees: may.sees ? new Set(may.sees) : null }),
    revoke: (value) => void tokens.delete(value),
    rule: (key, name, cwe) => void rules.set(key, { name, cwe }),
    project(key, more = {}) {
      const made: SonarProject = { key, name: more.name ?? key, branch: more.branch ?? 'main', url: more.url ?? null, analysed: more.analysed ?? now(), issues: [], hotspots: [] }
      projects.set(key, made)
      return made
    },
    issue(project, more = {}) {
      const made: SonarIssue = { key: `AY-${String(++n).padStart(6, '0')}`, rule: 'typescript:S2077', message: 'Make sure that this query is safe.', file: 'src/index.ts', line: 1, severity: 'MAJOR', status: 'OPEN', resolution: null, comments: [], ...more }
      of(project).issues.push(made)
      return made
    },
    hotspot(project, more = {}) {
      const made: SonarHotspot = { key: `AH-${String(++n).padStart(6, '0')}`, rule: 'typescript:S4790', category: 'weak-cryptography', message: 'Make sure this weak hash is not used for something secret.', file: 'src/index.ts', line: 1, probability: 'LOW', status: 'TO_REVIEW', resolution: null, comments: [], ...more }
      of(project).hotspots.push(made)
      return made
    },
    answersFor: (asked) => asked === host,
    failure: (status) => (status === 401 ? { status, body: '' } : refuse(status, status === 403 ? 'Insufficient privileges' : 'An error has occurred. Please contact your administrator')),
    handle({ method, url, headers, body }) {
      const what = url.pathname.replace(/^\/api\//, '')
      const known = SONAR[what]
      if (!url.pathname.startsWith('/api/') || !known) return refuse(404, `Unknown url : ${url.pathname}`)
      const token = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1]
      const may = tokens.get(token ?? '')
      if (!may) return { status: 401, body: '' }
      if (method !== known.method) return { status: 405, headers: { allow: known.method }, body: { errors: [{ msg: `HTTP method ${known.method} is required` }] } }
      const q = method === 'POST' ? new URLSearchParams(new TextDecoder().decode(body)) : url.searchParams
      const strange = [...q.keys()].find((one) => !known.knows.includes(one))
      if (strange) throw new Error(`SonarQube has no parameter ${strange} of api/${what}`)
      const missing = known.needs.find((one) => !q.get(one))
      if (missing) return refuse(400, `The '${missing}' parameter is missing`)
      return answer(what, q, may)
    },
  }
  return fake
}

// ── Snyk ────────────────────────────────────────────────────────────────────

export interface SnykIssue {
  id: string
  /** `SNYK-JS-LODASH-1040724`, or the rule of the code. */
  key: string
  type: 'package_vulnerability' | 'code' | 'license'
  title: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  status: 'open' | 'resolved'
  cwe: number[]
  problems: string[]
  dependency?: { name: string; version: string; fixedIn: string | null }
  at?: { file: string; line: number }
  /** The weak function is called. */
  isReached: boolean
  ignore: { type: 'not-vulnerable' | 'wont-fix' | 'temporary-ignore'; reason: string; expires: string | null; policy: string | null } | null
}
export interface SnykProject {
  id: string
  org: string
  name: string
  repository: string
  file: string
  branch: string
  tested: number
  issues: SnykIssue[]
}
export interface FakeSnyk extends SourceFake {
  token(value: string, may: { orgs: readonly string[]; write?: boolean }): void
  /** The organisation keeps ignores of the code by what it is, and not by the project. */
  consistentIgnores: boolean
  project(org: string, repository: string, file: string, of?: Partial<Pick<SnykProject, 'branch' | 'tested' | 'name'>>): SnykProject
  issue(project: string, of: Partial<SnykIssue>): SnykIssue
  readonly projects: ReadonlyMap<string, SnykProject>
}

const SNYK_PAGE = 100
export function createFakeSnyk({ hosts = ['api.snyk.io', 'api.eu.snyk.io'], now = Date.now }: { hosts?: readonly string[]; now?: () => number } = {}): FakeSnyk {
  const tokens = new Map<string, { orgs: ReadonlySet<string>; write: boolean }>()
  const projects = new Map<string, SnykProject>()
  const refuse = (status: number, detail: string): SourceAnswer => ({ status, headers: { 'content-type': 'application/vnd.api+json' }, body: { jsonapi: { version: '1.0' }, errors: [{ id: crypto.randomUUID(), status: String(status), detail, title: detail }] } })
  const data = (body: Json, status = 200): SourceAnswer => ({ status, headers: { 'content-type': 'application/vnd.api+json' }, body: { jsonapi: { version: '1.0' }, ...body } })

  const projectJson = (one: SnykProject, expand: boolean): Json => ({
    type: 'project', id: one.id, attributes: { name: one.name, type: one.file.endsWith('.json') ? 'npm' : 'sast', target_file: one.file, target_reference: one.branch, origin: 'github', created: new Date(one.tested).toISOString(), status: 'active', read_only: false, settings: {} },
    relationships: { target: { data: { type: 'target', id: `t-${one.id}`, ...(expand ? { attributes: { display_name: one.repository.replace(/^https?:\/\/[^/]+\//, ''), url: one.repository } } : {}) } } },
  })
  const issueJson = (project: SnykProject, one: SnykIssue): Json => ({
    id: one.id, type: 'issue',
    attributes: {
      key: one.key, ...(one.type === 'code' ? { key_asset: `asset-${one.id}` } : {}), title: one.title, type: one.type, created_at: new Date(project.tested).toISOString(), updated_at: new Date(project.tested).toISOString(), status: one.status, ignored: one.ignore !== null,
      effective_severity_level: one.severity, classes: one.cwe.map((id) => ({ id: `CWE-${id}`, source: 'CWE', type: 'weakness' })), problems: [one.key, ...one.problems].map((id) => ({ id, source: id.startsWith('SNYK') ? 'SNYK' : 'NVD', type: 'vulnerability' })),
      coordinates: [{
        is_upgradeable: Boolean(one.dependency?.fixedIn), is_fixable_snyk: false, ...(one.type === 'package_vulnerability' ? { reachability: one.isReached ? 'function' : 'no-info' } : {}),
        representations: one.dependency ? [{ dependency: { package_name: one.dependency.name, package_version: one.dependency.version } }] : [{ sourceLocation: { file: one.at!.file, commit_id: 'c', region: { start: { line: one.at!.line, column: 1 }, end: { line: one.at!.line, column: 20 } } } }],
        ...(one.dependency?.fixedIn ? { remedies: [{ type: 'indeterminate', description: `Upgrade the package version to ${one.dependency.fixedIn} to fix this vulnerability`, details: { upgrade_package: one.dependency.fixedIn } }] } : {}),
      }],
    },
    relationships: { organization: { data: { id: project.org, type: 'organization' } }, scan_item: { data: { id: project.id, type: 'project' } }, ...(one.ignore?.policy ? { ignore: { data: { id: one.ignore.policy, type: 'ignore' } } } : {}) },
  })
  /** Issues and the place after which a page begins. */
  function paged(rows: readonly Json[], q: URLSearchParams, path: string): SourceAnswer {
    const limit = Number(q.get('limit') ?? 10)
    if (!Number.isInteger(limit) || limit < 10 || limit > SNYK_PAGE || limit % 10 !== 0) return refuse(400, `limit must be a multiple of 10 between 10 and ${SNYK_PAGE}`)
    const after = q.get('starting_after')
    const from = after ? rows.findIndex((row) => row.id === Buffer.from(after, 'base64url').toString()) + 1 : 0
    const now = rows.slice(from, from + limit)
    const next = new URLSearchParams(q)
    if (from + limit < rows.length) next.set('starting_after', Buffer.from(String(now.at(-1)!.id)).toString('base64url'))
    return data({ data: now, links: from + limit < rows.length ? { next: `${path}?${next}` } : {} })
  }

  const fake: FakeSnyk = {
    consistentIgnores: true,
    projects,
    token: (value, may) => void tokens.set(value, { orgs: new Set(may.orgs), write: may.write ?? false }),
    project(org, repository, file, more = {}) {
      const made: SnykProject = { id: crypto.randomUUID(), org, repository, file, branch: more.branch ?? 'main', tested: more.tested ?? now(), name: more.name ?? `${repository.replace(/^https?:\/\/[^/]+\//, '')}:${file}`, issues: [] }
      projects.set(made.id, made)
      return made
    },
    issue(project, more) {
      const made: SnykIssue = {
        id: crypto.randomUUID(), key: 'SNYK-JS-LODASH-1040724', type: 'package_vulnerability', title: 'Prototype Pollution', severity: 'high', status: 'open', cwe: [1321], problems: [], isReached: false, ignore: null, ...more,
      }
      projects.get(project)!.issues.push(made)
      return made
    },
    answersFor: (asked) => hosts.includes(asked),
    failure: (status) => refuse(status, status === 429 ? 'Too Many Requests' : status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Internal Server Error'),
    handle({ method, url, headers, body }: SourceRequest) {
      const may = tokens.get(/^token (.+)$/i.exec(headers.authorization ?? '')?.[1] ?? '')
      if (!may) return refuse(401, 'Unauthorized')
      const old = /^\/v1\/org\/([^/]+)\/project\/([^/]+)\/(ignores|ignore\/([^/]+))$/.exec(url.pathname)
      if (old) {
        const project = projects.get(decodeURIComponent(old[2]!))
        if (!may.orgs.has(old[1]!) || project?.org !== old[1]) return { status: 404, body: { code: 404, message: 'Project not found' } }
        if (old[3] === 'ignores') {
          const all = Map.groupBy(project.issues.filter((one) => one.ignore), (one) => one.key)
          return { status: 200, body: Object.fromEntries([...all].map(([key, [one]]) => [key, [{ '*': { reason: one!.ignore!.reason, reasonType: one!.ignore!.type, created: new Date(now()).toISOString(), ...(one!.ignore!.expires ? { expires: one!.ignore!.expires } : {}), disregardIfFixable: false, source: 'api' } }]])) }
        }
        const mine = project.issues.filter((one) => one.key === decodeURIComponent(old[4]!))
        if (!may.write) return { status: 403, body: { code: 403, message: 'Forbidden' } }
        if (mine.length === 0) return { status: 404, body: { code: 404, message: 'Issue not found' } }
        if (method === 'DELETE') for (const one of mine) one.ignore = null
        else {
          const asked = JSON.parse(new TextDecoder().decode(body)) as { ignorePath?: string; reasonType?: 'wont-fix'; disregardIfFixable?: boolean; reason?: string; expires?: string }
          if (!['not-vulnerable', 'wont-fix', 'temporary-ignore'].includes(asked.reasonType ?? '') || typeof asked.disregardIfFixable !== 'boolean') return { status: 400, body: { code: 400, message: 'reasonType and disregardIfFixable are required' } }
          for (const one of mine) one.ignore = { type: asked.reasonType!, reason: asked.reason ?? '', expires: asked.expires ?? null, policy: null }
        }
        return { status: 200, body: {} }
      }
      const rest = /^\/rest\/orgs\/([^/]+)\/(projects|issues|policies)(?:\/([^/]+))?$/.exec(url.pathname)
      if (!rest) return refuse(404, `no such route ${url.pathname}`)
      const [, org, what, id] = rest as unknown as [string, string, 'projects' | 'issues' | 'policies', string | undefined]
      const q = url.searchParams
      if (!/^\d{4}-\d{2}-\d{2}(?:~(?:beta|experimental))?$/.test(q.get('version') ?? '')) return refuse(400, 'a version is required')
      if (!may.orgs.has(org)) return refuse(404, 'Not Found')
      const mine = [...projects.values()].filter((one) => one.org === org)
      const strange = [...q.keys()].find((one) => !['version', 'limit', 'starting_after', 'ending_before', ...(what === 'projects' ? ['expand', 'meta.latest_issue_counts', 'target_id', 'names'] : ['scan_item.id', 'scan_item.type', 'status', 'ignored', 'type', 'effective_severity_level', 'updated_after'])].includes(one))
      if (strange) return refuse(400, `unknown parameter ${strange}`)
      if (what === 'projects') {
        if (id === undefined) return paged(mine.map((one) => projectJson(one, q.get('expand') === 'target')), q, `/orgs/${org}/projects`)
        const one = mine.find((project) => project.id === id)
        if (!one) return refuse(404, 'Not Found')
        const open = one.issues.filter((issue) => issue.status === 'open' && !issue.ignore)
        return data({ data: { ...projectJson(one, false), ...(q.get('meta.latest_issue_counts') === 'true' ? { meta: { latest_issue_counts: { updated_at: new Date(one.tested).toISOString(), critical: open.filter((i) => i.severity === 'critical').length, high: 0, medium: 0, low: 0 } } } : {}) } })
      }
      if (what === 'issues') {
        const all = mine.flatMap((project) => project.issues.map((one) => ({ project, one })))
        if (id !== undefined) {
          const found = all.find(({ one }) => one.id === id)
          return found ? data({ data: issueJson(found.project, found.one) }) : refuse(404, 'Not Found')
        }
        if (q.has('scan_item.id') !== q.has('scan_item.type')) return refuse(400, 'scan_item.id and scan_item.type go together')
        return paged(all.filter(({ project, one }) => (!q.has('scan_item.id') || project.id === q.get('scan_item.id')) && (!q.has('status') || one.status === q.get('status')) && (!q.has('ignored') || String(one.ignore !== null) === q.get('ignored'))).map(({ project, one }) => issueJson(project, one)), q, `/orgs/${org}/issues`)
      }
      const issues = mine.flatMap((project) => project.issues)
      if (method === 'GET' && id) {
        const one = issues.find((issue) => issue.ignore?.policy === id)
        return one ? data({ data: { id, type: 'policy', attributes: { name: one.key, action_type: 'ignore', action: { data: { ignore_type: one.ignore!.type, reason: one.ignore!.reason, ...(one.ignore!.expires ? { expires: one.ignore!.expires } : {}) } } } } }) : refuse(404, 'Not Found')
      }
      if (!may.write) return refuse(403, 'Forbidden')
      if (!fake.consistentIgnores) return refuse(403, 'The organization does not have this feature')
      if (method === 'DELETE' && id) {
        const one = issues.find((issue) => issue.ignore?.policy === id)
        if (!one) return refuse(404, 'Not Found')
        one.ignore = null
        return { status: 204 }
      }
      const asked = JSON.parse(new TextDecoder().decode(body)) as { data?: { type?: string; attributes?: { action_type?: string; action?: { data?: { ignore_type?: 'wont-fix'; reason?: string; expires?: string } }; conditions_group?: { conditions?: Array<{ field?: string; operator?: string; value?: string }> } } } }
      const [says, condition] = [asked.data?.attributes, asked.data?.attributes?.conditions_group?.conditions?.[0]]
      if (headers['content-type'] !== 'application/vnd.api+json' || asked.data?.type !== 'policy' || says?.action_type !== 'ignore' || condition?.field !== 'snyk/asset/finding/v1' || condition.operator !== 'includes') return refuse(400, 'the policy is not valid')
      const one = issues.find((issue) => `asset-${issue.id}` === condition.value)
      if (!one) return refuse(404, 'Not Found')
      const policy = crypto.randomUUID()
      one.ignore = { type: says.action?.data?.ignore_type ?? 'wont-fix', reason: says.action?.data?.reason ?? '', expires: says.action?.data?.expires ?? null, policy }
      return data({ data: { id: policy, type: 'policy', attributes: says } }, 201)
    },
  }
  return fake
}
