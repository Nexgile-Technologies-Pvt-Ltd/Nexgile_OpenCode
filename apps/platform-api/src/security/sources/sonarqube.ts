/**
 * SonarQube, one's own server or the cloud (SCN-3). What is read: the weaknesses (`api/issues/search`) and the places that a person should look at
 * (`api/hotspots/search`). The parameters and the answers are those that the product lists itself: https://sonarcloud.io/api/webservices/list (read 31 December 2026).
 *
 * - The search is asked for without an order: with one, some rows come twice and others never
 *   (https://community.sonarsource.com/t/sonarcloud-issue-search-sorts-are-not-a-total-order-across-pages/189361).
 * - No more than 10,000 rows of one search can be read (https://community.sonarsource.com/t/how-to-get-more-than-10000-results-through-web-api/2951).
 * - "Accept" and "false positive" need the right "Administer Issues", places to look at "Administer Security Hotspots"
 *   (https://docs.sonarsource.com/sonarqube-server/latest/user-guide/issues/managing).
 */
import type { IncomingFinding } from '../findings/types.ts'
import { ask, type CallRules } from './http.ts'
import { cwesOf, dateOf, GITLAB_ID, lineOf, list, type ScannerReader, severityOf, text, type ThereNow, type ThereProject, type ThereState } from './scanner.ts'

export const SONAR_CLOUD = 'https://sonarcloud.io'
const PAGE = 500
const MOST_ROWS = 10_000
/** Rules whose words are read for one page: what is new has rarely more. */
const RULES_PER_PAGE = 60
const KEYS_AT_ONCE = 100

export interface SonarQubeOptions {
  address: string
  key: string
  /** The organisation, in the cloud only. */
  account: string | null
  rules: CallRules
}

const STATES: Readonly<Record<string, ThereState>> = {
  OPEN: 'open', CONFIRMED: 'open', REOPENED: 'open', DEFERRED: 'open', ACCEPTED: 'accepted', WONTFIX: 'accepted', FALSE_POSITIVE: 'not_a_problem', 'FALSE-POSITIVE': 'not_a_problem', FIXED: 'fixed', REMOVED: 'gone', CLOSED: 'fixed',
}
const HOTSPOT = 'hotspot:'

export function sonarQube({ address, key, account, rules }: SonarQubeOptions): ScannerReader {
  const base = address.replace(/\/+$/, '')
  const headers = { authorization: `Bearer ${key}` }
  const get = async (op: string, path: string, query: Record<string, string>, takes?: readonly number[]) => {
    const url = new URL(`${base}/api/${path}`)
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
    return ask(rules, { op, url, headers, ...(takes ? { takes } : {}) })
  }
  const post = (op: string, path: string, form: Record<string, string>) => ask(rules, { op, url: new URL(`${base}/api/${path}`), headers, method: 'POST', form })
  const inOrganization: Record<string, string> = account ? { organization: account } : {}

  let analysed: Promise<string | null> | null = null
  /** When the project was analysed last: an answer of today speaks of the code of that day. */
  const lookedAt = (project: string) => (analysed ??= get('analyses', 'project_analyses/search', { project, ps: '1' }, [400, 403, 404]).then(({ status, json }) =>
    // `2026-12-11T17:12:45+0100`: without the colon that a date in JavaScript wants
    status >= 300 ? null : dateOf((text(list(json, 'analyses')[0], 'date') ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))?.toISOString() ?? null))

  const words = new Map<string, { name: string | null; cwe: number[] }>()
  /** The name of a rule, and its numbers. A rule that cannot be read has none. */
  async function ruleOf(rule: string): Promise<{ name: string | null; cwe: number[] }> {
    const known = words.get(rule)
    if (known) return known
    const { status, json } = await get('rule', 'rules/show', { key: rule, ...inOrganization }, [400, 403, 404])
    const of = json as unknown
    const found = status >= 300 ? { name: null, cwe: [] } : { name: text(of, 'rule', 'name'), cwe: cwesOf([...list(of, 'rule', 'securityStandards'), ...list(of, 'rule', 'sysTags'), ...cweIn(text(of, 'rule', 'htmlDesc'))].map(String)) }
    words.set(rule, found)
    return found
  }
  const pathOf = (json: unknown, component: string | null): string | null => {
    const row = list(json, 'components').find((one) => text(one, 'key') === component)
    return text(row, 'path') ?? text(row, 'longName')
  }
  const pageOf = (project: string, issue: string, isHotspot: boolean) => {
    const url = new URL(`${base}/${isHotspot ? 'security_hotspots' : 'project/issues'}`)
    url.searchParams.set('id', project)
    url.searchParams.set(isHotspot ? 'hotspots' : 'open', issue)
    if (!isHotspot) url.searchParams.set('issues', issue)
    return url.toString()
  }

  const issueNow = (issue: unknown): ThereNow => {
    const word = text(issue, 'resolution') ?? text(issue, 'issueStatus') ?? text(issue, 'status') ?? ''
    const last = list(issue, 'comments').at(-1)
    const state = STATES[word.toUpperCase()] ?? 'open'
    return { state, said: state === 'accepted' || state === 'not_a_problem' ? text(last, 'markdown') : null, until: null }
  }
  const hotspotNow = (hotspot: unknown): ThereNow => {
    if (text(hotspot, 'status') !== 'REVIEWED') return { state: 'open', said: null, until: null }
    const how = text(hotspot, 'resolution')
    const state = how === 'FIXED' ? 'fixed' : how === 'ACKNOWLEDGED' ? 'accepted' : 'not_a_problem'
    return { state, said: state === 'fixed' ? null : text(list(hotspot, 'comment').at(-1), 'markdown'), until: null }
  }

  return {
    async projects(next) {
      const page = Number(next ?? 1)
      const { json } = await get('projects', 'components/search', { ps: String(PAGE), p: String(page), ...(account ? inOrganization : { qualifiers: 'TRK' }) })
      const items: ThereProject[] = []
      for (const row of list(json, 'components')) {
        const project = text(row, 'key')
        if (!project) continue
        items.push({ key: project, name: text(row, 'name') ?? project, branch: null, path: null, url: `${base}/dashboard?id=${encodeURIComponent(project)}`, repository: null })
      }
      return { items, next: page * PAGE < Number(text(json, 'paging', 'total') ?? 0) && items.length > 0 ? String(page + 1) : null }
    },

    about: async ({ key: project }) => ({ branch: await mainBranch(project), repository: await boundTo(project) }),

    async open(project, next) {
      const [what, number] = (next ?? 'issues:1').split(':') as [string, string]
      const page = Number(number)
      const looked = await lookedAt(project.key)
      if (what === 'issues') {
        const { json } = await get('issues', 'issues/search', { componentKeys: project.key, types: 'VULNERABILITY', resolved: 'false', ps: String(PAGE), p: String(page), ...inOrganization })
        const rows = list(json, 'issues')
        for (const rule of [...new Set(rows.map((row) => text(row, 'rule')))].filter((one) => one !== null && !words.has(one)).slice(0, RULES_PER_PAGE)) await ruleOf(rule!)
        const entries = rows.flatMap((row) => {
          const [issue, rule] = [text(row, 'key'), text(row, 'rule')]
          if (!issue) return []
          const { name, cwe } = words.get(rule ?? '') ?? { name: null, cwe: [] }
          const impact = list(row, 'impacts').find((one) => text(one, 'softwareQuality') === 'SECURITY')
          const message = text(row, 'message')
          const finding: IncomingFinding = {
            rule, key: issue, severity: severityOf(text(impact, 'severity'), text(row, 'severity')), confidence: 'likely', title: name ?? message ?? rule ?? 'A weakness', description: message, cwe: [...new Set([...cwe, ...cwesOf(list(row, 'tags').map(String))])],
            path: pathOf(json, text(row, 'component')), startLine: lineOf(row, 'textRange', 'startLine') ?? lineOf(row, 'line'), endLine: lineOf(row, 'textRange', 'endLine') ?? lineOf(row, 'line'), url: pageOf(project.key, issue, false), lookedAt: looked,
          }
          return [{ key: issue, number: rule, url: finding.url!, finding }]
        })
        const isMore = page * PAGE < Math.min(MOST_ROWS, Number(text(json, 'paging', 'total') ?? text(json, 'total') ?? 0)) && rows.length > 0
        return { entries, next: isMore ? `issues:${page + 1}` : 'hotspots:1' }
      }
      const { status, json } = await get('hotspots', 'hotspots/search', { projectKey: project.key, status: 'TO_REVIEW', ps: String(PAGE), p: String(page) }, [403, 404])
      // a server of before 8.2 has none, and a key may see issues only
      if (status >= 300) return { entries: [], next: null }
      const rows = list(json, 'hotspots')
      const entries = rows.flatMap((row) => {
        const spot = text(row, 'key')
        if (!spot) return []
        const rule = text(row, 'ruleKey')
        const category = text(row, 'securityCategory')
        const cwe = SPOT_CWE[category ?? '']
        const finding: IncomingFinding = {
          rule: rule ?? category, key: `${HOTSPOT}${spot}`, severity: severityOf(text(row, 'vulnerabilityProbability')), confidence: 'unsure', title: text(row, 'message') ?? 'A place to look at',
          ...(cwe ? { cwe: [cwe] } : {}), path: pathOf(json, text(row, 'component')), startLine: lineOf(row, 'textRange', 'startLine') ?? lineOf(row, 'line'), endLine: lineOf(row, 'textRange', 'endLine') ?? lineOf(row, 'line'),
          url: pageOf(project.key, spot, true), lookedAt: looked,
        }
        return [{ key: `${HOTSPOT}${spot}`, number: rule, url: finding.url!, finding }]
      })
      return { entries, next: page * PAGE < Math.min(MOST_ROWS, Number(text(json, 'paging', 'total') ?? 0)) && rows.length > 0 ? `hotspots:${page + 1}` : null }
    },

    async look(_project, keys) {
      const now = new Map<string, ThereNow>()
      const issues = keys.filter((one) => !one.startsWith(HOTSPOT)).slice(0, KEYS_AT_ONCE)
      if (issues.length > 0) {
        const { json } = await get('look', 'issues/search', { issues: issues.join(','), ps: String(PAGE), p: '1', additionalFields: 'comments', ...inOrganization })
        for (const row of list(json, 'issues')) now.set(text(row, 'key')!, issueNow(row))
        // it was asked by its key, and the server knows none
        for (const one of issues) if (!now.has(one)) now.set(one, { state: 'gone', said: null, until: null })
      }
      for (const one of keys.filter((key) => key.startsWith(HOTSPOT)).slice(0, KEYS_AT_ONCE)) {
        const { status, json } = await get('look', 'hotspots/show', { hotspot: one.slice(HOTSPOT.length) }, [404])
        now.set(one, status === 404 ? { state: 'gone', said: null, until: null } : hotspotNow(json))
      }
      return now
    },

    async say(project, entry, { state, reason }) {
      if (entry.startsWith(HOTSPOT)) {
        const hotspot = entry.slice(HOTSPOT.length)
        const review: Record<string, string> = state === 'open' ? { status: 'TO_REVIEW' } : { status: 'REVIEWED', resolution: state === 'accepted' ? 'ACKNOWLEDGED' : 'SAFE' }
        await post('say', 'hotspots/change_status', { hotspot, ...review, ...(reason ? { comment: reason } : {}) })
        return
      }
      await post('say', 'issues/do_transition', { issue: entry, transition: state === 'open' ? 'reopen' : state === 'accepted' ? 'accept' : 'falsepositive' })
      if (reason) await post('say_why', 'issues/add_comment', { issue: entry, text: reason })
      void project
    },
  }

  /** The branch that the server calls the main one. */
  async function mainBranch(project: string): Promise<string | null> {
    const { json } = await get('branches', 'project_branches/list', { project }, [400, 403, 404])
    return text(list(json, 'branches').find((one) => (one as { isMain?: unknown }).isMain === true), 'name')
  }
  /** The repository that the project is bound to; null when nobody bound it, or the key may not see it. */
  async function boundTo(project: string): Promise<string | null> {
    if (account) {
      const { json } = await get('binding', 'navigation/component', { component: project }, [400, 403, 404])
      return text(json, 'alm', 'url')
    }
    // `url` is where the server reaches the Git host's interface, not the repository
    const { json } = await get('binding', 'alm_settings/get_binding', { project }, [400, 403, 404])
    const [repository, slug] = [text(json, 'repository'), text(json, 'slug')]
    if (!repository) return null
    const host = text(json, 'alm')
    return host === 'gitlab' ? `${GITLAB_ID}${repository}` : host?.startsWith('bitbucket') && slug ? `${repository}/${slug}` : repository
  }
}

/** What a place to look at is about, by the server's own word for it, where that names one kind of weakness: the search answers with the word, not with the CWE. */
const SPOT_CWE: Readonly<Record<string, number>> = {
  'buffer-overflow': 120, 'command-injection': 78, csrf: 352, 'encrypt-data': 319, 'http-response-splitting': 113, 'ldap-injection': 90, 'log-injection': 117, 'object-injection': 502, 'open-redirect': 601,
  'path-traversal-injection': 22, rce: 94, 'sql-injection': 89, ssrf: 918, 'weak-cryptography': 327, 'xpath-injection': 643, xss: 79, xxe: 611,
}

/** The numbers in the text of a rule: `CWE-89`. */
const cweIn = (html: string | null): string[] => (html ? [...html.matchAll(/CWE-\d{1,5}/g)].map(([word]) => word) : [])
