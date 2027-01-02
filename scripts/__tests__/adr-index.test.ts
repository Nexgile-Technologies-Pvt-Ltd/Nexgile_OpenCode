/**
 * FND-01 (#378): `docs/adr` holds one Architecture Decision Record per platform
 * decision (D1 to D12, D13 to D15, added when staging was set up and moved, D16, TST-4's test accounts, D17, AGT-8's web search (option (c) of D12), D18, ACC-5's hosted model, D19, the code graph engine, D20, names in running text, D21, search by meaning, D22, text recognition, D23, who registers the app that reads a document system, D24, old Office files, D25, guests of an organisation, D26, who may read a copied file, D33, Studio, Runtime and ADK, D34, the durable engine, and D35, a specification in folders), an index (`README.md`) and a template (`TEMPLATE.md`).
 * `checkAdrs` keeps the index and the ADR files consistent; the fixture cases
 * prove that each check reports exactly its own problem when the documents drift.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'

const ROOT = resolve(import.meta.dir, '..', '..')
const ADR_DIR = join(ROOT, 'docs', 'adr')

/** The headings every ADR has, in this order (FND-01 step 1). */
export const ADR_HEADINGS = [
  '## Context',
  '## Options',
  '## Recommendation',
  '## Decision',
  '## Consequences',
  '## Issues this unblocks',
  '## Until accepted',
  '## How to revisit',
] as const

export const DECISION_RECORD_PREFIX = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/'
export const MAX_ADR_LINES = 150
export const INDEX_NAME = 'README.md'

const SECRET_PATTERNS: { label: string; re: RegExp }[] = [
  { label: '-----BEGIN', re: /-----BEGIN/ },
  { label: 'ghp_', re: /ghp_/ },
  { label: 'github_pat_', re: /github_pat_/ },
  { label: 'sk-ant-', re: /sk-ant-/ },
  { label: 'AKIA key id', re: /AKIA[A-Z0-9]{16}/ },
]

const EM_DASH = '\u2014'
const FILE_NAME = /^(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
const STATUS = /^(?:Proposed|Accepted|Superseded by (\d{4}))$/

export interface AdrFile {
  name: string
  text: string
}

interface IndexRow {
  number: string
  title: string
  file: string
  decision: string
  status: string
  date: string
  decidedBy: string
}

/** The text with CRLF line ends turned into LF. */
function lf(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

/** A file as text with LF line ends, whatever the checkout's line ends are. */
function readText(path: string): string {
  return lf(readFileSync(path, 'utf-8'))
}

function lineCount(text: string): number {
  if (text === '') return 0
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n').length
}

/** The metadata block: everything before the first `## ` heading. */
function head(text: string): string {
  const at = text.search(/^## /m)
  return at === -1 ? text : text.slice(0, at)
}

/** A `Name: value` line of the metadata block, written plain or as a list item. */
function field(text: string, name: string): string | undefined {
  const match = head(text).match(new RegExp(`^(?:[-*] )?${name}:[ \\t]*(.*)$`, 'm'))
  return match ? match[1].trim() : undefined
}

function title(text: string): { number: string; title: string } | undefined {
  const match = text.split('\n', 1)[0].match(/^# (\d{4})\. (\S.*)$/)
  return match ? { number: match[1], title: match[2].trim() } : undefined
}

/** One message per line-level problem kind: em-dash and secret-looking text. */
function textProblems(name: string, text: string): string[] {
  const problems: string[] = []
  const lines = text.split('\n')
  const dash = lines.findIndex(line => line.includes(EM_DASH))
  if (dash !== -1) problems.push(`${name}: em-dash (U+2014) on line ${dash + 1}; use a comma, colon or parentheses`)
  for (const { label, re } of SECRET_PATTERNS) {
    const at = lines.findIndex(line => re.test(line))
    if (at !== -1) problems.push(`${name}: text that looks like a secret (${label}) on line ${at + 1}`)
  }
  return problems
}

function parseIndex(index: string): IndexRow[] {
  const rows: IndexRow[] = []
  for (const line of index.split('\n')) {
    if (!line.startsWith('|')) continue
    const link = line.match(/\[([^\]]+)\]\((?:\.\/)?([^)\s]+\.md)\)/)
    if (!link) continue
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim())
    rows.push({
      number: cells[0] ?? '',
      title: link[1].trim(),
      file: link[2],
      decision: cells[2] ?? '',
      status: cells[3] ?? '',
      date: cells[4] ?? '',
      decidedBy: cells[5] ?? '',
    })
  }
  return rows
}

/**
 * Every problem in the ADR files and their index, one message each, prefixed
 * with the file it is in. `[]` means the documents are consistent.
 */
export function checkAdrs(files: AdrFile[], index: string): string[] {
  // A Windows checkout has CRLF line ends (the repository sets no eol for docs/): check the same text either way.
  files = files.map(file => ({ ...file, text: lf(file.text) }))
  index = lf(index)
  const problems: string[] = []
  const rows = parseIndex(index)
  const names = new Set(files.map(file => file.name))
  const numbers = new Map<string, string>()

  problems.push(...textProblems(INDEX_NAME, index))
  const seenRows = new Set<string>()
  for (const row of rows) {
    if (seenRows.has(row.file)) problems.push(`${INDEX_NAME}: more than one row for ${row.file}`)
    seenRows.add(row.file)
    if (!names.has(row.file)) problems.push(`${INDEX_NAME}: index row for ${row.file}, which does not exist`)
  }

  for (const { name, text } of files) {
    const nameMatch = name.match(FILE_NAME)
    if (!nameMatch) {
      problems.push(`${name}: file name is not NNNN-short-name.md`)
    } else {
      const other = numbers.get(nameMatch[1])
      if (other) problems.push(`${name}: number ${nameMatch[1]} is also used by ${other}`)
      else numbers.set(nameMatch[1], name)
    }

    const heading = title(text)
    if (!heading || (nameMatch && heading.number !== nameMatch[1])) {
      problems.push(`${name}: first line is not "# ${nameMatch?.[1] ?? 'NNNN'}. <title>"`)
    }

    const status = field(text, 'Status') ?? ''
    const statusMatch = status.match(STATUS)
    if (!statusMatch) problems.push(`${name}: Status "${status}" is not Proposed, Accepted or Superseded by NNNN`)
    else if (statusMatch[1] && !files.some(file => file.name.startsWith(`${statusMatch[1]}-`))) {
      problems.push(`${name}: superseded by ${statusMatch[1]}, which does not exist`)
    }

    const date = field(text, 'Date') ?? ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) problems.push(`${name}: Date "${date}" is not YYYY-MM-DD`)
    const decision = field(text, 'Decision') ?? ''
    if (!/^D\d+$/.test(decision)) problems.push(`${name}: Decision "${decision}" is not D<n>`)
    const decidedBy = field(text, 'Decided by') ?? ''
    const record = field(text, 'Decision record') ?? ''

    if (status === 'Accepted') {
      if (!decidedBy) problems.push(`${name}: Accepted without Decided by`)
      if (!record.startsWith(DECISION_RECORD_PREFIX) || record.length === DECISION_RECORD_PREFIX.length) {
        problems.push(`${name}: Accepted without a Decision record URL starting with ${DECISION_RECORD_PREFIX}`)
      }
    }

    const lines = text.split('\n').map(line => line.trimEnd())
    const at = ADR_HEADINGS.map(h => lines.indexOf(h))
    ADR_HEADINGS.forEach((h, i) => {
      if (at[i] === -1) problems.push(`${name}: missing heading "${h}"`)
    })
    const present = at.filter(i => i !== -1)
    if (present.some((line, i) => i > 0 && line < present[i - 1])) {
      problems.push(`${name}: headings are not in the order of TEMPLATE.md`)
    }

    const count = lineCount(text)
    if (count > MAX_ADR_LINES) problems.push(`${name}: ${count} lines, more than ${MAX_ADR_LINES}`)
    problems.push(...textProblems(name, text))

    const row = rows.find(r => r.file === name)
    if (!row) {
      problems.push(`${name}: missing from the index (${INDEX_NAME})`)
      continue
    }
    const expected: [keyof IndexRow, string, string][] = [
      ...(nameMatch ? [['number', 'Number', nameMatch[1]] as [keyof IndexRow, string, string]] : []),
      ...(heading ? [['title', 'Title', heading.title] as [keyof IndexRow, string, string]] : []),
      ['decision', 'Decision', decision],
      ['status', 'Status', status],
      ['date', 'Date', date],
      ['decidedBy', 'Decided by', decidedBy],
    ]
    for (const [key, column, value] of expected) {
      if (row[key] !== value) problems.push(`${INDEX_NAME}: row for ${name} shows ${column} "${row[key]}" but the file says "${value}"`)
    }
  }
  return problems
}

// ── Real documents ──────────────────────────────────────────────────────────

const EXPECTED_ADRS = [
  '0001-keep-merging-upstream.md',
  '0002-runner-hosting.md',
  '0003-one-web-app-one-api.md',
  '0004-identity.md',
  '0005-realtime-editing.md',
  '0006-product-names.md',
  '0007-database.md',
  '0008-http-framework.md',
  '0009-billing-and-email.md',
  '0010-observability.md',
  '0011-workspace-sharing.md',
  '0012-agent-browser-egress.md',
  '0013-email-sign-in.md',
  '0014-personal-spaces.md',
  '0015-fly-and-cloudflare-hosting.md',
  '0016-test-accounts-for-the-test-agent.md',
  '0017-specs-agent-web-search.md',
  '0018-hosted-default-model.md',
  '0019-code-graph-engine.md',
  '0020-personal-data-names.md',
  '0021-search-by-meaning.md',
  '0022-text-recognition.md',
  '0023-document-system-app-registrations.md',
  '0024-old-office-files.md',
  '0025-guests.md',
  '0026-who-may-read-a-copied-file.md',
  '0027-project-areas.md',
  '0028-guests-of-a-project.md',
  '0029-recorded-meetings.md',
  '0030-incoming-mail.md',
  '0031-relay-inside-the-company-network.md',
  '0032-git-through-the-relay.md',
  '0033-studio-runtime-and-adk.md',
  '0034-durable-engine.md',
  '0035-specification-in-folders.md',
  '0036-private-areas.md',
  '0037-studio-without-gaps.md',
  '0038-personal-data-by-meaning.md',
  '0039-harmful-content.md',
  '0040-documents-from-workflows.md',
  '0041-runtime-hosted-by-nexgile.md',
  '0042-the-runtime-fetches-for-the-browser.md',
  '0043-a-run-draws-the-map.md',
  '0044-a-secret-is-lent-by-its-name.md',
  '0045-a-thread-machine-is-a-hidden-workspace.md',
  '0046-workspaces-on-a-customers-machine.md',
  '0047-systems-in-the-company-network.md',
  '0048-reading-everything-on-a-page.md',
  '0049-calls-with-a-persons-sign-in.md',
  '0050-docker-in-a-workspace.md',
  '0051-vs-code-in-the-browser.md',
  '0052-towns-organisations-and-jobs-by-meaning.md',
  '0053-the-subject-of-a-sign-in-to-a-cloud.md',
  '0054-one-engine-per-computer.md',
  '0055-own-drawing-of-the-company-map.md',
  '0056-matching-records.md',
  '0057-own-readers-for-models-of-other-programs.md',
  '0058-the-closed-process-of-duckdb.md',
  '0059-the-claude-program-reads-nothing-of-a-repository.md',
]

/** FND-01 step 3: the issues that wait on each decision. */
const UNBLOCKS: Record<string, string[]> = {
  D1: ['FND-04', 'FND-05', 'FND-06', 'FND-07'],
  D2: ['PLT-07', 'RUN-01', 'RUN-02', 'RUN-08', 'RUN-09', 'OPS-02', 'OPS-08'],
  D3: ['PLT-01', 'WEB-01', 'SPC-01', 'SPC-16'],
  D4: ['PLT-03', 'WEB-03', 'HND-03'],
  D5: ['SPC-15', 'SPC-02', 'SPC-03', 'SPC-04'],
  D6: ['FND-08', 'WEB-01', 'SPC-16'],
  D7: ['PLT-02', 'SPC-01', 'SPC-02'],
  D8: ['PLT-01', 'PLT-13', 'SPC-01'],
  D9: ['PLT-11', 'PLT-12', 'PLT-16'],
  D10: ['PLT-01', 'RUN-12', 'OPS-04'],
  D11: ['PLT-07', 'PLT-08', 'PLT-09', 'RUN-01', 'RUN-10', 'RUN-14', 'WEB-04'],
  D12: ['RUN-06', 'RUN-09'],
  D13: ['PLT-03', 'WEB-03', 'OPS-02'],
  D14: ['PLT-04', 'WEB-03', 'OPS-02'],
  D15: ['OPS-02', 'OPS-03', 'OPS-11'],
  D16: ['TST-4.3'],
  D17: ['AGT-8'],
  D18: ['ACC-5'],
  D19: [],
  D20: ['DSI-6.2'],
  D21: ['LNG-1.2', 'LNG-1.3', 'RPO-16'],
  D22: ['DRD-5.2', 'DRD-5.3'],
  D23: ['SRC-2.1', 'SRC-2.3', 'SRC-3', 'SRC-4'],
  D24: ['DRD-13'],
  D25: ['SGN-7', 'SGN-10'],
  D26: ['SRC-6.2', 'SRC-6.3', 'SRC-7'],
  D27: ['SGN-10'],
  D28: [],
  D29: [],
  D30: [],
  D31: ['RPO-9'],
  D32: [],
  D33: ['AFD-2', 'STU-1'],
  D34: ['RTM-2'],
  D35: ['DOC-7'],
  D36: ['KNW-3'],
  D37: ['BAS-2'],
  D38: ['FIN-4', 'SAF-3'],
  D39: ['SAF-4', 'SAF-8'],
  D40: ['KNW-10'],
  D41: ['RDY-7', 'RDY-8'],
  D42: ['KNW-3'],
  D43: ['DGN-2', 'DGN-3', 'DGN-4', 'WHL-1'],
  D44: ['TOL-1'],
  D45: ['MCH-2'],
  D46: ['MCH-10', 'MCH-11'],
  D47: ['MCH-12', 'MCH-13'],
  D48: ['BLD-4', 'END-5'],
  D49: ['CTL-7', 'CTL-8'],
  D50: ['MCH-6'],
  D51: ['LST-6'],
  D52: ['END-3'],
  D53: ['LST-6'],
  D54: ['CLI-2', 'CLI-3', 'CLI-4'],
  D55: ['GRF-2', 'GRF-3', 'GRF-5'],
  D56: ['ONE-4'],
  D57: ['DRF-4'],
  D58: ['ACR-3', 'ACR-4', 'ACR-8'],
  D59: ['LST'],
}

/** The "Default until decided" column of the FND epic (#368), word for word (D13 to D57 came after the epic: each ADR's own default). */
const EPIC_DEFAULTS: Record<string, string> = {
  D1: 'Yes',
  D2: 'A `RunnerProvider` interface; local Docker provider first',
  D3: 'Yes, one of each',
  D4: 'OIDC client behind an `IdentityProvider` interface',
  D5: 'Yjs (works with TipTap 3), behind a small adapter',
  D6: '"Cloud" and "Specs"; prefixes `cloud.*`, `specs.*`, `web.*`',
  D7: 'PostgreSQL 16, typed query builder, SQL migrations',
  D8: 'Runs on Bun; schemas shared with `packages/platform-client`',
  D9: 'Metering built in; providers behind interfaces',
  D10: 'OpenTelemetry for traces and metrics, JSON logs',
  D11: 'One owner; added members are `editor` or `viewer`; organisation admins can stop or delete but not open sessions',
  D12: "RUN-09's allow-list only until a security owner approves wider access",
  D13: 'A code sent by email, built into platform-api, beside the OIDC provider',
  D14: 'A personal space beside organisations: an organisation marked `personal`, with one member, made when the person asks',
  D15: 'Staging on Fly.io behind Cloudflare; the four clouds of D2 stay in the code',
  D16: 'The agent workspace treats every `.nexgile/browser.json` as unapproved, so no secret value is typed',
  D17: "The Specs agent's browser stays on RUN-09's per-workspace allow-list (ADR 0012's option (a)), so Ask the agent does not search the web",
  D18: 'The hosted model off for every organisation until prices exist',
  D19: 'The engine ships in the product and runs in a helper process, on by default, with a setting and a kill switch that turn it off',
  D20: 'No model: names and street addresses are looked for in the columns of tables only',
  D21: 'Search by words only',
  D22: 'Nothing waits: the choice is made.',
  D23: 'Nothing waits: the choice is made.',
  D24: 'Nothing waits: the choice is made.',
  D25: 'Nothing waits: the choice is made.',
  D26: 'Nothing waits: the choice is made.',
  D27: 'Nothing waits: the choice is made.',
  D28: 'Nothing waits: the choice is made.',
  D29: 'Recordings are refused, as before.',
  D30: 'Emails are uploaded by hand, as before.',
  D31: 'Nothing waits: the choice is made.',
  D32: 'Nothing waits: the choice is made.',
  D33: 'Nothing waits: the choice is made.',
  D34: 'Nothing waits: the choice is made.',
  D35: 'It is built this way and can be switched off (`specs.folders`); nothing about a spec depends on it.',
  D36: 'Nothing waits: the choice is made.',
  D37: 'Nothing waits: the choice is made.',
  D38: 'Nothing waits: the choice is made.',
  D39: 'Nothing waits: the choice is made.',
  D40: 'Nothing waits: the choice is made.',
  D41: 'Nothing waits: the choice is made.',
  D42: 'Nothing waits: the choice is made.',
  D43: 'Nothing waits: the choice is made.',
  D44: 'Nothing waits: the choice is made.',
  D45: 'Nothing waits: the choice is made.',
  D46: 'Nothing waits: the choice is made.',
  D47: 'Nothing waits: the choice is made.',
  D48: 'Nothing waits: the choice is made.',
  D49: 'Nothing waits: the choice is made.',
  D50: 'Nothing waits: the choice is made.',
  D51: 'Nothing waits: the choice is made.',
  D52: 'Nothing waits: the choice is made.',
  D53: 'Nothing waits: the choice is made.',
  D54: 'Nothing waits: the choice is made.',
  D55: 'Nothing waits: the choice is made.',
  D56: 'Nothing waits: the choice is made.',
  D57: 'Nothing waits: the choice is made.',
  D58: 'Nothing waits: the choice is made',
  D59: 'Nothing waits: the choice is made',
}

function readAdrs(): { files: AdrFile[]; index: string } {
  const files = readdirSync(ADR_DIR)
    .filter(name => name.endsWith('.md') && name !== INDEX_NAME && name !== 'TEMPLATE.md')
    .sort()
    .map(name => ({ name, text: readText(join(ADR_DIR, name)) }))
  return { files, index: readText(join(ADR_DIR, INDEX_NAME)) }
}

/** The body of one `## ` section, up to the next `## ` heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`)
  if (start === -1) return ''
  const body = text.slice(start + heading.length + 2)
  const end = body.search(/^## /m)
  return (end === -1 ? body : body.slice(0, end)).trim()
}

describe('docs/adr (real files)', () => {
  const { files, index } = readAdrs()

  it('is consistent: checkAdrs reports nothing', () => {
    expect(checkAdrs(files, index)).toEqual([])
  })

  it('holds exactly the ADRs named above, README.md and TEMPLATE.md', () => {
    expect(readdirSync(ADR_DIR).sort()).toEqual([...EXPECTED_ADRS, INDEX_NAME, 'TEMPLATE.md'].sort())
  })

  it('TEMPLATE.md has the metadata block and every heading in order', () => {
    const template = readText(join(ADR_DIR, 'TEMPLATE.md'))
    expect(template.split('\n', 1)[0]).toBe('# NNNN. Title of the decision')
    for (const name of ['Status', 'Date', 'Decision', 'Decided by', 'Decision record']) {
      expect({ name, present: field(template, name) !== undefined }).toEqual({ name, present: true })
    }
    expect(field(template, 'Status')).toBe('Proposed | Accepted | Superseded by NNNN')
    const lines = template.split('\n')
    const at = ADR_HEADINGS.map(h => lines.indexOf(h))
    expect(at.every(i => i !== -1)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(textProblems('TEMPLATE.md', template)).toEqual([])
  })

  for (const [i, name] of EXPECTED_ADRS.entries()) {
    const decision = `D${i + 1}`
    describe(name, () => {
      const text = () => files.find(file => file.name === name)?.text ?? ''

      it(`records ${decision}`, () => {
        expect(field(text(), 'Decision')).toBe(decision)
      })

      it('compares at least two options in a table with the four columns', () => {
        const options = section(text(), '## Options').split('\n').filter(line => line.startsWith('|'))
        expect(options[0]).toBe('| Option | What it costs | What it gives | Risk |')
        expect(options[1]).toMatch(/^\|(?:\s*-+\s*\|){4}$/)
        expect(options.length - 2).toBeGreaterThanOrEqual(2)
      })

      it('has a recommendation and cites a repository path or commit in Context', () => {
        expect(section(text(), '## Recommendation').length).toBeGreaterThan(40)
        expect(section(text(), '## Context')).toMatch(/`[\w@.-]+\/[\w@./*:,-]+`|`[0-9a-f]{8}`/)
      })

      it(`lists the issues that wait on ${decision}`, () => {
        const body = section(text(), '## Issues this unblocks')
        for (const id of UNBLOCKS[decision]) expect({ id, listed: body.includes(id) }).toEqual({ id, listed: true })
      })

      it("starts Until accepted with the FND epic's default, word for word", () => {
        expect(section(text(), '## Until accepted').startsWith(EPIC_DEFAULTS[decision])).toBe(true)
      })
    })
  }

  const adr = (name: string) => files.find(file => file.name === name)?.text ?? ''

  it('0003 says packages/server-core/src/webui is not restored, and why', () => {
    expect(adr('0003-one-web-app-one-api.md')).toMatch(/`packages\/server-core\/src\/webui` is not restored/)
    expect(adr('0003-one-web-app-one-api.md')).toContain('scripts/__tests__/desktop-only-scope.test.ts')
  })

  it('0004 lists the account-server capabilities to confirm and who confirms them', () => {
    const text = adr('0004-identity.md')
    for (const capability of ['Organisations', 'Members', 'Invitations', 'Web redirect URIs', 'Token lifetimes']) {
      expect({ capability, listed: text.includes(`| ${capability} |`) }).toEqual({ capability, listed: true })
    }
    expect(text).toContain('Who confirms')
  })

  it('0005 pins exact versions of Yjs, y-protocols and the TipTap binding', () => {
    const text = adr('0005-realtime-editing.md')
    for (const pkg of ['yjs', 'y-protocols', '@tiptap/y-tiptap', '@tiptap/extension-collaboration']) {
      const pinned = new RegExp(`\\| \`${pkg.replace(/[/@.-]/g, '\\$&')}\` \\| \`(\\d+\\.\\d+\\.\\d+)\` \\|`).exec(text)
      expect({ pkg, pinned: pinned?.[1] !== undefined }).toEqual({ pkg, pinned: true })
    }
    const binding = /\| `@tiptap\/y-tiptap` \| `3\.(\d+)\.\d+` \|/.exec(text)
    expect(Number(binding?.[1])).toBeGreaterThanOrEqual(2)
  })

  it('0006 states how the existing 152 specs.* keys are treated', () => {
    const text = adr('0006-product-names.md')
    expect(text).toContain('152')
    expect(text).toContain('`specs.collab.*`')
    expect(text).toContain('FND-08')
  })

  it('0011 states what each role may do', () => {
    const text = adr('0011-workspace-sharing.md')
    for (const role of ['`owner`', '`editor`', '`viewer`', 'Organisation admin']) {
      expect({ role, row: text.includes(`| ${role} |`) }).toEqual({ role, row: true })
    }
  })

  it('0012 names who decides and keeps the allow-list default', () => {
    const text = adr('0012-agent-browser-egress.md')
    expect(field(text, 'Decided by')).toMatch(/security owner/i)
    expect(section(text, '## Until accepted')).toContain('allow-list')
  })

  it('the plan points to docs/adr from section 11', () => {
    const plan = readText(join(ROOT, 'docs', 'platform-restructure-plan.md'))
    expect(section(plan, '## 11. Decisions needed from Aryan')).toContain('docs/adr/')
  })
})

// ── Fixture cases: each problem gives exactly its own message ───────────────

interface FixtureOptions {
  status?: string
  decidedBy?: string
  record?: string
  date?: string
  decision?: string
  title?: string
  drop?: string
  swap?: [string, string]
  extraLines?: number
  extraText?: string
}

function fixtureAdr(num: string, opts: FixtureOptions = {}): string {
  const status = opts.status ?? 'Proposed'
  const headings = ADR_HEADINGS.filter(h => h !== opts.drop)
  if (opts.swap) {
    const [a, b] = opts.swap.map(h => headings.indexOf(h as (typeof ADR_HEADINGS)[number]))
    ;[headings[a], headings[b]] = [headings[b], headings[a]]
  }
  const body = headings.map(h => `${h}\n\nText for ${h.slice(3)}.\n`)
  const lines = [
    opts.title ?? `# ${num}. Fixture decision ${num}`,
    '',
    `- Status: ${status}`,
    `- Date: ${opts.date ?? '2026-11-29'}`,
    `- Decision: ${opts.decision ?? 'D1'}`,
    `- Decided by: ${opts.decidedBy ?? 'Aryan'}`,
    `- Decision record: ${opts.record ?? ''}`.trimEnd(),
    '',
    ...body,
    ...(opts.extraText ? [opts.extraText] : []),
    ...Array.from({ length: opts.extraLines ?? 0 }, (_, i) => `Filler line ${i + 1}.`),
  ]
  return `${lines.join('\n')}\n`
}

function fixtureRow(file: string, text: string): string {
  const num = file.slice(0, 4)
  const t = title(text)?.title ?? ''
  return `| ${num} | [${t}](${file}) | ${field(text, 'Decision')} | ${field(text, 'Status')} | ${field(text, 'Date')} | ${field(text, 'Decided by')} |`
}

function fixtureIndex(files: AdrFile[], extraRows: string[] = []): string {
  return [
    '# Architecture Decision Records',
    '',
    '| Number | Title | Decision | Status | Date | Decided by |',
    '|---|---|---|---|---|---|',
    ...files.map(f => fixtureRow(f.name, f.text)),
    ...extraRows,
    '',
  ].join('\n')
}

const A = '0001-fixture-a.md'
const lineOf = (text: string, needle: string) => text.split('\n').findIndex(line => line.includes(needle)) + 1
const B = '0002-fixture-b.md'
const RECORD = `${DECISION_RECORD_PREFIX}378#issuecomment-1`

function run(files: AdrFile[], index = fixtureIndex(files)): string[] {
  return checkAdrs(files, index)
}

describe('checkAdrs fixture cases', () => {
  const good = (): AdrFile[] => [
    { name: A, text: fixtureAdr('0001') },
    { name: B, text: fixtureAdr('0002', { status: 'Accepted', record: RECORD, decision: 'D2' }) },
  ]

  it('accepts a consistent set', () => {
    expect(run(good())).toEqual([])
  })

  it('reads a checkout with CRLF line ends (Windows) the same way', () => {
    const crlf = (text: string) => text.replace(/\n/g, '\r\n')
    const files = good()
    expect(run(files.map(f => ({ ...f, text: crlf(f.text) })), crlf(fixtureIndex(files)))).toEqual([])
    const broken = [{ name: A, text: fixtureAdr('0001', { drop: '## Until accepted' }) }]
    expect(run(broken.map(f => ({ ...f, text: crlf(f.text) })), crlf(fixtureIndex(broken)))).toEqual([`${A}: missing heading "## Until accepted"`])
  })

  it('reports a file missing from the index', () => {
    const files = good()
    expect(run(files, fixtureIndex([files[0]]))).toEqual([`${B}: missing from the index (README.md)`])
  })

  it('reports an index row for a missing file', () => {
    const files = good()
    const ghost = fixtureRow('0003-ghost.md', fixtureAdr('0003'))
    expect(run(files, fixtureIndex(files, [ghost]))).toEqual(['README.md: index row for 0003-ghost.md, which does not exist'])
  })

  it('reports a Status that is not one of the three values', () => {
    const files = [good()[0], { name: B, text: fixtureAdr('0002', { status: 'Approved', decision: 'D2' }) }]
    expect(run(files)).toEqual([`${B}: Status "Approved" is not Proposed, Accepted or Superseded by NNNN`])
  })

  it('reports a missing heading', () => {
    const files = [{ name: A, text: fixtureAdr('0001', { drop: '## Until accepted' }) }]
    expect(run(files)).toEqual([`${A}: missing heading "## Until accepted"`])
  })

  it('reports an Accepted ADR without a Decision record URL', () => {
    const files = [{ name: A, text: fixtureAdr('0001', { status: 'Accepted' }) }]
    expect(run(files)).toEqual([`${A}: Accepted without a Decision record URL starting with ${DECISION_RECORD_PREFIX}`])
  })

  it('reports an Accepted ADR whose record points outside this repository', () => {
    const files = [{ name: A, text: fixtureAdr('0001', { status: 'Accepted', record: 'https://example.com/decision' }) }]
    expect(run(files)).toEqual([`${A}: Accepted without a Decision record URL starting with ${DECISION_RECORD_PREFIX}`])
  })

  it('reports an Accepted ADR without Decided by', () => {
    const files = [{ name: A, text: fixtureAdr('0001', { status: 'Accepted', record: RECORD, decidedBy: '' }) }]
    expect(run(files)).toEqual([`${A}: Accepted without Decided by`])
  })

  it('reports an em-dash', () => {
    const text = fixtureAdr('0001', { extraText: `One clause ${EM_DASH} another.` })
    expect(run([{ name: A, text }])).toEqual([`${A}: em-dash (U+2014) on line ${lineOf(text, EM_DASH)}; use a comma, colon or parentheses`])
  })

  it('reports a file of 151 lines', () => {
    const base = lineCount(fixtureAdr('0001'))
    const text = fixtureAdr('0001', { extraLines: 151 - base })
    expect(lineCount(text)).toBe(151)
    expect(run([{ name: A, text }])).toEqual([`${A}: 151 lines, more than 150`])
  })

  it('accepts a file of exactly 150 lines', () => {
    const text = fixtureAdr('0001', { extraLines: 150 - lineCount(fixtureAdr('0001')) })
    expect(lineCount(text)).toBe(150)
    expect(run([{ name: A, text }])).toEqual([])
  })

  // Built from parts so this file itself never holds a secret-looking token.
  const secrets: [string, string][] = [
    ['-----BEGIN', ['-----', 'BEGIN RSA PRIVATE KEY-----'].join('')],
    ['ghp_', ['gh', 'p_', 'a'.repeat(36)].join('')],
    ['github_pat_', ['github', '_pat_', '11A'.repeat(10)].join('')],
    ['sk-ant-', ['sk', '-ant-', 'api03-xyz'].join('')],
    ['AKIA key id', ['AK', 'IA', 'ABCDEFGHIJ234567'].join('')],
  ]
  for (const [label, secret] of secrets) {
    it(`reports a secret-looking string (${label})`, () => {
      const text = fixtureAdr('0001', { extraText: `Key: ${secret}` })
      expect(run([{ name: A, text }])).toEqual([`${A}: text that looks like a secret (${label}) on line ${lineOf(text, secret)}`])
    })
  }

  it('does not mistake AKIA followed by fewer than 16 capitals for a key id', () => {
    const files = [{ name: A, text: fixtureAdr('0001', { extraText: 'AKIA is the prefix of AWS key ids.' }) }]
    expect(run(files)).toEqual([])
  })

  it('reports a secret-looking string in the index too', () => {
    const files = good()
    const leak = ['gh', 'p_', 'b'.repeat(36)].join('')
    const index = `${fixtureIndex(files)}\n${leak}\n`
    expect(run(files, index)).toEqual([`README.md: text that looks like a secret (ghp_) on line ${lineOf(index, leak)}`])
  })

  it('reports headings out of order', () => {
    const files = [{ name: A, text: fixtureAdr('0001', { swap: ['## Options', '## Recommendation'] }) }]
    expect(run(files)).toEqual([`${A}: headings are not in the order of TEMPLATE.md`])
  })

  it('reports an index row whose Status differs from the file', () => {
    const files = good()
    const index = fixtureIndex(files).replace('| Proposed |', '| Accepted |')
    expect(run(files, index)).toEqual([`README.md: row for ${A} shows Status "Accepted" but the file says "Proposed"`])
  })

  it('reports a first line that is not "# NNNN. <title>" with the file number', () => {
    const wrongNumber = [{ name: A, text: fixtureAdr('0001', { title: '# 0009. Wrong number' }) }]
    expect(run(wrongNumber)).toEqual([`${A}: first line is not "# 0001. <title>"`])
    const noNumber = [{ name: A, text: fixtureAdr('0001', { title: '# Fixture decision without a number' }) }]
    expect(run(noNumber, fixtureIndex([{ name: A, text: fixtureAdr('0001') }]))).toEqual([`${A}: first line is not "# 0001. <title>"`])
  })

  it('reports a bad Date and a bad Decision', () => {
    const files = [{ name: A, text: fixtureAdr('0001', { date: '29 Nov 2026', decision: 'decision one' }) }]
    expect(run(files)).toEqual([`${A}: Date "29 Nov 2026" is not YYYY-MM-DD`, `${A}: Decision "decision one" is not D<n>`])
  })

  it('reports a file name that does not follow NNNN-short-name.md', () => {
    const name = 'adr-one.md'
    const files = [{ name, text: fixtureAdr('0001') }]
    expect(run(files)).toEqual([`${name}: file name is not NNNN-short-name.md`])
  })

  it('reports two ADRs with the same number', () => {
    const files = [good()[0], { name: '0001-fixture-c.md', text: fixtureAdr('0001') }]
    expect(run(files)).toEqual(['0001-fixture-c.md: number 0001 is also used by 0001-fixture-a.md'])
  })

  it('reports Superseded by an ADR that does not exist, and accepts one that does', () => {
    const missing = [{ name: A, text: fixtureAdr('0001', { status: 'Superseded by 0007' }) }]
    expect(run(missing)).toEqual([`${A}: superseded by 0007, which does not exist`])
    const present = [{ name: A, text: fixtureAdr('0001', { status: 'Superseded by 0002' }) }, good()[1]]
    expect(run(present)).toEqual([])
  })

  it('reports two index rows for one file', () => {
    const files = good()
    const index = fixtureIndex(files, [fixtureRow(A, files[0].text)])
    expect(run(files, index)).toEqual([`README.md: more than one row for ${A}`])
  })
})
