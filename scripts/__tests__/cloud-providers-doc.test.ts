/**
 * RUN-11 steps 1 and 2: `docs/cloud-providers.md` (the terms review) and the runner's sign-in policy agree, and
 * the review has a row for every provider the cloud offers.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLOUD_SIGNIN_POLICY, type CloudSignIn, type SignInPolicyEntry } from '../../apps/cloud-runner/src/providers/signin-policy.ts'
import { CLOUD_PROVIDER_RULES } from '../../packages/shared/src/config/provider-availability.ts'

const DOC = join(import.meta.dir, '../../docs/cloud-providers.md')
const VERDICTS = ['allowed', 'allowed with conditions', 'not allowed', 'unclear: asked provider', 'pending review'] as const
const ALLOWING = new Set(['allowed', 'allowed with conditions'])

/** The rows of the markdown table under `heading`, as objects keyed by the header cells. */
function tableUnder(markdown: string, heading: string): Record<string, string>[] {
  const lines = markdown.split('\n')
  const start = lines.findIndex(line => line.trim() === heading)
  if (start < 0) throw new Error(`no heading ${heading}`)
  const tableStart = lines.findIndex((line, i) => i > start && line.startsWith('|'))
  const split = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
  const header = split(lines[tableStart]!)
  const rows: Record<string, string>[] = []
  for (let i = tableStart + 2; i < lines.length && lines[i]!.startsWith('|'); i++) {
    const cells = split(lines[i]!)
    expect(cells.length).toBe(header.length)
    rows.push(Object.fromEntries(header.map((name, j) => [name, cells[j]!])))
  }
  return rows
}

const ids = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map(m => m[1]!)

/** What is wrong between the policy and the sign-in rows (empty when they agree). */
function signInProblems(rows: Record<string, string>[], policy: Readonly<Record<CloudSignIn, SignInPolicyEntry>>): string[] {
  const problems: string[] = []
  const keys = Object.keys(policy) as CloudSignIn[]
  const byKey = new Map(rows.map(row => [ids(row['Policy key']!)[0], row]))
  for (const key of keys) {
    const row = byKey.get(key)
    if (!row) {
      problems.push(`${key}: no row`)
      continue
    }
    const entry = policy[key]
    if (entry.enabled && !ALLOWING.has(row.Verdict!)) problems.push(`${key}: enabled in the policy, but the review says ${row.Verdict}`)
    if (entry.enabled && entry.reviewed !== row.Date) problems.push(`${key}: the policy's reviewed date ${entry.reviewed} is not the row's ${row.Date || '(none)'}`)
    if (!entry.enabled && entry.reviewed !== null && entry.reviewed !== row.Date) problems.push(`${key}: the policy's reviewed date ${entry.reviewed} is not the row's ${row.Date || '(none)'}`)
  }
  for (const key of byKey.keys()) if (!keys.includes(key as CloudSignIn)) problems.push(`${key}: a row without a policy entry`)
  return problems
}

describe('docs/cloud-providers.md', () => {
  const markdown = readFileSync(DOC, 'utf8')
  const signIns = tableUnder(markdown, '### Subscription sign-ins')
  const apiKeys = tableUnder(markdown, '### API keys')

  it('agrees with CLOUD_SIGNIN_POLICY', () => {
    expect(signInProblems(signIns, CLOUD_SIGNIN_POLICY)).toEqual([])
  })

  it('catches a sign-in switched on without its review, or with another date', () => {
    const on = (reviewed: string | null) => ({ ...CLOUD_SIGNIN_POLICY, copilot: { enabled: true, reviewed } })
    expect(signInProblems(signIns, on(null))).toEqual([
      'copilot: enabled in the policy, but the review says pending review',
      'copilot: the policy\'s reviewed date null is not the row\'s (none)',
    ])
    const reviewed = signIns.map(row => (ids(row['Policy key']!)[0] === 'copilot' ? { ...row, Verdict: 'allowed', Date: '2026-12-01', Reviewer: 'Aryan' } : row))
    expect(signInProblems(reviewed, on('2026-12-01'))).toEqual([])
    expect(signInProblems(reviewed, on('2026-11-30'))).toEqual(['copilot: the policy\'s reviewed date 2026-11-30 is not the row\'s 2026-12-01'])
    const notAllowed = reviewed.map(row => (ids(row['Policy key']!)[0] === 'copilot' ? { ...row, Verdict: 'not allowed' } : row))
    expect(signInProblems(notAllowed, on('2026-12-01'))).toEqual(['copilot: enabled in the policy, but the review says not allowed'])
    expect(signInProblems(signIns.slice(1), CLOUD_SIGNIN_POLICY)).toEqual(['claude_subscription: no row'])
  })

  it('has a row for every provider id the cloud offers with a key', () => {
    const offered = Object.entries(CLOUD_PROVIDER_RULES).filter(([, rule]) => rule.kind === 'available' || rule.kind === 'public-url').map(([id]) => id)
    const listed = apiKeys.flatMap(row => ids(row.Ids!))
    expect(offered.filter(id => !listed.includes(id))).toEqual([])
    expect(listed.filter(id => !offered.includes(id))).toEqual([])
    expect(new Set(listed).size).toBe(listed.length)
    // Step 1's named providers are there
    for (const id of ['anthropic', 'openai', 'google', 'openrouter', 'azure-openai-responses', 'amazon-bedrock', 'vertex', 'microsoft-foundry']) expect(listed).toContain(id)
  })

  it('uses only the review\'s verdicts, and a filled verdict has its date and reviewer', () => {
    const verdicts: [Record<string, string>, string][] = [
      ...signIns.map(row => [row, row.Verdict!] as [Record<string, string>, string]),
      ...apiKeys.flatMap(row => [[row, row['Own key']!], [row, row['Organisation key']!]] as [Record<string, string>, string][]),
    ]
    for (const [row, verdict] of verdicts) {
      expect(VERDICTS as readonly string[]).toContain(verdict)
      if (verdict !== 'pending review') {
        expect(row.Date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(row.Reviewer!.length).toBeGreaterThan(0)
      }
    }
  })
})
