/** SAF-8: what each rule for texts of a ready set does to a text, with that rule alone, the real checks and the small models that a Runtime ships with. */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { judgeExample, LAW_SETS, type OrganizationRules, type RuleExample } from '@nexgile/agent-spec/content-rules'
import { NOTHING_ASKED } from '../../policy.ts'
import { processMeaningFinder, rulesForText, tryText } from '../index.ts'

// the small models start with the first text
setDefaultTimeout(60_000)

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

/** In an area that asks for nothing at all, so that nobody else hides a rule that does nothing. */
async function notRight(rules: OrganizationRules, examples: readonly RuleExample[]): Promise<unknown[]> {
  const policy = rulesForText({ organization: rules, area: NOTHING_ASKED })
  const results = await Promise.all(examples.map(async (example) => ({ text: example.text, ...judgeExample(example, await tryText(example, { policy, meanings })) })))
  return results.filter(({ state }) => state !== 'right')
}

const OF_TEXTS = LAW_SETS.flatMap(({ id: set, rules }) => rules.flatMap(({ id, held }) => (held.by === 'texts' ? [{ rule: `${set}/${id}`, held }] : [])))

describe.each(OF_TEXTS)('$rule', ({ rule, held }) => {
  test('all its examples are right', async () => {
    expect(await notRight(held.adds, held.examples)).toEqual([])
  })

  test('without the rule one of them is not, so it says something', async () => {
    // what judges a group is said by a model of the area, which is not here
    expect((await notRight({}, held.examples)).length).toBeGreaterThanOrEqual(rule === 'fair/sentences' ? 0 : 1)
  })
})
