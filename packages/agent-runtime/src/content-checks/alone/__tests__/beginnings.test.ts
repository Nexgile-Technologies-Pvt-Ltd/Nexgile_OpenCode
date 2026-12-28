/** SAF-2: the examples of each ready beginning stay right with its own rules, looked at with the real checks and the small models that a Runtime ships with. */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addRules, judgeExample, OrganizationRulesSchema, RULE_BEGINNINGS } from '@nexgile/agent-spec/content-rules'
import { processMeaningFinder, rulesForText, tryText } from '../index.ts'

// the small models start with the first text
setDefaultTimeout(60_000)

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

async function broken(rules: (typeof RULE_BEGINNINGS)[number]['rules'], examples: (typeof RULE_BEGINNINGS)[number]['examples']): Promise<unknown[]> {
  const policy = rulesForText({ organization: rules })
  const results = await Promise.all(examples.map(async (example) => ({ text: example.text, ...judgeExample(example, await tryText(example, { policy, meanings })) })))
  return results.filter(({ state }) => state !== 'right')
}

describe.each([...RULE_BEGINNINGS])('$id', ({ rules, examples }) => {
  test('all its examples are right', async () => {
    expect(await broken(rules, examples)).toEqual([])
  })

  test('without its rules some of them are not, so they say something', async () => {
    expect((await broken({}, examples)).length).toBeGreaterThanOrEqual(8)
  })

  test('on top of the rules of another one they stay what the format allows', () => {
    for (const other of RULE_BEGINNINGS) expect(OrganizationRulesSchema.safeParse(addRules(other.rules, rules)).error?.issues ?? []).toEqual([])
  })
})
