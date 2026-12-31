/**
 * The vulnerability report of GitLab (SCN-3), through GraphQL as its documents advise (https://docs.gitlab.com/api/vulnerabilities/). The fields are those that
 * https://gitlab.com/api/graphql lists itself (read 31 December 2026). It is there for GitLab Ultimate: elsewhere the field answers with nothing.
 *
 * The key is the token of the organisation's connection to this GitLab. Reading needs `read_api`, writing a state `api` and the right to change it.
 */
import type { IncomingFinding } from '../findings/types.ts'
import { ask, type CallRules } from './http.ts'
import { advisoriesOf, at, cwesOf, dateOf, ecosystemOf, ecosystemOfFile, lineOf, list, type ScannerReader, severityOf, SourceTrouble, text, type ThereNow } from './scanner.ts'
import { smallestFix } from './versions.ts'

const PAGE = 100
const LOOKS_AT_ONCE = 20

export interface GitLabOptions {
  /** `https://gitlab.com`, or the address of one's own. */
  address: string
  token: string
  rules: CallRules
}

const OF_ONE = `id title description severity state reportType webUrl solution dismissalReason stateComment reachability
  identifiers { externalType externalId name }
  location {
    ... on VulnerabilityLocationSast { file startLine endLine }
    ... on VulnerabilityLocationSecretDetection { file startLine endLine }
    ... on VulnerabilityLocationDependencyScanning { file dependency { package { name } version } }
    ... on VulnerabilityLocationContainerScanning { image dependency { package { name } version } }
  }`
/** What is not found on the default branch any more keeps its state there until somebody says so: `hasResolution`. */
const OPEN = `query($path: ID!, $after: String) { project(fullPath: $path) { vulnerabilities(state: [DETECTED, CONFIRMED], hasResolution: false, first: ${PAGE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${OF_ONE} } } } }`
const LAST_PIPELINE = 'query($path: ID!, $ref: String) { project(fullPath: $path) { pipelines(ref: $ref, status: SUCCESS, first: 1) { nodes { createdAt } } } }'
const SAY = {
  not_a_problem: 'mutation($id: VulnerabilityID!, $comment: String) { done: vulnerabilityDismiss(input: { id: $id, comment: $comment, dismissalReason: FALSE_POSITIVE }) { errors } }',
  accepted: 'mutation($id: VulnerabilityID!, $comment: String) { done: vulnerabilityDismiss(input: { id: $id, comment: $comment, dismissalReason: ACCEPTABLE_RISK }) { errors } }',
  open: 'mutation($id: VulnerabilityID!, $comment: String) { done: vulnerabilityRevertToDetected(input: { id: $id, comment: $comment }) { errors } }',
} as const
const ID = /^gid:\/\/gitlab\/Vulnerability\/(\d{1,20})$/

export function gitLabReport({ address, token, rules }: GitLabOptions): ScannerReader {
  const url = new URL(`${address.replace(/\/+$/, '')}/api/graphql`)
  async function graphql(op: string, query: string, variables: Record<string, unknown>): Promise<unknown> {
    const { json } = await ask(rules, { op, url, headers: { authorization: `Bearer ${token}` }, method: 'POST', json: { query, variables } })
    const [error] = list(json, 'errors')
    if (error !== undefined) {
      const said = text(error, 'message') ?? ''
      // "The resource that you are attempting to access does not exist or you don't have permission to perform this action"
      if (/permission|not authori[sz]ed|insufficient/i.test(said)) throw new SourceTrouble('no_right', op)
      // a GitLab of before, or one without the report, does not know these fields
      throw new SourceTrouble(/doesn't exist|does not exist|isn't defined|No such type/i.test(said) ? 'not_switched_on' : 'odd_answer', op)
    }
    return at(json, 'data')
  }

  const nowOf = (one: unknown): ThereNow => {
    const state = text(one, 'state')
    if (state === null) return { state: 'gone', said: null, until: null }
    if (state === 'RESOLVED' || (state !== 'DISMISSED' && at(one, 'resolvedOnDefaultBranch') === true)) return { state: 'fixed', said: null, until: null }
    if (state !== 'DISMISSED') return { state: 'open', said: null, until: null }
    const reason = text(one, 'dismissalReason')
    return { state: reason === 'ACCEPTABLE_RISK' || reason === 'MITIGATING_CONTROL' ? 'accepted' : 'not_a_problem', said: text(one, 'stateComment'), until: null }
  }

  function findingOf(one: unknown): IncomingFinding {
    const identifiers = list(one, 'identifiers')
    const names = identifiers.flatMap((id) => [text(id, 'name'), text(id, 'externalId')])
    const cwe = cwesOf(identifiers.flatMap((id) => (text(id, 'externalType')?.toLowerCase() === 'cwe' ? [`cwe-${text(id, 'externalId')}`] : [text(id, 'name')])))
    const [title, solution, file, type] = [text(one, 'title') ?? 'A weakness', text(one, 'solution'), text(one, 'location', 'file'), text(one, 'reportType')]
    const name = text(one, 'location', 'dependency', 'package', 'name')
    const version = text(one, 'location', 'dependency', 'version')
    return {
      key: text(one, 'id'), rule: text(identifiers[0], 'name'), severity: severityOf(text(one, 'severity')), confidence: 'likely', title, description: text(one, 'description'), proposal: solution, cwe, advisories: advisoriesOf(names), url: text(one, 'webUrl'),
      ...(name
        ? {
            kind: 'vulnerable_dependency', path: file,
            dependency: { ecosystem: ecosystemOf(ecosystemOfFile(file) ?? (type === 'CONTAINER_SCANNING' ? 'docker' : null)), name, version: version ?? 'unknown', fixedIn: smallestFix(version, fixesIn(solution)) },
          }
        : { ...(type === 'SECRET_DETECTION' ? { kind: 'secret_in_code' } : {}), path: file, startLine: lineOf(one, 'location', 'startLine'), endLine: lineOf(one, 'location', 'endLine') ?? lineOf(one, 'location', 'startLine') }),
    }
  }

  let ran: Promise<string | null> | null = null
  /** The report is written by the pipeline of the default branch: what was merged after its beginning is not in it. */
  const lookedAt = (path: string, ref: string | null) => (ran ??= graphql('pipeline', LAST_PIPELINE, { path, ref }).then((data) => dateOf(list(data, 'project', 'pipelines', 'nodes')[0], 'createdAt')?.toISOString() ?? null, (error: unknown) => {
    if (error instanceof SourceTrouble && (error.problem === 'no_right' || error.problem === 'not_switched_on')) return null
    throw error
  }))

  return {
    async open(project, next) {
      const looked = await lookedAt(project.key, project.branch)
      const data = await graphql('report', OPEN, { path: project.key, after: next })
      const of = at(data, 'project')
      if (of === null || of === undefined) throw new SourceTrouble('not_there', 'report')
      const found = at(of, 'vulnerabilities')
      if (found === null || found === undefined) throw new SourceTrouble('not_switched_on', 'report')
      const entries = list(found, 'nodes').flatMap((one) => {
        const id = text(one, 'id')
        return id ? [{ key: id, number: ID.exec(id)?.[1] ? `#${ID.exec(id)![1]}` : null, url: text(one, 'webUrl'), finding: { ...findingOf(one), lookedAt: looked }, ...reachOf(one) }] : []
      })
      return { entries, next: at(found, 'pageInfo', 'hasNextPage') === true ? text(found, 'pageInfo', 'endCursor') : null }
    },
    async look(_project, keys) {
      const now = new Map<string, ThereNow>()
      const wanted = keys.filter((key) => ID.test(key))
      for (let i = 0; i < wanted.length; i += LOOKS_AT_ONCE) {
        const some = wanted.slice(i, i + LOOKS_AT_ONCE)
        const query = `query(${some.map((_, n) => `$v${n}: VulnerabilityID!`).join(', ')}) { ${some.map((_, n) => `v${n}: vulnerability(id: $v${n}) { state resolvedOnDefaultBranch dismissalReason stateComment }`).join(' ')} }`
        const data = await graphql('look', query, Object.fromEntries(some.map((id, n) => [`v${n}`, id])))
        some.forEach((id, n) => now.set(id, nowOf(at(data, `v${n}`))))
      }
      return now
    },
    async say(_project, id, { state, reason }) {
      const data = await graphql('say', SAY[state], { id, comment: reason })
      if (at(data, 'done') === null || list(data, 'done', 'errors').length > 0) throw new SourceTrouble('no_right', 'say')
    },
  }
}

/** GitLab looks whether a package is imported (https://docs.gitlab.com/user/application_security/dependency_scanning/static_reachability/). */
const reachOf = (one: unknown): { reach?: 'reached' | 'not_seen' } => ({ IN_USE: { reach: 'reached' as const }, NOT_FOUND: { reach: 'not_seen' as const } })[text(one, 'reachability') as 'IN_USE'] ?? {}

/** The versions in the words of a solution: `Upgrade to versions 4.17.21, 5.0.0 or above.` */
const fixesIn = (solution: string | null): string[] =>
  /\b(?:upgrade|update)\b/i.test(solution ?? '') ? [...new Set([...solution!.matchAll(/(?<![\w.])v?(\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.-]*[0-9A-Za-z])?)/g)].map(([, version]) => version!))] : []
