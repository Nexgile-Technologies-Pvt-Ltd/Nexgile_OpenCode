import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { averages, buildComparison, CRITERIA, parseScores } from '../build-benchmark-comparison'

const bench = JSON.parse(readFileSync(join(import.meta.dir, '../../apps/electron/e2e/fixtures/benchmark/prompts.json'), 'utf8'))

describe('benchmark prompts (ART-64)', () => {
  test('12 prompts, two per area, unique ids, each with facts that appear in its prompt', () => {
    expect(bench.prompts).toHaveLength(12)
    const areas: Record<string, number> = {}
    for (const p of bench.prompts) areas[p.area] = (areas[p.area] ?? 0) + 1
    expect(Object.values(areas)).toEqual([2, 2, 2, 2, 2, 2])
    expect(new Set(bench.prompts.map((p: { id: string }) => p.id)).size).toBe(12)
    for (const p of bench.prompts) {
      expect(p.facts.length).toBeGreaterThan(0)
      // Computed facts (the calculator's payment) are the only ones not quoted from the prompt
      const quoted = p.facts.filter((f: string) => !p.prompt.toLowerCase().includes(f.toLowerCase()))
      expect(quoted.length, `${p.id}: ${quoted.join(', ')}`).toBeLessThanOrEqual(p.id === 'tool-calculator' ? 1 : 0)
    }
  })

  test('the calculator\'s payment fact is the real payment, in pence or whole pounds (#553)', () => {
    const calc = bench.prompts.find((p: { id: string }) => p.id === 'tool-calculator')
    // £250,000 at 4.5% a year over 25 years, paid monthly
    const r = 0.045 / 12
    const payment = 250_000 * r / (1 - (1 + r) ** -300)
    const pounds = (n: number, digits: number) => n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    expect(calc.facts.filter((f: string) => !calc.prompt.includes(f))).toEqual([`${pounds(payment, 2)}|${pounds(payment, 0)}`])
  })
})

describe('scores', () => {
  test('parses the page\'s CSV export and skips the header and bad rows', () => {
    const scores = parseScores('reviewer,prompt,side,criterion,score\nAna,deck-pitch,nexgile,works,4\nAna,deck-pitch,claude,works,5\n"Ben, QA",deck-pitch,nexgile,works,2\nAna,deck-pitch,nexgile,works,9\n\n')
    expect(scores).toHaveLength(3)
    expect(averages(scores)).toEqual({ nexgile: { works: 3 }, claude: { works: 5 } })
  })
})

describe('comparison page', () => {
  test('pairs both sides per prompt, marks missing captures, and shows saved scores', () => {
    const run = mkdtempSync(join(tmpdir(), 'bench-'))
    try {
      mkdirSync(join(run, 'nexgile', 'deck-pitch'), { recursive: true })
      writeFileSync(join(run, 'nexgile', 'deck-pitch', '1280-light.png'), 'x')
      writeFileSync(join(run, 'nexgile', 'deck-pitch', 'result.json'), JSON.stringify({ verdict: 'artifact', type: 'slides', seconds: 35, calls: ['create_artifact'], missing: ['8,400'], check: { ok: true }, contentFile: 'content.json' }))
      mkdirSync(join(run, 'claude', 'deck-pitch'), { recursive: true })
      writeFileSync(join(run, 'claude', 'meta.json'), JSON.stringify({ date: '2026-11-25', plan: 'Pro', model: 'default' }))
      mkdirSync(join(run, 'scores'))
      writeFileSync(join(run, 'scores', 'a.csv'), 'reviewer,prompt,side,criterion,score\nAna,deck-pitch,nexgile,facts,3\n')
      const html = buildComparison(run, bench)
      expect(html.match(/<article class="prompt"/g)).toHaveLength(12)
      expect(html).toContain('src="nexgile/deck-pitch/1280-light.png"')
      expect(html).toContain('Claude: 1280 px, light not captured')
      expect(html).toContain('missing 8,400')
      expect(html).toContain('2026-11-25, Pro, default')
      expect(html).toContain('Saved scores from Ana')
      // 5 criteria x 2 sides x 2 reviewers per prompt
      expect(html.match(/<select data-key=/g)).toHaveLength(12 * CRITERIA.length * 4)
    } finally {
      rmSync(run, { recursive: true, force: true })
    }
  })
})
