/** FDB-1: how the 25 examples are asked and judged, with a model that a test writes. No request leaves the machine. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { EXAMPLE_WORK_ITEMS, VERDICT_EXAMPLES, type VerdictExample } from '@nexgile/spec-model/skills/examples/feedback-verdicts'
import { examplePrompt, isMet, measureVerdicts, sayMeasurement, sum, wrongWith, type Asked } from '../lib/feedback-verdicts.ts'

const used = { costUsd: 0.0005, inputTokens: 3000, outputTokens: 200 }
const reply = (over: object): Asked => ({ text: `\`\`\`json\n${JSON.stringify({ verdict: 'new_wish', against: false, sentence: 'Nothing asks for it.', question: null, answer: 'write', restsOn: [], ...over })}\n\`\`\``, ...used })
const exampleOf = (prompt: string): VerdictExample => VERDICT_EXAMPLES.find((e) => prompt.includes(`\n${e.text}\n`))!
/** A model that knows the answers. */
const knows = (prompt: string): Promise<Asked> => {
  const e = exampleOf(prompt)
  return Promise.resolve(reply({ verdict: e.verdict, against: e.against ?? false, question: e.verdict === 'not_clear' ? 'What did you do?' : null, restsOn: e.names?.slice(0, 1) ?? [] }))
}

describe('the examples as a model is asked them', () => {
  test('a model that knows the answers gets all 25; the six that the dates decide are not asked', async () => {
    const asked: string[] = []
    const measured = await measureVerdicts({ ask: (prompt) => (asked.push(prompt), knows(prompt)) })
    expect(measured.filter((m) => !m.right).map((m) => [m.example.text, m.wrong])).toEqual([])
    expect(measured.map((m) => m.example)).toEqual([...VERDICT_EXAMPLES])
    expect(asked).toHaveLength(19)
    expect(sum(measured)).toEqual({ examples: 25, right: 25, falselyBack: 0, usdFor100: expect.closeTo(0.05, 6), tokens: { input: 57_000, output: 3800 } })
    expect(isMet(measured)).toBe(true)
  })

  test('the prompt holds the message, every requirement and work item', () => {
    for (const e of VERDICT_EXAMPLES) {
      const prompt = examplePrompt(e)
      expect(prompt).toContain(e.text)
      for (const w of EXAMPLE_WORK_ITEMS) expect(prompt).toContain(`key="${w.key}"`)
      expect(prompt.match(/<untrusted_requirement /g)).toHaveLength(10)
    }
  })

  test('no message that is measured stands in the skill, which would tell the model its answer', () => {
    const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    const [rules] = examplePrompt(VERDICT_EXAMPLES[0]!).split('## Data')
    const said = ` ${words(rules!).join(' ')} `
    const runs = (text: string) => words(text).flatMap((_, i, all) => (i + 4 <= all.length ? [all.slice(i, i + 4).join(' ')] : []))
    expect(VERDICT_EXAMPLES.flatMap((e) => runs(e.text).filter((run) => said.includes(` ${run} `)))).toEqual([])
  })

  test('what counts as wrong: another verdict, nothing named that decides it, against missing or made up, no answer', async () => {
    const of = (text: string) => VERDICT_EXAMPLES.find((e) => e.text.startsWith(text))!
    const said = async (e: VerdictExample, over: object) => (await measureVerdicts({ ask: () => Promise.resolve(reply(over)), examples: [e] }))[0]!.wrong
    expect(await said(of('Please add Apple Pay'), { verdict: 'new_wish' })).toBe('said new_wish')
    expect(await said(of('Please add Apple Pay'), { verdict: 'known_gap', restsOn: ['SHOP-7'] })).toBe('named SHOP-7, not SHOP-3')
    expect(await said(of('The jacket was 79'), { verdict: 'bug' })).toBe('named nothing, not R2')
    expect(await said(of('It throws me out'), { verdict: 'known_gap', restsOn: ['R9'] })).toBe('did not say that it was decided against')
    expect(await said(of('My aunt gave me'), { verdict: 'known_gap', restsOn: ['R10'], against: true })).toBe('said it was decided against')
    expect(await said(of('It is too bright'), { verdict: 'back_again' })).toBe('no answer that can be used')
    expect(wrongWith(of('It is too bright'), null)).toBe('no answer that can be used')
  })

  test('a model that says new to everything misses the target; one that fails says why; an unknown price is said', async () => {
    const lazy = await measureVerdicts({ ask: () => Promise.resolve(reply({})) })
    expect([sum(lazy).right, isMet(lazy)]).toEqual([11, false])
    const broken = await measureVerdicts({ ask: () => Promise.resolve({ text: null, problem: 'rate_limited: wait', costUsd: null, inputTokens: 0, outputTokens: 0 }), atOnce: 1 })
    expect(broken.find((m) => m.asked)!.wrong).toBe('no answer that can be used (rate_limited: wait)')
    const said = sayMeasurement(broken, 'a-model')
    expect(said).toContain('Right: 6 of 25')
    expect(said).toContain('nobody wrote down the prices')
    expect(sayMeasurement(lazy, 'a-model')).toContain('Cost of 100 messages: US$0.050')
    expect(said.split('\n').filter((l) => l.startsWith('| '))).toHaveLength(27)
  })
})

test('without a key it says so and asks nobody', () => {
  const { ANTHROPIC_API_KEY: _, ...env } = process.env
  const run = Bun.spawnSync(['bun', join(import.meta.dir, '../feedback-verdict-eval.ts')], { env, stderr: 'pipe', stdout: 'pipe' })
  expect([run.exitCode, run.stderr.toString().trim()]).toEqual([2, 'ANTHROPIC_API_KEY is not set. Only a key of your own counts, never one of a customer.'])
})
