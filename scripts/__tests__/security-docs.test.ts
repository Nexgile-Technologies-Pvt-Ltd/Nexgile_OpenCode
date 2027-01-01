/**
 * OPS-05 (#481), first milestone: the security documents of the hosted products.
 *
 * - `docs/security/threat-model.md`: components, a Mermaid data-flow diagram, trust boundaries,
 *   threats with an owner issue, a test and a launch flag, STRIDE entries per component, accepted risks.
 * - `docs/security/vulnerability-management.md`: severity, fix deadlines, exceptions, monthly review log.
 * - `docs/security/review-checklist.md`: the pull request checklist for security-relevant paths.
 * - `.github/CODEOWNERS`: the security-relevant paths, each owned by `@nexgileweb` (the owner's decision on #436).
 * - `docs/runbooks/security-incident.md`: the four incident cases.
 *
 * `checkSecurityDocs` returns one message per problem; the fixture cases change one thing in the real
 * documents and expect exactly that problem.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync, statSync } from 'fs'
import { dirname, join, normalize, resolve } from 'path'
import { renderMermaidSVG } from 'beautiful-mermaid'

const ROOT = resolve(import.meta.dir, '..', '..')

export interface SecurityDocs {
  threatModel: string
  vulnerabilityManagement: string
  reviewChecklist: string
  codeowners: string
  incidentRunbook: string
}

export const DOC_PATHS: Record<keyof SecurityDocs, string> = {
  threatModel: 'docs/security/threat-model.md',
  vulnerabilityManagement: 'docs/security/vulnerability-management.md',
  reviewChecklist: 'docs/security/review-checklist.md',
  codeowners: '.github/CODEOWNERS',
  incidentRunbook: 'docs/runbooks/security-incident.md',
}

/**
 * The plan's issue IDs (tracking issue #367): every prefix runs from 01 to this number. Issues added after the plan
 * (PLT-19 #568, PLT-20 #569, RUN-20 to RUN-22, OPS-17) count: the threat model names PLT-20's key providers. SRC is the
 * plan of #850: the relay (SRC-10, #913) is a component of its own. MCH is the epic #2297 of the plan #2293: machines of a customer
 * (MCH-9, #2334) are one, too, and the sign-in to a customer's cloud (MCH-13, #2338) is a threat of its own. CTL is the epic #2303 of the same plan: people sign in to a source themselves (CTL-7, #2387).
 * CLI is the epic #2302 there: SSH and ports from people's own computers (CLI-4, #2373). Their numbers have one digit.
 */
export const PLAN_ISSUES: Record<string, number> = {
  FND: 8,
  DSK: 17,
  PLT: 20,
  RUN: 22,
  WEB: 18,
  SPC: 18,
  SAG: 9,
  HND: 6,
  OPS: 17,
  SRC: 17,
  MCH: 13,
  CTL: 14,
  CLI: 11,
}

const PLAN_ID = new RegExp(`\\b(${Object.keys(PLAN_ISSUES).join('|')})-(\\d{1,2})\\b`, 'g')

/** OPS-05 step 1: the components the threat model must name. */
export const REQUIRED_COMPONENTS = [
  'Web app',
  'platform-api REST',
  'Gateway',
  'Runner',
  'PostgreSQL',
  'Object storage',
  'Key management and secrets',
  'GitHub App and webhooks',
  'Platform-to-runner calls',
  'Organisation single sign-on',
  'OAuth server',
  'CI/CD',
  'Co-editing service',
  'Specs MCP endpoint',
  'Public feedback form',
  'Knowledge extract service',
  'Email',
  "Customer's AI providers",
  // SRC-10 (#913) added it after OPS-05
  'Relay',
  // MCH-9 (#2334) added it
  "Program on a customer's own machines",
] as const

/**
 * OPS-05 step 1's threat table: the owner issues each mitigation and each test must name.
 * `accepted` means the test column points to an accepted risk instead.
 */
export const REQUIRED_THREATS: Record<string, { mitigation: string[]; test: string[] | 'accepted' }> = {
  T1: { mitigation: ['PLT-04'], test: ['PLT-04', 'OPS-12'] },
  T2: { mitigation: ['OPS-11', 'RUN-09'], test: ['RUN-09', 'OPS-12'] },
  T3: { mitigation: ['RUN-05', 'RUN-09'], test: ['OPS-12'] },
  T4: {
    mitigation: ['PLT-05', 'RUN-03', 'RUN-01', 'PLT-09', 'RUN-04', 'PLT-03', 'WEB-10', 'OPS-04', 'OPS-07'],
    test: ['OPS-07', 'OPS-12'],
  },
  T5: { mitigation: ['OPS-11', 'RUN-09'], test: ['OPS-12'] },
  T6: { mitigation: ['OPS-05', 'OPS-03'], test: ['OPS-05'] },
  T7: { mitigation: ['OPS-13'], test: ['OPS-13'] },
  T8: { mitigation: ['PLT-03', 'OPS-13'], test: ['OPS-15'] },
  T9: { mitigation: ['WEB-10', 'SPC-03'], test: ['OPS-15'] },
  T10: { mitigation: ['HND-06', 'HND-01'], test: ['OPS-12'] },
  T11: { mitigation: ['OPS-02', 'OPS-03'], test: ['OPS-05'] },
  T12: { mitigation: ['OPS-06', 'OPS-07'], test: ['OPS-06', 'OPS-07'] },
  T13: { mitigation: ['PLT-05'], test: ['PLT-05'] },
  T14: { mitigation: ['OPS-02'], test: ['OPS-05'] },
  T15: { mitigation: ['PLT-08', 'OPS-13'], test: ['OPS-08'] },
  T16: { mitigation: ['PLT-17'], test: ['PLT-17', 'OPS-12'] },
  T17: { mitigation: ['PLT-18'], test: ['PLT-18', 'OPS-15'] },
  T18: { mitigation: ['PLT-15', 'RUN-01', 'PLT-09'], test: ['PLT-15', 'RUN-01', 'OPS-12'] },
  T19: { mitigation: ['PLT-09', 'OPS-02'], test: 'accepted' },
  T20: { mitigation: ['SAG-05'], test: ['SAG-05', 'OPS-12', 'OPS-15'] },
}

/** OPS-05 step 1: the accepted risks, by the threat each one covers. */
export const REQUIRED_ACCEPTED_RISKS = ['T19', 'T16']

export const STRIDE_HEADER =
  '| Component | Spoofing | Tampering | Repudiation | Information disclosure | Denial of service | Elevation of privilege |'
export const THREATS_HEADER = '| # | Threat | Components | Mitigation (owner) | Test (owner) | Launch |'
export const COMPONENTS_HEADER = '| # | Component | What it is | Owner issues |'
export const BOUNDARIES_HEADER = '| # | Boundary | Crossed by | What is checked there |'
export const ACCEPTED_HEADER = '| # | Risk | Threats | Until | Signed by | Review by |'
export const LAUNCH_FLAGS = ['blocking', 'after launch']

/** OPS-05 step 4. */
export const FIX_DEADLINES: [string, string][] = [
  ['Critical', '7 days'],
  ['High', '30 days'],
  ['Medium', '90 days'],
  ['Low', 'best effort'],
]

/**
 * OPS-05 step 6: the review checklist's topics. Each needs an item whose bold title matches `title`
 * and whose text names `mentions`.
 */
export const CHECKLIST_TOPICS: { topic: string; title: RegExp; mentions: string }[] = [
  { topic: 'authorisation on every new route', title: /authorisation on every new route/i, mentions: 'PLT-04' },
  { topic: 'input validation with the shared schemas', title: /shared schemas/i, mentions: 'packages/platform-client/src/schemas' },
  { topic: 'no secrets in logs', title: /no secrets in logs/i, mentions: 'redaction.ts' },
  { topic: 'egress and SSRF', title: /egress and SSRF/i, mentions: 'RUN-09' },
  { topic: 'rate limit set', title: /rate limit set/i, mentions: 'OPS-13' },
  { topic: 'tests in OPS-12 updated', title: /tests updated/i, mentions: 'OPS-12' },
]

/**
 * OPS-05 step 6: the CODEOWNERS paths, `modules/{...}` written out (CODEOWNERS has no braces), plus the
 * security-relevant folders later issues added (`modules/orgs`: PLT-04, organisations, members and invitations;
 * the migration runner and its expand-and-contract rules, `scripts/deploy`, and `deploy/promotions`, whose pull requests
 * promote a manifest to production: OPS-03; the relay in a customer's network, with what it is asked here: SRC-10;
 * the program on a customer's own machines, with its connection here: MCH-9;
 * the parts of the agent Runtime that decide about an action, and that hold identities: AFD-2).
 */
export const REQUIRED_OWNER_PATTERNS = [
  'apps/platform-api/src/auth/**',
  'apps/platform-api/src/authz/**',
  'apps/platform-api/src/http/**',
  'apps/platform-api/src/audit/**',
  ...['identity', 'orgs', 'gateway', 'runners', 'keys', 'storage', 'sso', 'oauth', 'git'].map(
    m => `apps/platform-api/src/modules/${m}/**`,
  ),
  'apps/platform-api/scripts/keys.ts',
  'apps/platform-api/scripts/github-token.ts',
  'apps/platform-api/src/mcp/**',
  'apps/platform-api/src/admin/**',
  'packages/agent-runtime/src/gateway/**',
  'packages/agent-runtime/src/identity/**',
  'packages/platform-client/src/internal/**',
  'packages/db/migrations/**',
  'packages/db/src/migrate.ts',
  'packages/db/src/migration-rules.ts',
  'scripts/deploy/**',
  'apps/cloud-runner/**',
  'apps/relay/**',
  'apps/platform-api/src/relay/**',
  'apps/own-machine/**',
  'apps/platform-api/src/modules/own-machines/**',
  'infra/**',
  '.github/workflows/**',
  'deploy/promotions/**',
]

export const OWNERS_WAITING = '# owners: waiting for Aryan'

/** The code owner of every security-relevant path: the owner's decision on OPS-03 (#436, 2026-12-09). */
export const CODE_OWNER = '@nexgileweb'

/** OPS-05 step 7: each case's heading and what it must point to. */
export const INCIDENT_CASES: { heading: string; mentions: string[] }[] = [
  { heading: '### A leaked secret', mentions: ['docs/cloud/infrastructure.md', 'restore-secrets.md', 'audit log'] },
  {
    heading: '### A suspected cross-tenant exposure',
    mentions: ["OPS-10's pause rule", 'OPS-07', 'docs/runbooks/data-breach.md'],
  },
  { heading: '### A compromised CI or deploy role', mentions: ['OPS-02', 'OIDC', 'deployments'] },
  { heading: '### A vulnerability being exploited', mentions: ['OPS-16', 'kill switch', 'vulnerability-management.md'] },
]
export const INCIDENT_MENTIONS = ['SEV2', 'docs/runbooks/incident-response.md', 'docs/runbooks/game-days.md']

const SECRET_PATTERNS: { label: string; re: RegExp }[] = [
  { label: '-----BEGIN', re: /-----BEGIN/ },
  { label: 'ghp_', re: /ghp_/ },
  { label: 'ghs_', re: /ghs_[A-Za-z0-9]{20}/ },
  { label: 'github_pat_', re: /github_pat_/ },
  { label: 'sk-ant-', re: /sk-ant-/ },
  { label: 'sk- key', re: /\bsk-[A-Za-z0-9]{20,}/ },
  { label: 'AKIA key id', re: /AKIA[A-Z0-9]{16}/ },
  { label: 'Slack token', re: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
]

const EM_DASH = '\u2014'
const DATE = /^\d{4}-\d{2}-\d{2}$/

// ── Helpers ─────────────────────────────────────────────────────────────────

/** The body of one `## ` (or deeper) section, up to the next heading of the same or a higher level. */
export function section(text: string, heading: string): string | undefined {
  const lines = text.split('\n')
  const start = lines.findIndex(line => line.trimEnd() === heading)
  if (start === -1) return undefined
  const level = heading.match(/^#+/)?.[0].length ?? 2
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(line => {
    const hashes = line.match(/^(#+) /)?.[1]?.length
    return hashes !== undefined && hashes <= level
  })
  return (end === -1 ? rest : rest.slice(0, end)).join('\n')
}

/** Table rows (cells trimmed) of the first table in `body` whose header line is `header`. */
export function tableRows(body: string, header: string): string[][] | undefined {
  const lines = body.split('\n').map(line => line.trim())
  const at = lines.indexOf(header)
  if (at === -1) return undefined
  const rows: string[][] = []
  for (const line of lines.slice(at + 2)) {
    if (!line.startsWith('|')) break
    rows.push(cells(line))
  }
  return rows
}

function cells(line: string): string[] {
  // A `|` inside backticks belongs to the cell (none today, but keep the split honest).
  const out: string[] = []
  let cell = ''
  let code = false
  for (const ch of line.trim().replace(/^\|/, '').replace(/\|$/, '')) {
    if (ch === '`') code = !code
    if (ch === '|' && !code) {
      out.push(cell.trim())
      cell = ''
    } else cell += ch
  }
  out.push(cell.trim())
  return out
}

function planIds(text: string): string[] {
  return [...text.matchAll(PLAN_ID)].map(m => m[0])
}

function isPlanId(id: string): boolean {
  const [prefix = '', num = ''] = id.split('-')
  const max = PLAN_ISSUES[prefix]
  return max !== undefined && Number(num) >= 1 && Number(num) <= max
}

function ids(text: string, letter: 'C' | 'T' | 'AR' | 'B'): string[] {
  return [...text.matchAll(new RegExp(`\\b${letter}\\d+\\b`, 'g'))].map(m => m[0])
}

/** A `Name: value` line before the first `## ` heading. */
function field(text: string, name: string): string | undefined {
  const at = text.search(/^## /m)
  const head = at === -1 ? text : text.slice(0, at)
  return head.match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'm'))?.[1]?.trim()
}

/** GitHub's heading anchor: lower case, punctuation other than `-` and `_` dropped, spaces to `-`. */
export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')
}

function anchors(text: string): Set<string> {
  const out = new Set<string>()
  let fence = false
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fence = !fence
    const heading = !fence && line.match(/^#{1,6} (.+)$/)
    if (heading) out.add(slug((heading[1] ?? '').replace(/`/g, '')))
  }
  return out
}

function textProblems(name: string, text: string): string[] {
  const problems: string[] = []
  const lines = text.split('\n')
  const dash = lines.findIndex(line => line.includes(EM_DASH))
  if (dash !== -1) problems.push(`${name}: em-dash (U+2014) on line ${dash + 1}; use a comma, colon or parentheses`)
  for (const { label, re } of SECRET_PATTERNS) {
    const at = lines.findIndex(line => re.test(line))
    if (at !== -1) problems.push(`${name}: text that looks like a secret (${label}) on line ${at + 1}`)
  }
  for (const id of new Set(planIds(text))) {
    if (!isPlanId(id)) problems.push(`${name}: ${id} is not an issue of the plan (#367)`)
  }
  return problems
}

/**
 * Relative links (`[text](path)` and `[text](path#anchor)`) must point to a file of the repository
 * and, for a Markdown file, to one of its headings. A file that does not exist yet is named in
 * backticks with its owner issue instead of linked.
 */
function linkProblems(path: string, text: string, root: string, read: (abs: string) => string | undefined): string[] {
  const problems: string[] = []
  let fence = false
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    if (line.startsWith('```')) fence = !fence
    if (fence) return
    for (const m of line.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = m[1] ?? ''
      if (/^[a-z]+:/i.test(target)) continue
      const [file = '', anchor] = target.split('#', 2)
      const abs = file === '' ? join(root, path) : normalize(join(root, dirname(path), file))
      if (!abs.startsWith(root)) {
        problems.push(`${path}: link to ${target} on line ${i + 1} leaves the repository`)
        continue
      }
      const body = read(abs)
      if (body === undefined) {
        problems.push(`${path}: link to ${target} on line ${i + 1}, which does not exist`)
        continue
      }
      if (anchor && abs.endsWith('.md') && !anchors(body).has(anchor)) {
        problems.push(`${path}: link to ${target} on line ${i + 1}, which has no heading #${anchor}`)
      }
    }
  })
  return problems
}

/**
 * The Mermaid subset the data-flow diagram uses, checked strictly so a typo cannot hide behind
 * Mermaid's implicit nodes: `flowchart <dir>`, `subgraph id["label"]` ... `end`, node definitions
 * `id["label"]` / `id[("label")]`, and edges `a --> b` / `a -- "label" --> b` between defined nodes.
 */
export function mermaidProblems(name: string, source: string): string[] {
  const problems: string[] = []
  const lines = source.split('\n')
  const first = lines.findIndex(line => line.trim() !== '')
  if (first === -1 || !/^(?:flowchart|graph) (?:LR|RL|TB|TD|BT)$/.test((lines[first] ?? '').trim())) {
    return [`${name}: the Mermaid diagram does not start with "flowchart <direction>"`]
  }
  const defined = new Set<string>()
  const stack: string[] = []
  const NODE = /^([A-Za-z]\w*)(?:\["[^"]+"\]|\[\("[^"]+"\)\]|\("[^"]+"\))?$/
  const edges: { line: number; ids: string[] }[] = []
  for (let i = first + 1; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim()
    if (line === '') continue
    const sub = line.match(/^subgraph ([A-Za-z]\w*)(?:\["[^"]+"\])?$/)
    if (sub) {
      stack.push(sub[1]!)
      continue
    }
    if (line === 'end') {
      if (stack.pop() === undefined) problems.push(`${name}: Mermaid line ${i + 1} closes a subgraph that is not open`)
      continue
    }
    const parts = line.split(/\s*(?:--\s*"[^"]*"\s*)?-->\s*/)
    const nodes = parts.map(part => part.match(NODE))
    if (nodes.some(node => !node)) {
      problems.push(`${name}: Mermaid line ${i + 1} is not a node, an edge, a subgraph or end: ${line}`)
      continue
    }
    for (const node of nodes) {
      const id = node![1]!
      if (id === 'end') problems.push(`${name}: Mermaid line ${i + 1} names a node "end", which Mermaid refuses`)
      if (node![0] !== id || parts.length === 1) defined.add(id)
      if (parts.length === 1 && node![0] === id) {
        problems.push(`${name}: Mermaid line ${i + 1} names node ${id} without a label or an edge`)
      }
    }
    if (parts.length > 1) edges.push({ line: i + 1, ids: nodes.map(node => node![1]!) })
  }
  if (stack.length > 0) problems.push(`${name}: Mermaid subgraph ${stack.join(', ')} is not closed with end`)
  for (const edge of edges) {
    for (const id of edge.ids) {
      if (!defined.has(id)) problems.push(`${name}: Mermaid line ${edge.line} uses node ${id}, which is not defined`)
    }
  }
  if (problems.length === 0) {
    const error = renderError(source)
    if (error !== undefined) problems.push(`${name}: the Mermaid diagram does not render: ${error}`)
  }
  return problems
}

const rendered = new Map<string, string | undefined>()

/** The renderer's error for `source`, or `undefined` when it renders (cached: the fixtures re-check one diagram). */
function renderError(source: string): string | undefined {
  if (!rendered.has(source)) {
    try {
      renderMermaidSVG(source)
      rendered.set(source, undefined)
    } catch (error) {
      rendered.set(source, (error as Error).message)
    }
  }
  return rendered.get(source)
}

// ── The check ───────────────────────────────────────────────────────────────

interface Threat {
  id: string
  components: string[]
  mitigation: string
  test: string
  launch: string
}

function checkThreatModel(text: string, now: Date): string[] {
  const name = DOC_PATHS.threatModel
  const problems: string[] = []
  const req = (heading: string) => {
    const body = section(text, heading)
    if (body === undefined) problems.push(`${name}: missing section "${heading}"`)
    return body ?? ''
  }

  if (!field(text, 'Status')) problems.push(`${name}: no Status line`)
  if (!field(text, 'Reviewers')) problems.push(`${name}: no Reviewers line`)
  if (!DATE.test(field(text, 'Last changed') ?? '')) problems.push(`${name}: Last changed is not YYYY-MM-DD`)

  // Components
  const componentRows = tableRows(req('## Components'), COMPONENTS_HEADER) ?? []
  if (componentRows.length === 0) problems.push(`${name}: no components table with the header ${COMPONENTS_HEADER}`)
  const components = new Map<string, string>()
  for (const [id = '', component = '', what = '', owners = ''] of componentRows) {
    if (!/^C\d+$/.test(id ?? '')) problems.push(`${name}: component row "${id}" is not C<n>`)
    else if (components.has(id)) problems.push(`${name}: component ${id} is listed twice`)
    else components.set(id, component ?? '')
    if (!what) problems.push(`${name}: component ${id} does not say what it is`)
    const owned = planIds(owners ?? '')
    if (owned.length === 0) problems.push(`${name}: component ${id} has no owner issue`)
  }
  const names = [...components.values()].map(c => c.toLowerCase())
  for (const required of REQUIRED_COMPONENTS) {
    if (!names.includes(required.toLowerCase())) problems.push(`${name}: component "${required}" (OPS-05 step 1) is missing`)
  }

  // Data flow
  const flow = req('## Data flow')
  const blocks = [...flow.matchAll(/```mermaid\n([\s\S]*?)```/g)].map(m => m[1])
  const [block] = blocks
  if (blocks.length !== 1 || block === undefined) {
    problems.push(`${name}: Data flow has ${blocks.length} Mermaid diagrams, not 1`)
  } else {
    problems.push(...mermaidProblems(name, block))
    for (const id of components.keys()) {
      if (!block.includes(`(${id})`)) problems.push(`${name}: the data-flow diagram does not show ${id}`)
    }
  }

  // Trust boundaries
  const boundaries = tableRows(req('## Trust boundaries'), BOUNDARIES_HEADER) ?? []
  if (boundaries.length === 0) problems.push(`${name}: no trust boundaries table with the header ${BOUNDARIES_HEADER}`)
  for (const [id = '', boundary = '', crossed = '', checked = ''] of boundaries) {
    if (!/^B\d+$/.test(id ?? '') || !boundary || !crossed || !checked) {
      problems.push(`${name}: trust boundary row "${id}" needs B<n>, the boundary, what crosses it and what is checked`)
    }
  }

  // Accepted risks (read first: threats point to them)
  const accepted = new Map<string, string[]>()
  const acceptedRows = tableRows(req('## Accepted risks'), ACCEPTED_HEADER) ?? []
  for (const [id = '', risk = '', threats = '', until = '', signed = '', reviewBy = ''] of acceptedRows) {
    if (!/^AR\d+$/.test(id ?? '')) {
      problems.push(`${name}: accepted risk row "${id}" is not AR<n>`)
      continue
    }
    accepted.set(id, ids(threats ?? '', 'T'))
    if (!risk) problems.push(`${name}: accepted risk ${id} does not say what is accepted`)
    if (ids(threats ?? '', 'T').length === 0) problems.push(`${name}: accepted risk ${id} names no threat`)
    if (!until) problems.push(`${name}: accepted risk ${id} does not say until when`)
    if (!signed) problems.push(`${name}: accepted risk ${id} has no Signed by (write "waiting for Aryan")`)
    if (!DATE.test(reviewBy ?? '')) problems.push(`${name}: accepted risk ${id} has no review date (YYYY-MM-DD)`)
    else if (new Date(`${reviewBy}T23:59:59Z`).getTime() < now.getTime()) {
      problems.push(`${name}: accepted risk ${id} was due for review on ${reviewBy}`)
    }
  }
  for (const threat of REQUIRED_ACCEPTED_RISKS) {
    if (![...accepted.values()].some(list => list.includes(threat))) {
      problems.push(`${name}: no accepted risk covers ${threat} (OPS-05 step 1)`)
    }
  }

  // Threats
  const threatRows = tableRows(req('## Threats'), THREATS_HEADER) ?? []
  if (threatRows.length === 0) problems.push(`${name}: no threats table with the header ${THREATS_HEADER}`)
  const threats = new Map<string, Threat>()
  for (const [id = '', threat = '', comps = '', mitigation = '', test = '', launch = ''] of threatRows) {
    if (!/^T\d+$/.test(id ?? '')) {
      problems.push(`${name}: threat row "${id}" is not T<n>`)
      continue
    }
    if (threats.has(id)) problems.push(`${name}: threat ${id} is listed twice`)
    const row: Threat = {
      id,
      components: ids(comps ?? '', 'C'),
      mitigation: mitigation ?? '',
      test: test ?? '',
      launch: launch ?? '',
    }
    threats.set(id, row)
    if (!threat) problems.push(`${name}: threat ${id} does not say what the threat is`)
    if (row.components.length === 0) problems.push(`${name}: threat ${id} names no component`)
    for (const c of row.components) {
      if (!components.has(c)) problems.push(`${name}: threat ${id} names component ${c}, which is not listed`)
    }
    if (planIds(row.mitigation).length === 0) problems.push(`${name}: threat ${id} has no mitigation owner issue`)
    const risks = ids(row.test, 'AR')
    if (planIds(row.test).length === 0 && risks.length === 0) {
      problems.push(`${name}: threat ${id} has no test with an owner issue, and no accepted risk`)
    }
    for (const risk of risks) {
      if (!accepted.get(risk)?.includes(id)) problems.push(`${name}: threat ${id} points to ${risk}, which does not cover it`)
    }
    if (!LAUNCH_FLAGS.includes(row.launch)) {
      problems.push(`${name}: threat ${id} launch flag "${row.launch}" is not ${LAUNCH_FLAGS.join(' or ')}`)
    }
  }
  for (const [id, want] of Object.entries(REQUIRED_THREATS)) {
    const row = threats.get(id)
    if (!row) {
      problems.push(`${name}: threat ${id} (OPS-05 step 1) is missing`)
      continue
    }
    for (const owner of want.mitigation) {
      if (!planIds(row.mitigation).includes(owner)) problems.push(`${name}: threat ${id} mitigation does not name ${owner}`)
    }
    if (want.test === 'accepted') {
      if (ids(row.test, 'AR').length === 0) problems.push(`${name}: threat ${id} test does not point to its accepted risk`)
    } else {
      for (const owner of want.test) {
        if (!planIds(row.test).includes(owner)) problems.push(`${name}: threat ${id} test does not name ${owner}`)
      }
    }
  }
  for (const [risk, list] of accepted) {
    for (const t of list) if (!threats.has(t)) problems.push(`${name}: accepted risk ${risk} names ${t}, which is not a threat`)
  }

  // STRIDE
  const strideRows = tableRows(req('## STRIDE by component'), STRIDE_HEADER)
  if (!strideRows) problems.push(`${name}: no STRIDE table with the header ${STRIDE_HEADER}`)
  const strideById = new Map<string, string[]>()
  for (const row of strideRows ?? []) {
    const match = row[0]?.match(/^(C\d+) (.+)$/)
    if (!match) {
      problems.push(`${name}: STRIDE row "${row[0]}" does not start with C<n> and the component's name`)
      continue
    }
    const [, cid = '', cname = ''] = match
    if (strideById.has(cid)) problems.push(`${name}: component ${cid} has more than one STRIDE row`)
    strideById.set(cid, row.slice(1))
    if (!components.has(cid)) problems.push(`${name}: STRIDE row for ${cid}, which is not a listed component`)
    else if (components.get(cid) !== cname) {
      problems.push(`${name}: STRIDE row ${cid} says "${cname}" but the component is "${components.get(cid)}"`)
    }
    const categories = STRIDE_HEADER.split('|').slice(2, -1).map(c => c.trim())
    if (row.length !== 7) problems.push(`${name}: STRIDE row ${cid} has ${row.length - 1} categories, not 6`)
    categories.forEach((category, i) => {
      const cell = row[i + 1] ?? ''
      const named = ids(cell, 'T')
      if (named.length === 0 && !/^none: \S/.test(cell)) {
        problems.push(`${name}: STRIDE ${cid} ${category} names no threat and no "none: <reason>"`)
      }
      for (const t of named) {
        if (!threats.has(t)) problems.push(`${name}: STRIDE ${cid} ${category} names ${t}, which is not a threat`)
      }
    })
  }
  for (const id of components.keys()) {
    if (!strideById.has(id)) problems.push(`${name}: component ${id} has no STRIDE row`)
  }
  for (const [id, threat] of threats) {
    for (const c of threat.components) {
      const row = strideById.get(c)
      if (row && !row.some(cell => ids(cell, 'T').includes(id))) {
        problems.push(`${name}: threat ${id} names ${c}, but ${c}'s STRIDE row does not name ${id}`)
      }
    }
  }

  // Reviews
  const reviews = tableRows(req('## Reviews'), '| Date | Reviewers | Result |') ?? []
  if (reviews.length === 0) problems.push(`${name}: no review is recorded`)
  for (const [date = ''] of reviews) if (!DATE.test(date ?? '')) problems.push(`${name}: review date "${date}" is not YYYY-MM-DD`)

  return problems
}

function checkVulnerabilityManagement(text: string, now: Date): string[] {
  const name = DOC_PATHS.vulnerabilityManagement
  const problems: string[] = []
  const req = (heading: string) => {
    const body = section(text, heading)
    if (body === undefined) problems.push(`${name}: missing section "${heading}"`)
    return body ?? ''
  }
  if (!field(text, 'Status')) problems.push(`${name}: no Status line`)
  if (!DATE.test(field(text, 'Last changed') ?? '')) problems.push(`${name}: Last changed is not YYYY-MM-DD`)

  const severity = req('## Severity')
  if (!/CVSS/.test(severity) || !/exposure/i.test(severity)) {
    problems.push(`${name}: Severity does not rate from the CVSS base score plus exposure`)
  }

  const deadlines = tableRows(req('## Fix deadlines'), '| Severity | Fixed in production within |') ?? []
  const got = new Map(deadlines.map(([sev, within]) => [sev, within]))
  for (const [sev, within] of FIX_DEADLINES) {
    if (got.get(sev) !== within) problems.push(`${name}: the ${sev} deadline is "${got.get(sev) ?? ''}", not "${within}"`)
  }

  const exceptions = tableRows(
    req('## Exceptions'),
    '| # | Finding | Severity | Owner | Reason and compensating control | Approved by | Expires |',
  )
  if (!exceptions) problems.push(`${name}: no exceptions table with Owner and Expires columns`)
  for (const [id = '', , sev = '', owner = '', , approved = '', expires = ''] of exceptions ?? []) {
    if (!owner) problems.push(`${name}: exception ${id} has no owner`)
    if (!DATE.test(expires ?? '')) problems.push(`${name}: exception ${id} has no expiry date (YYYY-MM-DD)`)
    else if (new Date(`${expires}T23:59:59Z`).getTime() < now.getTime()) {
      problems.push(`${name}: exception ${id} expired on ${expires}`)
    }
    if (/^(critical|high)$/i.test(sev ?? '') && !/aryan/i.test(approved ?? '')) {
      problems.push(`${name}: exception ${id} is ${sev} and needs Aryan's approval`)
    }
  }

  const monthly = req('## Monthly review')
  for (const topic of ['Open findings', 'Exceptions', 'Dependency updates', 'Access']) {
    if (!monthly.includes(`**${topic}:**`)) problems.push(`${name}: the monthly review does not cover "${topic}"`)
  }

  const log = tableRows(
    req('## Log'),
    '| Date | Reviewer | Open findings (critical, high, medium, low) | Past deadline | Exceptions expiring | Dependency updates | Access changes | Notes |',
  )
  if (!log) problems.push(`${name}: no log table for the monthly review`)
  for (const [date = '', reviewer = ''] of log ?? []) {
    if (!DATE.test(date ?? '')) problems.push(`${name}: log date "${date}" is not YYYY-MM-DD`)
    if (!reviewer) problems.push(`${name}: log row ${date} has no reviewer`)
  }
  return problems
}

function checkReviewChecklist(text: string): string[] {
  const name = DOC_PATHS.reviewChecklist
  const problems: string[] = []
  const body = section(text, '## The checklist')
  if (body === undefined) return [`${name}: missing section "## The checklist"`]
  const items = body.split('\n').filter(line => /^\d+\. \*\*[^*]+\*\*/.test(line))
  for (const { topic, title, mentions } of CHECKLIST_TOPICS) {
    const item = items.find(line => title.test(line.match(/^\d+\. \*\*([^*]+)\*\*/)?.[1] ?? ''))
    if (!item) problems.push(`${name}: no checklist item for "${topic}"`)
    else if (!item.includes(mentions)) problems.push(`${name}: the item for "${topic}" does not name ${mentions}`)
  }
  const also = section(text, '## Also in the same pull request') ?? ''
  if (!also.includes('threat-model.md')) problems.push(`${name}: does not ask for the threat model to be updated`)
  if (!also.includes('CODEOWNERS')) problems.push(`${name}: does not ask for a CODEOWNERS line for a new folder`)
  return problems
}

function checkCodeowners(text: string): string[] {
  const name = DOC_PATHS.codeowners
  const problems: string[] = []
  const lines = text.split('\n')
  const entries: { line: number; pattern: string; owners: string[] }[] = []
  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) return
    const [pattern = '', ...owners] = line.split(/\s+/)
    entries.push({ line: i + 1, pattern, owners })
  })
  const seen = new Set<string>()
  for (const { line, pattern, owners } of entries) {
    const bare = pattern.replace(/^\//, '')
    if (seen.has(bare)) problems.push(`${name}: ${pattern} is listed twice`)
    seen.add(bare)
    if (/[{}[\]]/.test(pattern) || pattern.startsWith('!') || pattern.includes('\\')) {
      problems.push(`${name}: line ${line} (${pattern}) uses syntax CODEOWNERS does not support (braces, brackets, ! or escapes)`)
    }
    for (const owner of owners) {
      if (!/^@[A-Za-z0-9-]+(?:\/[A-Za-z0-9._-]+)?$/.test(owner) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(owner)) {
        problems.push(`${name}: line ${line} owner "${owner}" is not @user, @org/team or an email address`)
      }
    }
  }
  for (const required of REQUIRED_OWNER_PATTERNS) {
    if (!seen.has(required)) problems.push(`${name}: ${required} (OPS-05 step 6) is missing`)
  }
  const unowned = entries.filter(e => e.owners.length === 0)
  const waiting = lines.findIndex(line => line.trim() === OWNERS_WAITING)
  if (unowned.length > 0) {
    if (waiting === -1) problems.push(`${name}: ${unowned.length} patterns have no owner and "${OWNERS_WAITING}" is missing`)
    else if (waiting > unowned[0]!.line - 1) {
      problems.push(`${name}: "${OWNERS_WAITING}" must come before the first pattern without an owner`)
    }
  } else if (waiting !== -1) {
    problems.push(`${name}: every pattern has an owner; remove "${OWNERS_WAITING}"`)
  }
  return problems
}

function checkIncidentRunbook(text: string): string[] {
  const name = DOC_PATHS.incidentRunbook
  const problems: string[] = []
  if (!field(text, 'Status')) problems.push(`${name}: no Status line`)
  for (const mention of INCIDENT_MENTIONS) {
    if (!text.includes(mention)) problems.push(`${name}: does not mention ${mention}`)
  }
  for (const heading of ['## Who does what', '## Keep the evidence first', '## After the incident', '## Exercises']) {
    if (section(text, heading) === undefined) problems.push(`${name}: missing section "${heading}"`)
  }
  for (const { heading, mentions } of INCIDENT_CASES) {
    const body = section(text, heading)
    if (body === undefined) {
      problems.push(`${name}: missing case "${heading}"`)
      continue
    }
    if (!/^1\. /m.test(body)) problems.push(`${name}: case "${heading}" has no numbered steps`)
    for (const mention of mentions) {
      if (!body.includes(mention)) problems.push(`${name}: case "${heading}" does not mention ${mention}`)
    }
  }
  return problems
}

/**
 * Every problem in the security documents, one message each, prefixed with the file it is in.
 * `[]` means they are complete. `now` decides whether a review date or an exception has passed.
 */
export function checkSecurityDocs(
  docs: SecurityDocs,
  options: { now?: Date; root?: string; read?: (abs: string) => string | undefined } = {},
): string[] {
  const now = options.now ?? new Date()
  const root = options.root ?? ROOT
  const read =
    options.read ??
    ((abs: string) => (existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, 'utf-8') : undefined))
  const problems = [
    ...checkThreatModel(docs.threatModel, now),
    ...checkVulnerabilityManagement(docs.vulnerabilityManagement, now),
    ...checkReviewChecklist(docs.reviewChecklist),
    ...checkCodeowners(docs.codeowners),
    ...checkIncidentRunbook(docs.incidentRunbook),
  ]
  for (const key of Object.keys(DOC_PATHS) as (keyof SecurityDocs)[]) {
    const path = DOC_PATHS[key]
    problems.push(...textProblems(path, docs[key]))
    if (path.endsWith('.md')) {
      // A link into one of the checked documents reads its current text, so fixtures are honoured.
      const own = (abs: string) => {
        const match = (Object.keys(DOC_PATHS) as (keyof SecurityDocs)[]).find(k => join(root, DOC_PATHS[k]) === abs)
        return match ? docs[match] : read(abs)
      }
      problems.push(...linkProblems(path, docs[key], root, own))
    }
  }
  return problems
}

export function readSecurityDocs(root = ROOT): SecurityDocs {
  const out = {} as SecurityDocs
  for (const key of Object.keys(DOC_PATHS) as (keyof SecurityDocs)[]) {
    out[key] = readFileSync(join(root, DOC_PATHS[key]), 'utf-8')
  }
  return out
}

// ── Real documents ──────────────────────────────────────────────────────────

describe('security documents (real files)', () => {
  const docs = readSecurityDocs()

  it('are complete: checkSecurityDocs reports nothing', () => {
    expect(checkSecurityDocs(docs)).toEqual([])
  })

  it('the threat model names every component of OPS-05 step 1, each with a full STRIDE row', () => {
    const rows = tableRows(section(docs.threatModel, '## STRIDE by component') ?? '', STRIDE_HEADER) ?? []
    expect(rows.map(row => (row[0] ?? '').replace(/^C\d+ /, ''))).toEqual([...REQUIRED_COMPONENTS])
    for (const row of rows) {
      expect({ row: row[0], cells: row.length, empty: row.filter(c => c === '').length }).toEqual({
        row: row[0],
        cells: 7,
        empty: 0,
      })
    }
  })

  it('the threat model has T1 to T20 of OPS-05 step 1, each flagged for launch', () => {
    const rows = tableRows(section(docs.threatModel, '## Threats') ?? '', THREATS_HEADER) ?? []
    const byId = new Map(rows.map(row => [row[0], row]))
    for (const id of Object.keys(REQUIRED_THREATS)) {
      expect({ id, launch: LAUNCH_FLAGS.includes(byId.get(id)?.[5] ?? '') }).toEqual({ id, launch: true })
    }
  })

  it("the accepted risks: AR1 signed for staging only (the owner's decision on #481), AR2 waiting for Aryan; each with a review date", () => {
    const rows = tableRows(section(docs.threatModel, '## Accepted risks') ?? '', ACCEPTED_HEADER) ?? []
    expect(rows.map(row => row[2])).toEqual(['T19', 'T16'])
    expect(rows[0]![1]).toContain('Staging only: production refuses the `local` provider at startup (PLT-20')
    expect(rows[0]![4]).toStartWith('Aryan (owner), delegated to dev209, 2026-12-03, for staging only')
    expect(rows[1]![4]).toBe('waiting for Aryan')
    for (const row of rows) expect(row[5]).toMatch(DATE)
  })

  it('the vulnerability deadlines are 7, 30 and 90 days and best effort', () => {
    const rows = tableRows(section(docs.vulnerabilityManagement, '## Fix deadlines') ?? '', '| Severity | Fixed in production within |')
    expect(rows).toEqual(FIX_DEADLINES)
  })

  it('CODEOWNERS lists the OPS-05 paths, each owned by @nexgileweb alone, and no longer waits for owners', () => {
    const lines = docs.codeowners.split('\n')
    expect(lines).not.toContain(OWNERS_WAITING)
    const entries = lines.filter(line => line.trim() !== '' && !line.startsWith('#')).map(line => line.trim().split(/\s+/))
    for (const required of REQUIRED_OWNER_PATTERNS) expect(entries.map(([pattern]) => pattern)).toContain(`/${required}`)
    for (const [pattern, ...owners] of entries) expect({ pattern, owners }).toEqual({ pattern, owners: [CODE_OWNER] })
    expect(entries.map(([pattern]) => pattern)).toContain('/.github/CODEOWNERS')
  })

  it('the incident runbook has the four cases of OPS-05 step 7', () => {
    const headings = docs.incidentRunbook.split('\n').filter(line => line.startsWith('### '))
    expect(headings).toEqual(INCIDENT_CASES.map(c => c.heading))
  })

  it('the data-flow diagram renders with the renderer the app uses', () => {
    const block = docs.threatModel.match(/```mermaid\n([\s\S]*?)```/)?.[1] ?? ''
    expect(renderMermaidSVG(block)).toContain('<svg')
  })
})

// ── Fixture cases: each change gives exactly its own problem ───────────────

describe('checkSecurityDocs fixture cases', () => {
  const real = readSecurityDocs()
  const NOW = new Date('2026-12-01T00:00:00Z')
  const run = (change: Partial<SecurityDocs>, now = NOW) => checkSecurityDocs({ ...real, ...change }, { now })
  const replace = (key: keyof SecurityDocs, from: string | RegExp, to: string): Partial<SecurityDocs> => {
    const before = real[key]
    const after = before.replace(from, to)
    if (after === before) throw new Error(`fixture: ${String(from)} not found in ${DOC_PATHS[key]}`)
    return { [key]: after }
  }
  const TM = DOC_PATHS.threatModel
  const VM = DOC_PATHS.vulnerabilityManagement
  const RC = DOC_PATHS.reviewChecklist
  const CO = DOC_PATHS.codeowners
  const IR = DOC_PATHS.incidentRunbook
  const lineOf = (text: string, needle: string) => text.split('\n').findIndex(line => line.includes(needle)) + 1

  it('accepts the real documents on a fixed date', () => {
    expect(run({})).toEqual([])
  })

  describe('threat model', () => {
    it('reports a required component that is missing', () => {
      const change = replace('threatModel', '| C17 | Email |', '| C17 | Mail |')
      const text = change.threatModel!
      const fixed = text.replace('| C17 Email |', '| C17 Mail |')
      expect(run({ threatModel: fixed })).toEqual([`${TM}: component "Email" (OPS-05 step 1) is missing`])
    })

    it('reports a component without a STRIDE row', () => {
      const change = replace('threatModel', /\n\| C18 Customer's AI providers \|[^\n]*/, '')
      expect(run(change)).toEqual([
        `${TM}: component C18 has no STRIDE row`,
      ])
    })

    it('reports a STRIDE row whose name differs from the component', () => {
      expect(run(replace('threatModel', '| C3 Gateway |', '| C3 Gateways |'))).toEqual([
        `${TM}: STRIDE row C3 says "Gateways" but the component is "Gateway"`,
      ])
    })

    it('reports an empty STRIDE cell', () => {
      expect(run(replace('threatModel', '| C14 Specs MCP endpoint | T10 | T3 |', '| C14 Specs MCP endpoint | T10 |  |'))).toEqual([
        `${TM}: STRIDE C14 Tampering names no threat and no "none: <reason>"`,
        `${TM}: threat T3 names C14, but C14's STRIDE row does not name T3`,
      ])
    })

    it('reports "none" without a reason', () => {
      expect(
        run(replace('threatModel', '| none: called only by platform-api |', '| none |')),
      ).toEqual([`${TM}: STRIDE C16 Spoofing names no threat and no "none: <reason>"`])
    })

    it('reports a STRIDE cell that names an unknown threat', () => {
      expect(run(replace('threatModel', '| C11 OAuth server | T10 |', '| C11 OAuth server | T10, T99 |'))).toEqual([
        `${TM}: STRIDE C11 Spoofing names T99, which is not a threat`,
      ])
    })

    it('reports a required threat that is missing', () => {
      const change = replace('threatModel', /\n\| T13 \|[^\n]*/, '')
      expect(run(change)).toEqual([
        `${TM}: threat T13 (OPS-05 step 1) is missing`,
        `${TM}: STRIDE C8 Spoofing names T13, which is not a threat`,
        `${TM}: STRIDE C8 Tampering names T13, which is not a threat`,
      ])
    })

    it('reports a threat without a launch flag', () => {
      expect(run(replace('threatModel', /(\| T7 \|[^\n]*\| )blocking \|/, '$1 |'))).toEqual([
        `${TM}: threat T7 launch flag "" is not blocking or after launch`,
      ])
    })

    it('reports a launch flag that is not one of the two', () => {
      expect(run(replace('threatModel', /(\| T7 \|[^\n]*\| )blocking \|/, '$1launch-blocking |'))).toEqual([
        `${TM}: threat T7 launch flag "launch-blocking" is not blocking or after launch`,
      ])
    })

    it('reports a mitigation without an owner issue', () => {
      expect(run(replace('threatModel', '| caps, abuse detection and suspension (OPS-13) |', '| caps, abuse detection and suspension |'))).toEqual([
        `${TM}: threat T7 has no mitigation owner issue`,
        `${TM}: threat T7 mitigation does not name OPS-13`,
      ])
    })

    it('reports a test without an owner issue or accepted risk', () => {
      expect(run(replace('threatModel', '| webhook tests (PLT-05, `apps/', '| webhook tests (`apps/'))).toEqual([
        `${TM}: threat T13 has no test with an owner issue, and no accepted risk`,
        `${TM}: threat T13 test does not name PLT-05`,
      ])
    })

    it("reports a required owner missing from a threat's mitigation", () => {
      expect(run(replace('threatModel', 'one RBAC check per endpoint (PLT-04), non-guessable ids', 'one RBAC check per endpoint (PLT-02), non-guessable ids'))).toEqual([
        `${TM}: threat T1 mitigation does not name PLT-04`,
      ])
    })

    it('reports an owner that is not an issue of the plan', () => {
      const change = replace('threatModel', '| webhook tests (PLT-05, `apps/', '| webhook tests (PLT-05, PLT-99, `apps/')
      expect(run(change)).toEqual([`${TM}: PLT-99 is not an issue of the plan (#367)`])
    })

    it('reports a threat naming a component that is not listed', () => {
      expect(run(replace('threatModel', '| Spoofed GitHub webhooks | C8 |', '| Spoofed GitHub webhooks | C8, C42 |'))).toEqual([
        `${TM}: threat T13 names component C42, which is not listed`,
      ])
    })

    it("reports a threat whose component's STRIDE row does not name it", () => {
      expect(run(replace('threatModel', '| Spoofed GitHub webhooks | C8 |', '| Spoofed GitHub webhooks | C8, C17 |'))).toEqual([
        `${TM}: threat T13 names C17, but C17's STRIDE row does not name T13`,
      ])
    })

    it('reports a threat pointing to an accepted risk that does not cover it', () => {
      expect(run(replace('threatModel', '| accepted risk in staging only (AR1);', '| accepted risk in staging only (AR2);'))).toEqual([
        `${TM}: threat T19 points to AR2, which does not cover it`,
      ])
    })

    it('reports an accepted risk without a review date', () => {
      expect(run(replace('threatModel', '| waiting for Aryan | 2027-03-01 |', '| waiting for Aryan |  |'))).toEqual([
        `${TM}: accepted risk AR2 has no review date (YYYY-MM-DD)`,
      ])
    })

    it('reports an accepted risk whose review date has passed', () => {
      expect(run({}, new Date('2027-03-02T00:00:00Z'))).toEqual([
        `${TM}: accepted risk AR1 was due for review on 2027-03-01`,
        `${TM}: accepted risk AR2 was due for review on 2027-03-01`,
      ])
    })

    it('accepts an accepted risk on its review date', () => {
      expect(run({}, new Date('2027-03-01T12:00:00Z'))).toEqual([])
    })

    it('reports an accepted risk without Signed by', () => {
      expect(run(replace('threatModel', /\| T19 \| (staging runs PLT-20's key provider[^|]*)\| Aryan \(owner\)[^|]*\|/, '| T19 | $1|  |'))).toEqual([
        `${TM}: accepted risk AR1 has no Signed by (write "waiting for Aryan")`,
      ])
    })

    it('reports a missing accepted risk for T16', () => {
      const change = replace('threatModel', /\n\| AR2 \|[^\n]*/, '')
      expect(run(change)).toEqual([`${TM}: no accepted risk covers T16 (OPS-05 step 1)`])
    })

    it('reports a component missing from the data-flow diagram', () => {
      expect(run(replace('threatModel', 'mail["Email (C17)"]', 'mail["Email"]'))).toEqual([
        `${TM}: the data-flow diagram does not show C17`,
      ])
    })

    it('reports a diagram edge to a node that is not defined', () => {
      expect(run(replace('threatModel', '  api --> mail\n', '  api --> mailer\n'))).toEqual([
        `${TM}: Mermaid line ${lineIn(real.threatModel, '  api --> mail')} uses node mailer, which is not defined`,
      ])
    })

    it('reports a subgraph that is not closed', () => {
      const text = real.threatModel.replace(/(subgraph cicd\["CI\/CD \(C12\)"\]\n(?:.*\n){2})  end\n/, '$1')
      expect(text).not.toBe(real.threatModel)
      expect(run({ threatModel: text })).toEqual([`${TM}: Mermaid subgraph cicd is not closed with end`])
    })

    it('reports a line the diagram check does not understand', () => {
      expect(run(replace('threatModel', '  api --> mail\n', '  api ==> mail\n'))).toEqual([
        `${TM}: Mermaid line ${lineIn(real.threatModel, '  api --> mail')} is not a node, an edge, a subgraph or end: api ==> mail`,
      ])
    })

    it('reports a node named end', () => {
      expect(run(replace('threatModel', '  api --> mail\n', '  api --> mail\n  end["Done"]\n  api --> end\n'))).toEqual([
        `${TM}: Mermaid line ${lineIn(real.threatModel, '  api --> mail') + 1} names a node "end", which Mermaid refuses`,
        `${TM}: Mermaid line ${lineIn(real.threatModel, '  api --> mail') + 2} names a node "end", which Mermaid refuses`,
      ])
    })

    it('reports a missing section', () => {
      const text = real.threatModel.replace('## Trust boundaries', '## Boundaries')
      expect(run({ threatModel: text })).toEqual([
        `${TM}: missing section "## Trust boundaries"`,
        `${TM}: no trust boundaries table with the header ${BOUNDARIES_HEADER}`,
        `${TM}: link to #trust-boundaries on line ${lineOf(text, '](#trust-boundaries)')}, which has no heading #trust-boundaries`,
      ])
    })

    it('reports a link to a file that does not exist', () => {
      const text = real.threatModel.replace('## Reviews\n', '## Reviews\n\nSee [the report](pentest-report.md).\n')
      expect(run({ threatModel: text })).toEqual([
        `${TM}: link to pentest-report.md on line ${lineOf(text, '[the report]')}, which does not exist`,
      ])
    })
  })

  describe('threat model header and tables', () => {
    it('reports a missing Status line', () => {
      expect(run(replace('threatModel', 'Status: Draft, waiting for review (OPS-05, #481)\n', ''))).toEqual([`${TM}: no Status line`])
    })

    it('reports a Last changed date that is not YYYY-MM-DD', () => {
      expect(run(replace('threatModel', /Last changed: \d{4}-\d{2}-\d{2}/, 'Last changed: 29 November'))).toEqual([
        `${TM}: Last changed is not YYYY-MM-DD`,
      ])
    })

    it('reports a component listed twice', () => {
      const row = real.threatModel.split('\n').find(line => line.startsWith('| C17 | Email |'))!
      expect(run(replace('threatModel', row, `${row}\n${row}`))).toEqual([`${TM}: component C17 is listed twice`])
    })

    it('reports a component without an owner issue', () => {
      expect(run(replace('threatModel', '| Notifications, invitations and sign-in mail | PLT-12 |', '| Notifications, invitations and sign-in mail | Aryan |'))).toEqual([
        `${TM}: component C17 has no owner issue`,
      ])
    })

    it('reports a component with two STRIDE rows', () => {
      const row = real.threatModel.split('\n').find(line => line.startsWith('| C17 Email |'))!
      expect(run(replace('threatModel', row, `${row}\n${row}`))).toEqual([`${TM}: component C17 has more than one STRIDE row`])
    })

    it('reports a STRIDE row with a missing category', () => {
      expect(run(replace('threatModel', '| T7 (sending caps, OPS-13) | none: sends only |', '| T7 (sending caps, OPS-13) |'))).toEqual([
        `${TM}: STRIDE row C17 has 5 categories, not 6`,
        `${TM}: STRIDE C17 Elevation of privilege names no threat and no "none: <reason>"`,
      ])
    })

    it('reports an incomplete trust boundary row', () => {
      expect(run(replace('threatModel', /(\| B5 \|[^|]*\|[^|]*\|)[^|]*\|/, '$1 |'))).toEqual([
        `${TM}: trust boundary row "B5" needs B<n>, the boundary, what crosses it and what is checked`,
      ])
    })

    it('reports a threat listed twice', () => {
      const row = real.threatModel.split('\n').find(line => line.startsWith('| T13 |'))!
      expect(run(replace('threatModel', row, `${row}\n${row}`))).toEqual([`${TM}: threat T13 is listed twice`])
    })

    it('reports a review date that is not YYYY-MM-DD', () => {
      expect(run(replace('threatModel', '| 2026-11-29 | written by dev18 |', '| today | written by dev18 |'))).toEqual([
        `${TM}: review date "today" is not YYYY-MM-DD`,
      ])
    })

    it('reports a second Mermaid diagram', () => {
      expect(run(replace('threatModel', '## Trust boundaries\n', '```mermaid\nflowchart LR\n  a["A"]\n```\n\n## Trust boundaries\n'))).toEqual([
        `${TM}: Data flow has 2 Mermaid diagrams, not 1`,
      ])
    })

    it('reports a diagram that does not start with flowchart', () => {
      expect(run(replace('threatModel', '```mermaid\nflowchart LR\n', '```mermaid\nsequenceDiagram\n'))).toEqual([
        `${TM}: the Mermaid diagram does not start with "flowchart <direction>"`,
      ])
    })

    it('reports a link to a heading the other document does not have', () => {
      expect(run(replace('vulnerabilityManagement', '(threat-model.md#accepted-risks)', '(threat-model.md#risks)'))).toEqual([
        `${VM}: link to threat-model.md#risks on line ${lineOf(real.vulnerabilityManagement, 'threat-model.md#accepted-risks')}, which has no heading #risks`,
      ])
    })

    it('reports a link that leaves the repository', () => {
      const text = `${real.reviewChecklist}\nSee [elsewhere](../../../outside.md).\n`
      expect(run({ reviewChecklist: text })).toEqual([
        `${RC}: link to ../../../outside.md on line ${lineOf(text, '[elsewhere]')} leaves the repository`,
      ])
    })

    it('ignores links inside code fences and web links', () => {
      const text = `${real.reviewChecklist}\n\`\`\`\n[x](missing.md)\n\`\`\`\n\nSee [RFC 9116](https://www.rfc-editor.org/rfc/rfc9116).\n`
      expect(run({ reviewChecklist: text })).toEqual([])
    })
  })

  describe('vulnerability management', () => {
    it('reports a changed deadline', () => {
      expect(run(replace('vulnerabilityManagement', '| High | 30 days |', '| High | 45 days |'))).toEqual([
        `${VM}: the High deadline is "45 days", not "30 days"`,
      ])
    })

    it('reports a missing deadline', () => {
      expect(run(replace('vulnerabilityManagement', '| Low | best effort |\n', ''))).toEqual([
        `${VM}: the Low deadline is "", not "best effort"`,
      ])
    })

    const exception = (owner: string, sev: string, approved: string, expires: string) =>
      replace(
        'vulnerabilityManagement',
        '|---|---|---|---|---|---|---|\n',
        `|---|---|---|---|---|---|---|\n| E1 | A finding | ${sev} | ${owner} | A reason | ${approved} | ${expires} |\n`,
      )

    it('accepts a complete exception', () => {
      expect(run(exception('Asha', 'Medium', '', '2027-01-15'))).toEqual([])
    })

    it('reports an exception without an owner or expiry', () => {
      expect(run(exception('', 'Medium', '', ''))).toEqual([
        `${VM}: exception E1 has no owner`,
        `${VM}: exception E1 has no expiry date (YYYY-MM-DD)`,
      ])
    })

    it('reports an expired exception', () => {
      expect(run(exception('Asha', 'Low', '', '2026-11-30'))).toEqual([`${VM}: exception E1 expired on 2026-11-30`])
    })

    it("reports a high exception without Aryan's approval", () => {
      expect(run(exception('Asha', 'High', '', '2027-01-15'))).toEqual([
        `${VM}: exception E1 is High and needs Aryan's approval`,
      ])
      expect(run(exception('Asha', 'High', 'Aryan, 2026-11-30', '2027-01-15'))).toEqual([])
    })

    it('reports a log row without a date or reviewer', () => {
      const change = replace(
        'vulnerabilityManagement',
        '| Notes |\n|---|---|---|---|---|---|---|---|\n',
        '| Notes |\n|---|---|---|---|---|---|---|---|\n| December |  | 0, 0, 0, 0 | 0 | 0 | 3 merged | none | first review |\n',
      )
      expect(run(change)).toEqual([
        `${VM}: log date "December" is not YYYY-MM-DD`,
        `${VM}: log row December has no reviewer`,
      ])
    })

    it('reports a missing exceptions table', () => {
      expect(run(replace('vulnerabilityManagement', '| # | Finding | Severity | Owner |', '| # | Finding | Severity | Who |'))).toEqual([
        `${VM}: no exceptions table with Owner and Expires columns`,
      ])
    })

    it('reports a monthly review that leaves out access', () => {
      expect(run(replace('vulnerabilityManagement', '**Access:**', '**People:**'))).toEqual([
        `${VM}: the monthly review does not cover "Access"`,
      ])
    })

    it('reports severity without exposure', () => {
      const text = real.vulnerabilityManagement.replace(
        /## Severity\n[\s\S]*?\n## Fix deadlines/,
        '## Severity\n\nFrom the CVSS base score.\n\n## Fix deadlines',
      )
      expect(run({ vulnerabilityManagement: text })).toEqual([
        `${VM}: Severity does not rate from the CVSS base score plus exposure`,
      ])
    })
  })

  describe('review checklist', () => {
    it('reports a missing topic', () => {
      expect(run(replace('reviewChecklist', '5. **Rate limit set.**', '5. **Limits.**'))).toEqual([
        `${RC}: no checklist item for "rate limit set"`,
      ])
    })

    it('reports an item that does not name what it must point to', () => {
      expect(run(replace('reviewChecklist', 'values go through `packages/shared/src/utils/redaction.ts`', 'values are redacted'))).toEqual([
        `${RC}: the item for "no secrets in logs" does not name redaction.ts`,
      ])
    })

    it('reports a missing checklist section', () => {
      expect(run(replace('reviewChecklist', '## The checklist', '## Items'))).toEqual([`${RC}: missing section "## The checklist"`])
    })

    it('reports a checklist that does not ask for the threat model', () => {
      expect(run(replace('reviewChecklist', 'to the [threat model](threat-model.md)', 'to the threat model'))).toEqual([
        `${RC}: does not ask for the threat model to be updated`,
      ])
    })
  })

  describe('CODEOWNERS', () => {
    it('reports a missing path', () => {
      expect(run(replace('codeowners', '/apps/platform-api/src/modules/sso/** @nexgileweb\n', ''))).toEqual([
        `${CO}: apps/platform-api/src/modules/sso/** (OPS-05 step 6) is missing`,
      ])
    })

    it('reports brace syntax that CODEOWNERS does not support', () => {
      const change = replace('codeowners', '/apps/platform-api/src/mcp/** @nexgileweb\n', '/apps/platform-api/src/mcp/** @nexgileweb\n/apps/{web,docs}/** @nexgileweb\n')
      expect(run(change)).toEqual([
        `${CO}: line ${lineOf(change.codeowners!, '{web,docs}')} (/apps/{web,docs}/**) uses syntax CODEOWNERS does not support (braces, brackets, ! or escapes)`,
      ])
    })

    it('reports a negated pattern, which CODEOWNERS does not support', () => {
      const change = replace('codeowners', '/infra/** @nexgileweb\n', '/infra/** @nexgileweb\n!/infra/dev/** @nexgileweb\n')
      expect(run(change)).toEqual([
        `${CO}: line ${lineOf(change.codeowners!, '!/infra/dev')} (!/infra/dev/**) uses syntax CODEOWNERS does not support (braces, brackets, ! or escapes)`,
      ])
    })

    it('reports a duplicate path', () => {
      expect(run(replace('codeowners', '/infra/** @nexgileweb\n', '/infra/** @nexgileweb\ninfra/** @nexgileweb\n'))).toEqual([`${CO}: infra/** is listed twice`])
    })

    // The real file names an owner on every line (#436); these cases take the owners away again.
    const unowned = () => real.codeowners.replace(/^(\/\S+) @\S+$/gm, '$1')

    it('reports patterns without owners when the waiting comment is missing', () => {
      const count = real.codeowners.split('\n').filter(line => line.startsWith('/')).length
      expect(count).toBe(REQUIRED_OWNER_PATTERNS.length + 2)
      expect(run({ codeowners: unowned() })).toEqual([`${CO}: ${count} patterns have no owner and "${OWNERS_WAITING}" is missing`])
    })

    it('reports the waiting comment below the patterns', () => {
      expect(run({ codeowners: `${unowned()}${OWNERS_WAITING}\n` })).toEqual([
        `${CO}: "${OWNERS_WAITING}" must come before the first pattern without an owner`,
      ])
    })

    it('accepts the named owner, and asks for a leftover waiting comment to go', () => {
      expect(run({})).toEqual([])
      expect(run({ codeowners: real.codeowners.replace('/apps/platform-api/src/auth/**', `${OWNERS_WAITING}\n/apps/platform-api/src/auth/**`) })).toEqual([
        `${CO}: every pattern has an owner; remove "${OWNERS_WAITING}"`,
      ])
      expect(run({ codeowners: real.codeowners.replace(/^(\/\S+) @\S+$/gm, '$1 @Nexgile-Technologies-Pvt-Ltd/security') })).toEqual([])
    })

    it('reports an owner that is not a user, team or email', () => {
      const change = replace('codeowners', '/infra/** @nexgileweb\n', '/infra/** @nexgileweb\n/docs/security/** security-team\n')
      expect(run(change)).toEqual([
        `${CO}: line ${lineOf(change.codeowners!, 'security-team')} owner "security-team" is not @user, @org/team or an email address`,
      ])
    })
  })

  describe('incident runbook', () => {
    it('reports a missing case', () => {
      expect(run(replace('incidentRunbook', '### A compromised CI or deploy role', '### CI'))).toEqual([
        `${IR}: missing case "### A compromised CI or deploy role"`,
      ])
    })

    it("reports a case that leaves out what it must point to", () => {
      expect(run(replace('incidentRunbook', "by OPS-10's pause rule", 'at once'))).toEqual([
        `${IR}: case "### A suspected cross-tenant exposure" does not mention OPS-10's pause rule`,
      ])
    })

    it('reports a case without numbered steps', () => {
      const body = section(real.incidentRunbook, '### A vulnerability being exploited')!
      const text = real.incidentRunbook.replace(body, body.replace(/^(\d)\. /gm, '- '))
      expect(run({ incidentRunbook: text })).toEqual([`${IR}: case "### A vulnerability being exploited" has no numbered steps`])
    })

    it('reports a missing evidence section', () => {
      expect(run(replace('incidentRunbook', '## Keep the evidence first', '## Evidence'))).toEqual([
        `${IR}: missing section "## Keep the evidence first"`,
      ])
    })

    it('reports a runbook that does not say SEV2', () => {
      const text = real.incidentRunbook.replaceAll('SEV2', 'severe')
      expect(run({ incidentRunbook: text })).toEqual([`${IR}: does not mention SEV2`])
    })
  })

  describe('text', () => {
    it('reports an em-dash', () => {
      const text = `${real.reviewChecklist}\nOne clause \u2014 another.\n`
      expect(run({ reviewChecklist: text })).toEqual([
        `${RC}: em-dash (U+2014) on line ${lineOf(text, '\u2014')}; use a comma, colon or parentheses`,
      ])
    })

    // Built from parts so this file itself never holds a secret-looking token.
    const secrets: [string, string][] = [
      ['-----BEGIN', ['-----', 'BEGIN OPENSSH PRIVATE KEY-----'].join('')],
      ['ghp_', ['gh', 'p_', 'b'.repeat(36)].join('')],
      ['ghs_', ['gh', 's_', 'c'.repeat(36)].join('')],
      ['sk- key', ['s', 'k-', 'd'.repeat(32)].join('')],
      ['AKIA key id', ['AK', 'IA', 'QRSTUVWXYZ234567'].join('')],
      ['Slack token', ['xo', 'xb-', '1234567890-abcdef'].join('')],
    ]
    for (const [label, secret] of secrets) {
      it(`reports a secret-looking string (${label})`, () => {
        const text = `${real.incidentRunbook}\nRotated: ${secret}\n`
        expect(run({ incidentRunbook: text })).toEqual([
          `${IR}: text that looks like a secret (${label}) on line ${lineOf(text, secret)}`,
        ])
      })
    }

    it('does not mistake SHA-256 or SEV2 for issue IDs', () => {
      expect(run({ incidentRunbook: `${real.incidentRunbook}\nSHA-256, SEV2, UTF-8, RFC 9116.\n` })).toEqual([])
    })
  })
})

describe('helpers', () => {
  it('slug follows GitHub: lower case, punctuation dropped, spaces to hyphens', () => {
    expect(slug('Accepted risks')).toBe('accepted-risks')
    expect(slug('STRIDE by component')).toBe('stride-by-component')
    expect(slug("A customer's AI providers")).toBe('a-customers-ai-providers')
    expect(slug('CI/CD and `infra/`')).toBe('cicd-and-infra')
  })

  it('section stops at the next heading of the same or a higher level', () => {
    const text = '# T\n## A\na\n### A1\na1\n## B\nb\n'
    expect(section(text, '## A')).toBe('a\n### A1\na1')
    expect(section(text, '### A1')).toBe('a1')
    expect(section(text, '## C')).toBeUndefined()
  })

  it('tableRows keeps a | inside backticks in its cell', () => {
    expect(tableRows('| a | b |\n|---|---|\n| `x | y` | z |\n', '| a | b |')).toEqual([['`x | y`', 'z']])
  })

  it('mermaidProblems accepts a small valid flowchart', () => {
    expect(mermaidProblems('x', 'flowchart LR\n  subgraph s["S"]\n    a["A"]\n  end\n  b[("B")]\n  a -- "to" --> b\n')).toEqual([])
  })
})

function lineIn(text: string, needle: string): number {
  const block = text.match(/```mermaid\n([\s\S]*?)```/)?.[1] ?? ''
  return block.split('\n').findIndex(line => line === needle) + 1
}
