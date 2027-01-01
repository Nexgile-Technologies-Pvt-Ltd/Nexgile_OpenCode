/**
 * The vulnerability report of the made-up GitLab, and what the jobs of its pipelines leave there (SCN-3).
 *
 * - `POST /api/graphql` answers questions and changes from GitLab's own words (`gitlab-findings.graphql`). A token without `api` or `read_api` is refused, a change
 *   wants `api` and a right that `refuseChanges` takes away; a project that the token does not reach is null. `report: false` is a GitLab below Ultimate: the
 *   report of a project answers null. `age: 'old'` does not know the fields.
 * - An entry of code that was repaired stays `DETECTED` with `resolvedOnDefaultBranch: true` until somebody says so (`gone`), as GitLab does it
 *   (https://docs.gitlab.com/user/application_security/vulnerabilities/#vulnerability-is-no-longer-detected).
 * - `GET /projects/:id/jobs` (`scope[]`) and `/jobs/:id/artifacts` (https://docs.gitlab.com/api/jobs/, https://docs.gitlab.com/api/job_artifacts/), read on 31 December 2026.
 */
import { zipSync } from 'fflate'
import { answerGraphql, pageOf, refusal, schemaOf, type Resolvers } from './graphql-source.ts'

type State = 'DETECTED' | 'CONFIRMED' | 'RESOLVED' | 'DISMISSED'
export interface FakeVulnerability {
  number: number
  projectId: number
  title: string
  description: string
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO' | 'UNKNOWN'
  state: State
  reportType: 'SAST' | 'SECRET_DETECTION' | 'DEPENDENCY_SCANNING' | 'CONTAINER_SCANNING'
  file: string | null
  startLine?: number
  endLine?: number
  package?: { name: string; version: string }
  image?: string
  solution: string | null
  identifiers: Array<{ externalType: string; externalId: string; name: string }>
  reachability: 'UNKNOWN' | 'NOT_AVAILABLE' | 'IN_USE' | 'NOT_FOUND' | null
  dismissalReason: string | null
  stateComment: string | null
  /** The last pipeline of the default branch did not find it. */
  gone: boolean
}
interface Job { id: number; projectId: number; name: string; ref: string; sha: string; status: string; zip: Uint8Array | null }
interface Run { projectId: number; ref: string; createdAt: string }

export interface GitLabFindings {
  all: FakeVulnerability[]
  /** Whether GitLab has the report, and knows its fields. */
  has: { report: boolean; age: 'new' | 'old' }
  refuseChanges: boolean
  add(projectId: number, one: Partial<FakeVulnerability>): FakeVulnerability
  /** A pipeline of the branch ended well. */
  ran(projectId: number, at: number, ref?: string): void
  /** A job with results. */
  job(projectId: number, name: string, files: Record<string, string> | null, o?: { ref?: string; sha?: string; status?: string }): Job
  /** `seen`: the projects that whoever asks sees, with what they may do there (CTL-5). */
  graphql(body: Uint8Array, token: { scopes: readonly string[] }, seen: readonly SeenProject[], web: (projectId: number) => string): Promise<Response>
  jobs(projectId: number, url: URL): unknown[]
  artifacts(projectId: number, id: number): Response
}

export interface SeenProject {
  id: number
  fullPath: string
  archived: boolean
  may: { downloadCode: boolean; pushCode: boolean }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const gid = (n: number) => `gid://gitlab/Vulnerability/${n}`

export function createGitLabFindings(): GitLabFindings {
  const all: FakeVulnerability[] = []
  const jobs: Job[] = []
  const runs: Run[] = []
  let last = 5_000
  const [now, old] = [schemaOf('gitlab-findings.graphql'), schemaOf('gitlab-findings.graphql', ['Project.vulnerabilities'])]
  const find = (id: string) => all.find((one) => gid(one.number) === id)

  const locationOf = (one: FakeVulnerability) => {
    const lines = { startLine: one.startLine === undefined ? null : String(one.startLine), endLine: one.endLine === undefined ? null : String(one.endLine) }
    const dependency = one.package ? { package: { name: one.package.name }, version: one.package.version } : null
    if (one.reportType === 'SAST') return { __typename: 'VulnerabilityLocationSast', file: one.file, ...lines }
    if (one.reportType === 'SECRET_DETECTION') return { __typename: 'VulnerabilityLocationSecretDetection', file: one.file, ...lines }
    return one.reportType === 'DEPENDENCY_SCANNING' ? { __typename: 'VulnerabilityLocationDependencyScanning', file: one.file, dependency } : { __typename: 'VulnerabilityLocationContainerScanning', image: one.image ?? 'made-up:1', dependency }
  }
  const shown = (one: FakeVulnerability, web: (projectId: number) => string) => ({
    ...one, id: gid(one.number), webUrl: `${web(one.projectId)}/-/security/vulnerabilities/${one.number}`, resolvedOnDefaultBranch: one.gone, location: locationOf(one), detectedAt: '2026-12-01T08:00:00Z', dismissedAt: null, hasRemediations: false,
    identifiers: one.identifiers.map((id) => ({ ...id, url: null })),
  })

  const findings: GitLabFindings = {
    all,
    has: { report: true, age: 'new' },
    refuseChanges: false,
    add(projectId, more) {
      const one: FakeVulnerability = {
        number: ++last, projectId, title: 'SQL injection', description: 'A person can change the query.', severity: 'HIGH', state: 'DETECTED', reportType: 'SAST', file: 'src/search.ts', startLine: 31, endLine: 31, solution: null,
        identifiers: [{ externalType: 'semgrep_id', externalId: 'made-up.sql', name: 'made-up.sql' }, { externalType: 'cwe', externalId: '89', name: 'CWE-89' }], reachability: null, dismissalReason: null, stateComment: null, gone: false, ...more,
      }
      all.push(one)
      return one
    },
    ran: (projectId, at, ref = 'main') => void runs.unshift({ projectId, ref, createdAt: new Date(at).toISOString() }),
    job(projectId, name, files, { ref = 'main', sha = 'd'.repeat(40), status = 'success' } = {}) {
      const made: Job = { id: ++last, projectId, name, ref, sha, status, zip: files && zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))) }
      jobs.unshift(made)
      return made
    },
    async graphql(body, token, seen, web) {
      if (!token.scopes.includes('api') && !token.scopes.includes('read_api')) return json({ errors: [{ message: 'insufficient_scope' }] }, 403)
      const change = (to: (one: FakeVulnerability, input: Record<string, string | undefined>) => void) => ({ input }: { input: Record<string, string | undefined> & { id: string } }) => {
        const one = find(input.id)
        // as gitlab.com answers for what is not there and for what one may not do alike
        if (!one || findings.refuseChanges || !token.scopes.includes('api')) throw refusal('NOT_FOUND', "The resource that you are attempting to access does not exist or you don't have permission to perform this action")
        to(one, input)
        return { clientMutationId: input.clientMutationId ?? null, errors: [], vulnerability: shown(one, web) }
      }
      const projectJson = (project: SeenProject) => ({
        id: `gid://gitlab/Project/${project.id}`, fullPath: project.fullPath, archived: project.archived, userPermissions: { ...project.may, readProject: true },
        vulnerabilities({ state, hasResolution, ...page }: { state?: State[]; hasResolution?: boolean; first?: number; after?: string }) {
          if (!findings.has.report) return null
          return pageOf(all.filter((one) => one.projectId === project.id && (!state || state.includes(one.state)) && (hasResolution === undefined || one.gone === hasResolution)).map((one) => shown(one, web)), page)
        },
        pipelines: ({ ref, status, ...page }: { ref?: string; status?: string; first?: number }) =>
          pageOf(runs.filter((run) => run.projectId === project.id && (!ref || run.ref === ref) && (!status || status === 'SUCCESS')).map((run, n) => ({ id: `gid://gitlab/Ci::Pipeline/${n}`, iid: String(n), status: 'SUCCESS', ...run, sha: null })), page),
      })
      const root: Resolvers = {
        // 100 in one answer, whatever was asked for, as gitlab.com gives them; archived ones are among them (tried there on 31 December 2026)
        projects: ({ ids, first, ...page }: { ids?: string[]; first?: number; after?: string }) =>
          pageOf(seen.filter((p) => !ids || ids.includes(`gid://gitlab/Project/${p.id}`)).map((p) => projectJson(p)), { ...page, first: Math.min(first ?? 100, 100) }),
        project({ fullPath }: { fullPath: string }) {
          const project = seen.find((p) => p.fullPath.toLowerCase() === fullPath.toLowerCase())
          return project ? projectJson(project) : null
        },
        vulnerability({ id }: { id: string }) {
          const one = find(id)
          return one ? shown(one, web) : null
        },
        vulnerabilityDismiss: change((one, { comment, dismissalReason }) => Object.assign(one, { state: 'DISMISSED', stateComment: comment ?? null, dismissalReason: dismissalReason ?? null })),
        vulnerabilityRevertToDetected: change((one, { comment }) => Object.assign(one, { state: 'DETECTED', stateComment: comment ?? null, dismissalReason: null })),
        vulnerabilityConfirm: change((one) => Object.assign(one, { state: 'CONFIRMED' })),
        vulnerabilityResolve: change((one) => Object.assign(one, { state: 'RESOLVED' })),
      }
      const { status, body: answer } = await answerGraphql(findings.has.age === 'old' ? old : now, body, root)
      return json(answer, status)
    },
    jobs(projectId, url) {
      const scopes = url.searchParams.getAll('scope[]')
      return jobs.filter((job) => job.projectId === projectId && (scopes.length === 0 || scopes.includes(job.status))).map((job) => ({
        id: job.id, name: job.name, stage: 'test', status: job.status, ref: job.ref, tag: false, commit: { id: job.sha, short_id: job.sha.slice(0, 8) }, ...(job.zip ? { artifacts_file: { filename: 'artifacts.zip', size: job.zip.byteLength } } : {}),
        artifacts: job.zip ? [{ file_type: 'archive', size: job.zip.byteLength, filename: 'artifacts.zip', file_format: 'zip' }] : [], artifacts_expire_at: null,
      }))
    },
    artifacts(projectId, id) {
      const job = jobs.find((one) => one.projectId === projectId && one.id === id)
      return job?.zip ? new Response(new Uint8Array(job.zip), { headers: { 'content-type': 'application/octet-stream' } }) : json({ message: '404 Not Found' }, 404)
    },
  }
  return findings
}
