/**
 * Snyk (SCN-3), through its REST API (https://api.snyk.io/rest/openapi/2024-10-15, read 31 December 2026). A project there is one file of a repository with its
 * packages, or its code; the repository is its target.
 *
 * What a person says here is written there as an ignore. For the code that is a policy (`/orgs/{org_id}/policies`, only where the organisation switched on
 * "consistent ignores": https://docs.snyk.io/scan-fix-and-prevent/fix/prioritize-issues-for-fixing/ignore-issues/consistent-ignores-for-snyk-code/api), for a
 * package the ignore of its project (https://docs.snyk.io/snyk-api/reference/ignores-v1).
 */
import type { IncomingFinding } from '../findings/types.ts'
import { ask, type Asked, type CallRules } from './http.ts'
import { advisoriesOf, cwesOf, dateOf, ecosystemOf, ecosystemOfFile, lineOf, list, type ScannerReader, severityOf, SourceTrouble, text, type ThereNow, type ThereProject, at } from './scanner.ts'
import { smallestFix } from './versions.ts'

/** Where Snyk keeps the data of an organisation (https://docs.snyk.io/working-with-snyk/regional-hosting-and-data-residency). */
export const SNYK_REGIONS = ['https://api.snyk.io', 'https://api.us.snyk.io', 'https://api.eu.snyk.io', 'https://api.au.snyk.io'] as const
const VERSION = '2024-10-15'
const PAGE = 100
const NONE: ThereNow = { state: 'gone', said: null, until: null }
/** What of its many kinds is a weakness: licences and settings of a cloud are something else. */
const TYPES = new Set(['package_vulnerability', 'code', 'secrets', 'config'])

export interface SnykOptions {
  address: string
  key: string
  /** The id of the organisation. */
  account: string
  rules: CallRules
}

/** `links.next` is a path, an address, or an object with one. Only where it goes on is taken from it, never the host. */
function cursorOf(json: unknown): string | null {
  const next = text(json, 'links', 'next') ?? text(json, 'links', 'next', 'href')
  if (!next) return null
  try {
    return new URL(next, 'https://api.snyk.io/rest/').searchParams.get('starting_after')
  } catch {
    return null
  }
}

/** The versions in `Upgrade the package version to 5.4.0,6.4.0 to fix this vulnerability`, or in the data of the remedy. */
function fixesIn(coordinates: readonly unknown[]): string[] {
  const found = coordinates.flatMap((one) => list(one, 'remedies')).flatMap((remedy) => [
    ...((text(remedy, 'details', 'upgrade_package') ?? text(remedy, 'meta', 'data', 'upgrade_package'))?.split(',') ?? []),
    ...(/version to ([^\s]+(?:,\s*[^\s,]+)*) to fix/i.exec(text(remedy, 'description') ?? '')?.[1]?.split(',') ?? []),
  ])
  return [...new Set(found.map((one) => one.trim()).filter((one) => /^[0-9A-Za-z][0-9A-Za-z.+~:-]{0,99}$/.test(one)))]
}

/** `function`: the weak function is called; `package`: the package is used (https://docs.snyk.io/manage-risk/prioritize-issues-for-fixing/reachability-analysis). */
function reachOf(issue: unknown): { reach?: 'reached' } {
  return list(issue, 'attributes', 'coordinates').some((one) => ['function', 'package'].includes(text(one, 'reachability') ?? '')) ? { reach: 'reached' } : {}
}

export function snyk({ address, key, account, rules }: SnykOptions): ScannerReader {
  const headers = { authorization: `token ${key}`, accept: 'application/vnd.api+json' }
  const org = encodeURIComponent(account)
  const rest = (op: string, path: string, query: Record<string, string> = {}, more: Partial<Asked> = {}) => {
    const url = new URL(`${address}/rest${path}`)
    for (const [name, value] of Object.entries({ version: VERSION, ...query })) url.searchParams.set(name, value)
    return ask(rules, { op, url, headers, jsonType: 'application/vnd.api+json', ...more })
  }
  const issueOf = async (op: string, id: string) => {
    const { status, json } = await rest(op, `/orgs/${org}/issues/${encodeURIComponent(id)}`, {}, { takes: [404] })
    return status === 404 ? null : at(json, 'data')
  }

  let tested: Promise<string | null> | null = null
  /** When Snyk looked at the project last: it does so once a day or once a week, not after each merge. */
  const lookedAt = (project: string) => (tested ??= rest('tested', `/orgs/${org}/projects/${encodeURIComponent(project)}`, { 'meta.latest_issue_counts': 'true' }, { takes: [403, 404] }).then(({ status, json }) =>
    status >= 300 ? null : dateOf(json, 'data', 'meta', 'latest_issue_counts', 'updated_at')?.toISOString() ?? null))

  const nowOf = (issue: unknown): ThereNow => {
    if (issue === null) return NONE
    if (text(issue, 'attributes', 'status') === 'resolved') return { state: 'fixed', said: null, until: null }
    // the list says only that it is ignored; as what, its policy or the ignore of the project says
    return at(issue, 'attributes', 'ignored') === true ? { state: 'accepted', said: null, until: null } : { state: 'open', said: null, until: null }
  }

  function findingOf(project: ThereProject, issue: unknown): IncomingFinding | null {
    const says = at(issue, 'attributes')
    if (!TYPES.has(text(says, 'type') ?? '')) return null
    const coordinates = list(says, 'coordinates')
    const represented = coordinates.flatMap((one) => list(one, 'representations'))
    const source = represented.map((one) => at(one, 'sourceLocation')).find((one) => one !== undefined)
    const dependency = represented.map((one) => at(one, 'dependency')).find((one) => one !== undefined)
    const name = text(dependency, 'package_name')
    const problems = list(says, 'problems')
    const version = text(dependency, 'package_version')
    const [number, title] = [text(says, 'key'), text(says, 'title') ?? 'A weakness']
    return {
      key: text(issue, 'id'), rule: number, severity: severityOf(text(says, 'effective_severity_level')), confidence: 'likely', title: name ? `${name}: ${title}` : title, description: text(says, 'description'),
      cwe: cwesOf(list(says, 'classes').map((one) => text(one, 'id'))), advisories: advisoriesOf([number, ...problems.map((one) => text(one, 'id'))]),
      ...(name
        ? { kind: 'vulnerable_dependency', path: project.path, dependency: { ecosystem: ecosystemOf(ecosystemOfFile(project.path) ?? text(says, 'key')?.split('-')[1] ?? null), name, version: version ?? 'unknown', fixedIn: smallestFix(version, fixesIn(coordinates)) } }
        : { path: text(source, 'file') ?? project.path, startLine: lineOf(source, 'region', 'start', 'line'), endLine: lineOf(source, 'region', 'end', 'line') }),
      url: project.url && number ? `${project.url}#issue-${encodeURIComponent(number)}` : project.url,
    }
  }

  return {
    async projects(next) {
      const { json } = await rest('projects', `/orgs/${org}/projects`, { limit: String(PAGE), expand: 'target', ...(next ? { starting_after: next } : {}) })
      return {
        items: list(json, 'data').flatMap((row): ThereProject[] => {
          const id = text(row, 'id')
          if (!id || text(row, 'attributes', 'status') === 'inactive') return []
          const target = at(row, 'relationships', 'target', 'data', 'attributes')
          return [{
            key: id, name: text(row, 'attributes', 'name') ?? id, branch: text(row, 'attributes', 'target_reference'), path: text(row, 'attributes', 'target_file'),
            url: `${appOf(address)}/org/${org}/project/${id}`, repository: text(target, 'url') ?? text(target, 'display_name'),
          }]
        }),
        next: cursorOf(json),
      }
    },

    async open(project, next) {
      const looked = await lookedAt(project.key)
      const { json } = await rest('issues', `/orgs/${org}/issues`, {
        limit: String(PAGE), 'scan_item.id': project.key, 'scan_item.type': 'project', status: 'open', ignored: 'false', ...(next ? { starting_after: next } : {}),
      })
      return {
        entries: list(json, 'data').flatMap((issue) => {
          const finding = text(issue, 'id') ? findingOf(project, issue) : null
          return finding ? [{ key: text(issue, 'id')!, number: text(issue, 'attributes', 'key'), url: finding.url ?? null, finding: { ...finding, lookedAt: looked }, ...reachOf(issue) }] : []
        }),
        next: cursorOf(json),
      }
    },

    async look(project, keys) {
      const now = new Map<string, ThereNow>()
      for (const id of keys) {
        const issue = await issueOf('look', id)
        now.set(id, at(issue, 'attributes', 'ignored') === true ? { ...nowOf(issue), ...(await ignoredAs(project, issue)) } : nowOf(issue))
      }
      return now
    },

    async say(project, id, { state, reason, until }) {
      const issue = await issueOf('say_look', id)
      if (issue === null) throw new SourceTrouble('not_there', 'say')
      const [isCode, isIgnored, policy, number] = [text(issue, 'attributes', 'type') !== 'package_vulnerability', at(issue, 'attributes', 'ignored') === true, text(issue, 'relationships', 'ignore', 'data', 'id'), text(issue, 'attributes', 'key')!]
      const perProject = new URL(`${address}/v1/org/${org}/project/${encodeURIComponent(project.key)}/ignore/${encodeURIComponent(number)}`)
      if (isIgnored) {
        if (!isCode) await ask(rules, { op: 'say', url: perProject, headers, method: 'DELETE', takes: [404] })
        else if (policy) await rest('say', `/orgs/${org}/policies/${encodeURIComponent(policy)}`, {}, { method: 'DELETE', takes: [404] })
      }
      if (state === 'open') return
      const [ignoreType, expires] = [state === 'not_a_problem' ? 'not-vulnerable' : until ? 'temporary-ignore' : 'wont-fix', until ? { expires: until.toISOString() } : {}]
      if (!isCode) {
        await ask(rules, { op: 'say', url: perProject, headers, method: 'POST', json: { ignorePath: '*', reasonType: ignoreType, disregardIfFixable: false, reason: reason ?? '', ...expires } })
        return
      }
      const asset = text(issue, 'attributes', 'key_asset')
      if (!asset) throw new SourceTrouble('not_switched_on', 'say')
      await rest('say', `/orgs/${org}/policies`, {}, {
        method: 'POST',
        json: { data: { type: 'policy', attributes: {
          name: `${number} ${project.name}`.slice(0, 200), source: 'api', action_type: 'ignore', action: { data: { ignore_type: ignoreType, ...(reason ? { reason } : {}), ...expires } },
          conditions_group: { logical_operator: 'and', conditions: [{ field: 'snyk/asset/finding/v1', operator: 'includes', value: asset }] },
        } } },
      })
    },
  }

  /** What somebody there said when they ignored it. */
  async function ignoredAs(project: ThereProject, issue: unknown): Promise<Partial<ThereNow>> {
    const as = (type: string | null, reason: string | null, until: Date | null): Partial<ThereNow> => ({ state: type === 'not-vulnerable' ? 'not_a_problem' : 'accepted', said: reason, until: type === 'temporary-ignore' ? until : null })
    const policy = text(issue, 'relationships', 'ignore', 'data', 'id')
    if (text(issue, 'attributes', 'type') !== 'package_vulnerability') {
      if (!policy) return {}
      const { status, json } = await rest('look_why', `/orgs/${org}/policies/${encodeURIComponent(policy)}`, {}, { takes: [403, 404] })
      const data = at(json, 'data', 'attributes', 'action', 'data')
      return status >= 300 ? {} : as(text(data, 'ignore_type'), text(data, 'reason'), dateOf(data, 'expires'))
    }
    const { status, json } = await ask(rules, { op: 'look_why', url: new URL(`${address}/v1/org/${org}/project/${encodeURIComponent(project.key)}/ignores`), headers, takes: [403, 404] })
    const first = Object.values((list(json, text(issue, 'attributes', 'key')!)[0] as Record<string, unknown> | undefined) ?? {})[0]
    return status >= 300 ? {} : as(text(first, 'reasonType'), text(first, 'reason'), dateOf(first, 'expires'))
  }
}

/** The pages for people beside an address for programs: `https://api.eu.snyk.io` and `https://app.eu.snyk.io`. */
const appOf = (address: string): string => address.replace(/^https:\/\/api\./, 'https://app.')
