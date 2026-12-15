/**
 * OPS-09 step 5: every runbook in docs/runbooks starts with front matter (owner, last_reviewed, alerts), its alerts are
 * exactly the alert rules that name it, and the index (docs/runbooks/README.md) has one row per runbook that says the
 * same. The repository passes, and each mistake the check exists for is caught on a fixture folder.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { alertNamesIn, alertsByRunbook, indexRows, readRunbooks, runbookFiles, runbookIndexProblems } from '../runbooks/runbooks.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const TODAY = new Date().toISOString().slice(0, 10)

// GitHub's Windows runner sometimes pauses a few seconds (Tests run 48910232844: the repository's check took 5.8 s where it takes
// 10 to 20 ms, past Bun's 5 s)
setDefaultTimeout(30_000)

describe('the repository', () => {
  test('every runbook has front matter that agrees with the alert rules and the index', () => {
    expect(runbookIndexProblems(ROOT, TODAY)).toEqual([])
  })

  test('there are runbooks of both kinds: named by alert rules, and started by people', () => {
    const { runbooks } = readRunbooks(ROOT)
    expect(runbooks.length).toBe(runbookFiles(ROOT).length)
    expect(runbooks.filter((r) => r.alerts.length > 0).length).toBeGreaterThan(10)
    // The runbooks support and incidents start from (OPS-09) are people's, not an alert's
    const byPeople = runbooks.filter((r) => r.alerts.length === 0).map((r) => r.file)
    for (const f of ['security-incident.md', 'data-breach.md', 'support-escalation.md', 'comms-templates.md', 'account-recovery.md']) expect(byPeople).toContain(f)
  })
})

/**
 * What must never be written in a runbook or a support page (docs/runbooks/README.md, docs/support/process.md): a
 * person's email address (Nexgile's published support, security and privacy addresses, placeholders such as
 * `<your email>` and the reserved `.test`, `.example`, `.invalid` and `example.com` names are fine) or something shaped
 * like a key or a token.
 */
const PUBLISHED_ADDRESSES = /^(?:support|security|privacy)@nexgile\.com$/
const EMAIL = /[A-Za-z0-9._%+-]+@(?!(?:[A-Za-z0-9-]+\.)*(?:test|example|invalid|localhost)\b|example\.(?:com|org|net)\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
const SECRET_SHAPES: [string, RegExp | ((text: string) => boolean)][] = [
  ['an email address', (text) => [...text.matchAll(EMAIL)].some((m) => !PUBLISHED_ADDRESSES.test(m[0]))],
  ['an API key', /\bsk-[A-Za-z0-9_-]{16,}/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/],
  ['an AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['a signed token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./],
]
const secretsIn = (text: string) => SECRET_SHAPES.filter(([, shape]) => (typeof shape === 'function' ? shape(text) : shape.test(text))).map(([name]) => name)

describe('no secrets or addresses', () => {
  test('in a runbook or a support page', () => {
    const pages = ['runbooks', 'support'].flatMap((dir) => readdirSync(join(ROOT, 'docs', dir)).filter((f) => f.endsWith('.md')).map((f) => join('docs', dir, f)))
    expect(pages.length).toBeGreaterThan(35)
    for (const page of pages) expect([page, secretsIn(readFileSync(join(ROOT, page), 'utf8'))]).toEqual([page, []])
  })

  test('each shape is caught, and placeholders and reserved names are not', () => {
    // Built from parts, so this file holds no whole key either
    const caught = ['ops' + '@nexgile.com', 'sk-' + 'a1B2'.repeat(6), 'ghp_' + 'x'.repeat(36), 'AKIA' + 'ABCDEFGHIJKLMNOP', '-----BEGIN RSA ' + 'PRIVATE KEY-----', 'xoxb-' + '1234567890-abc', 'eyJ' + 'a'.repeat(12) + '.eyJ' + 'b'.repeat(12) + '.sig']
    expect(caught.map(secretsIn)).toEqual([['an email address'], ['an API key'], ['a GitHub token'], ['an AWS access key'], ['a private key'], ['a Slack token'], ['a signed token']])
    expect(['support@<domain>', 'owner@acme.test', 'a@b.example', 'person@example.com', 'NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL', 'sk-…'].flatMap(secretsIn)).toEqual([])
    expect(['support@nexgile.com', 'write to security@nexgile.com or privacy@nexgile.com'].flatMap(secretsIn)).toEqual([])
    expect(['support@nexgile.com and ' + 'aryan' + '@nexgile.com', 'support@nexgile.com.attacker' + '.net'].map(secretsIn)).toEqual([['an email address'], ['an email address']])
  })
})

const front = (owner: string, lastReviewed: string, alerts: string) => `---\nowner: ${owner}\nlast_reviewed: ${lastReviewed}\nalerts: ${alerts}\n---\n# Title\n\ntext\n`
const row = (file: string, owner: string, alerts: string, lastReviewed: string) => `| [${file}](${file}) | ${owner} | ${alerts} | page | ${lastReviewed} |`
const INDEX_HEAD = '# Runbooks\n\n| Runbook | Owner | Alerts | Severity | Last reviewed |\n|---|---|---|---|---|\n'
const rule = (alert: string, runbook: string) => ({
  alert,
  expr: 'vector(1) > 0',
  labels: { severity: 'page', owner: 'OPS-04' },
  annotations: { title: 'T', summary: 'S.', runbook_url: `docs/runbooks/${runbook}` },
})

describe('the check, on fixtures', () => {
  const made: string[] = []
  afterAll(() => {
    for (const dir of made) rmSync(dir, { recursive: true, force: true })
  })

  /** A repository with these runbooks, index rows and alert rules. */
  function fixture(runbooks: Record<string, string>, rows: string[], rules: ReturnType<typeof rule>[] = []): string {
    const root = mkdtempSync(join(tmpdir(), 'runbook-index-'))
    made.push(root)
    mkdirSync(join(root, 'docs', 'runbooks'), { recursive: true })
    mkdirSync(join(root, 'infra', 'observability', 'alerts'), { recursive: true })
    for (const [file, text] of Object.entries(runbooks)) writeFileSync(join(root, 'docs', 'runbooks', file), text)
    writeFileSync(join(root, 'docs', 'runbooks', 'README.md'), `${INDEX_HEAD}${rows.join('\n')}\n`)
    writeFileSync(join(root, 'infra', 'observability', 'alerts', 'a.yaml'), JSON.stringify({ groups: [{ name: 'a', rules }] }))
    return root
  }

  test('a good folder passes: one runbook named by two rules, one started by people', () => {
    const root = fixture(
      { 'api-latency.md': front('OPS-04', '2026-11-30', '[LatencyP95, LatencyP99]'), 'keys.md': front('PLT-09', '2026-12-01', '[]') },
      [row('api-latency.md', 'OPS-04', '`LatencyP95`, `LatencyP99`', '2026-11-30'), row('keys.md', 'PLT-09', 'None (people start it)', '2026-12-01')],
      [rule('LatencyP95', 'api-latency.md'), rule('LatencyP99', 'api-latency.md#slow-queries')],
    )
    expect(runbookIndexProblems(root, '2026-12-03')).toEqual([])
    expect(alertsByRunbook(root)).toEqual(new Map([['api-latency.md', ['LatencyP95', 'LatencyP99']]]))
  })

  test('a runbook without front matter, or with each field wrong', () => {
    const root = fixture(
      {
        'none.md': '# No front matter\n',
        'bad.md': front('platform team', '3 December', 'ApiDown'),
        'twice.md': front('OPS-04', '2026-12-31', '[A, A]'),
        'extra.md': '---\nowner: OPS-04\nlast_reviewed: 2026-12-01\nalerts: []\nreviewer: someone\n---\n',
        'broken.md': '---\nowner: [OPS-04\n---\n',
      },
      [],
    )
    // A runbook whose front matter is wrong is left out of the index check (an empty index here) until it is fixed
    const problems = runbookIndexProblems(root, '2026-12-03')
    expect(problems[3]).toStartWith('broken.md: front matter is not YAML')
    expect(problems.toSpliced(3, 1)).toEqual([
      'bad.md: owner "platform team" is not an issue id such as OPS-04',
      'bad.md: last_reviewed "3 December" is not a day (YYYY-MM-DD)',
      'bad.md: alerts is not a list of alert names ([] for a runbook people start)',
      'extra.md: unknown front matter key "reviewer"',
      'none.md: no front matter (owner, last_reviewed, alerts)',
      'twice.md: alerts lists a name twice',
    ])
  })

  test('the alerts in the front matter are exactly the rules that name the runbook', () => {
    const root = fixture(
      { 'down.md': front('OPS-04', '2026-12-01', '[ApiDown, Retired]') },
      [row('down.md', 'OPS-04', '`ApiDown`, `Retired`', '2026-12-01')],
      [rule('ApiDown', 'down.md'), rule('ApiErrors', 'down.md')],
    )
    expect(runbookIndexProblems(root, '2026-12-03')).toEqual([
      'down.md: front matter lists Retired, which no alert rule names this runbook for',
      'down.md: alert rule ApiErrors names this runbook; its front matter does not list it',
    ])
  })

  test('a review dated after today', () => {
    const root = fixture({ 'later.md': front('OPS-04', '2026-12-04', '[]') }, [row('later.md', 'OPS-04', '', '2026-12-04')])
    expect(runbookIndexProblems(root, '2026-12-03')).toEqual(['later.md: last_reviewed 2026-12-04 is after today (2026-12-03)'])
    expect(runbookIndexProblems(root, '2026-12-04')).toEqual([])
  })

  test('the index: a missing row, two rows, a row for a missing file, and a different owner, review or alert', () => {
    const root = fixture(
      {
        'missing.md': front('OPS-04', '2026-12-01', '[]'),
        'twice.md': front('OPS-04', '2026-12-01', '[]'),
        'differs.md': front('PLT-12', '2026-12-01', '[EmailBacklog]'),
      },
      [
        row('twice.md', 'OPS-04', '', '2026-12-01'),
        row('twice.md', 'OPS-04', '', '2026-12-01'),
        row('gone.md', 'OPS-04', '', '2026-12-01'),
        row('differs.md', 'OPS-04', '`EmailBounces`', '2026-11-01'),
      ],
      [rule('EmailBacklog', 'differs.md')],
    )
    expect(runbookIndexProblems(root, '2026-12-03')).toEqual([
      'README.md: a row for gone.md, which does not exist',
      "README.md: differs.md's owner is PLT-12, the index says \"OPS-04\"",
      'README.md: differs.md was last reviewed 2026-12-01, the index says "2026-11-01"',
      "README.md: differs.md's row does not list EmailBacklog",
      "README.md: differs.md's row lists EmailBounces, which its front matter does not",
      'README.md: no row for missing.md',
      'README.md: 2 rows for twice.md',
    ])
  })

  test('the index rows and the alert names in a cell', () => {
    const readme = `${INDEX_HEAD}${row('a.md', 'OPS-04', '`ApiDown` (page), `ApiErrors`', '2026-12-01')}\n| not a link | x | y | z | w |\n| [a.md](b.md) | x | y | z | w |\nText with a [b.md](b.md) link.\n`
    expect(indexRows(readme)).toEqual([{ file: 'a.md', owner: 'OPS-04', alerts: '`ApiDown` (page), `ApiErrors`', lastReviewed: '2026-12-01' }])
    expect(alertNamesIn('`ApiDown` (page), `ApiErrors`, `api_requests_total`, None')).toEqual(['ApiDown', 'ApiErrors'])
  })
})
