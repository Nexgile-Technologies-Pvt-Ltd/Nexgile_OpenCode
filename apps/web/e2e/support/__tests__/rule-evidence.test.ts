/** RUL-1.3: what the nightly run says of the code behind the rules it proposed (`specs/support/rule-evidence.ts`). */
import { describe, expect, test } from 'bun:test'
import { proposedRules } from '@nexgile/spec-model/skills/proposed-rules'
import type { SkillRunAnswer } from '@nexgile/spec-model/skills/rubric-checks'
import { evidenceLine, evidenceReport, judgeEvidence, PIECES_PER_QUESTION } from '../../specs/support/rule-evidence.ts'

const piece = (rule: string, over: Record<string, unknown> = {}) => ({ rule, path: 'src/refund.ts', lineFrom: 3, quote: 'if (amount > 500) return "approval"', ...over })
function rulesOf(count: number, evidence: unknown[], text = '') {
  const markdown = `## Requirements\n\n${Array.from({ length: count }, (_, i) => `- REQ-REF-${String(i + 1).padStart(3, '0')}: Rule ${i + 1}.`).join('\n')}\n`
  const answers: SkillRunAnswer[] = [{ message: 'q', text, card: null, proposals: [], calls: [{ name: 'propose_document', accepted: true, arguments: { type: 'feature', title: 'Refunds', name: 'refunds', markdown, evidence } }] }]
  return proposedRules(answers)
}
const said = (pieces: unknown) => JSON.stringify({ pieces })

describe('judgeEvidence', () => {
  test('each rule goes with its lines and the part they are for, and the answers come back to their pieces', async () => {
    const rules = rulesOf(3, [piece('REQ-REF-001', { part: 'the limit' }), piece('REQ-REF-002', { lineFrom: 5, lineTo: 7, repository: 'acme/api' })], '**Rules without evidence**\n\n- REQ-REF-003: nothing says it.')
    const asked: string[] = []
    const verdicts = await judgeEvidence(async (_, user) => {
      asked.push(user)
      return `\`\`\`json\n${said([{ n: 2, supports: false, reason: 'It only\ncalls it.' }, { n: 1, supports: true, reason: 'The limit.' }])}\n\`\`\``
    }, rules)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('## 1\nRule: Rule 1.\nThese lines are for: the limit\nLines src/refund.ts:3:\n```\nif (amount > 500) return "approval"\n```')
    expect(asked[0]).toContain('## 2\nRule: Rule 2.\nLines acme/api//src/refund.ts:5-7:')
    expect(verdicts.map((v) => [v.rule.id, v.supports, v.reason])).toEqual([['REQ-REF-001', true, 'The limit.'], ['REQ-REF-002', false, 'It only calls it.']])
    expect(evidenceLine(rules, verdicts)).toBe('2 of 3 rules have evidence (66.7 %), 1 named as without; 2 pieces, of which 1 show their rule as the judge reads them (50 %)')
    const report = evidenceReport(rules, verdicts)
    // what does not show its rule comes first, then the others, then the rules without evidence
    expect([...report.matchAll(/^## (.*)$/gm)].map((m) => m[1])).toEqual(['REQ-REF-002 (refunds): DOES NOT SHOW IT', 'REQ-REF-001 (refunds): shows it', 'REQ-REF-003 (refunds): no evidence, as the run says'])
    expect(report).toContain('Rule 1. [the limit]\n\nsrc/refund.ts:3. The limit.\n\n```\nif (amount > 500) return "approval"\n```')
  })

  test('many pieces are asked in parts; one failed, unreadable or half answer leaves only its own pieces out', async () => {
    const count = PIECES_PER_QUESTION * 3 + 1
    const rules = rulesOf(count, Array.from({ length: count }, (_, i) => piece(`REQ-REF-${String(i + 1).padStart(3, '0')}`)))
    let n = 0
    const verdicts = await judgeEvidence(async () => {
      n++
      if (n === 1) throw new Error('502')
      if (n === 2) return 'I think they are fine.'
      if (n === 3) return said([null, { n: 1, supports: true }, { n: 2, supports: 'yes' }, { n: 0, supports: true }, { n: 999, supports: true }, 'x'])
      return said({ n: 1, supports: true })
    }, rules)
    expect(n).toBe(4)
    expect(verdicts.filter((v) => v.supports !== null).map((v) => v.rule.id)).toEqual([`REQ-REF-${String(PIECES_PER_QUESTION * 2 + 1).padStart(3, '0')}`])
    expect(evidenceLine(rules, verdicts)).toBe(`${count} of ${count} rules have evidence (100 %); ${count} pieces, of which 1 show their rule as the judge reads them (100 %); ${count - 1} pieces not judged`)
  })

  test('nothing to read asks nothing; code with a fence in it stays code in the report', async () => {
    const none = rulesOf(1, [])
    expect(await judgeEvidence(() => Promise.reject(new Error('not asked')), none)).toEqual([])
    expect(evidenceLine(none, [])).toBe('0 of 1 rules have evidence (0 %); 0 pieces, of which 0 show their rule as the judge reads them (none)')
    expect(evidenceReport(none, [])).toContain('## REQ-REF-001 (refunds): no evidence\n')
    const fenced = rulesOf(1, [piece('REQ-REF-001', { quote: 'const doc = "```ts\\n```"' })])
    expect(evidenceReport(fenced, await judgeEvidence(async () => said([{ n: 1, supports: true, reason: '' }]), fenced))).toContain('````\nconst doc = "```ts\\n```"\n````')
  })
})
