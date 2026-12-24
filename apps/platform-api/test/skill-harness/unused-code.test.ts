/**
 * DBR-8 with a real model: the built-in skill Reverse engineering on the made-up old system with dead code (unused-code.ts), from the
 * first question to the report. What the skill has to do is shown with a scripted model in builtin-skills.test.ts; here a model
 * has only the skill, the tools and their answers, and `reverseEngineeringUnusedProblem` reads what it did. It needs a key
 * (real-model.ts) and the engine of the code graph.
 */
import { describe, expect, test } from 'bun:test'
import { REVERSE_ENGINEERING_UNUSED, reverseEngineeringUnusedProblem } from '@nexgile/spec-model/skills/rubric-checks'
import { codeGraphOf, graphRuns } from './code-graph.ts'
import { skillRunAnswers, startSkillChat, type SkillCardAnswers } from './harness.ts'
import { hasRealModel, realSkillModel } from './real-model.ts'
import { unusedFixture, unusedOf } from './unused-code.ts'

/** Cards, proposals and "continue" of one run at most. */
const ROUNDS = 10
const LIMIT = 1_200_000

describe.skipIf(!hasRealModel || !graphRuns)('with a real model', () => {
  test('the scope leaves out what nothing uses, what nobody knows is written with a question, and the report lists it', async () => {
    const old = unusedFixture()
    const graph = codeGraphOf(old)
    const real = realSkillModel()
    const chat = startSkillChat({ fixture: old, codeGraph: graph, unusedCode: [unusedOf(old.repository!, await graph.unused())] })
    try {
      // a run writes one area at a time: the person names the one that holds the code nobody can say anything of
      await chat.ask("Write this project's documents from its code. Take the web API and the database (api and db) as one area.", real.model, { chosen: 'reverse-engineering' })
      for (let round = 0; round < ROUNDS; round++) {
        const last = chat.turns.at(-1)!
        if (last.card) {
          const answers = last.card.map((q, i): NonNullable<SkillCardAnswers['answers']>[number] => {
            if (q.kind !== 'choice') return { question: i + 1, text: 'Nobody knows.' }
            const cooperative = q.options.findIndex((o) => /cooperative/i.test(o.label))
            const recommended = q.options.findIndex((o) => o.id === q.recommended)
            return { question: i + 1, option: 1 + Math.max(0, cooperative >= 0 ? cooperative : recommended) }
          })
          await chat.answer({ answers }, real.model)
          continue
        }
        for (const proposal of last.proposals) if (proposal.input.type !== 'note') chat.create(proposal.id, last.index)
        if (last.proposals.some((p) => p.input.type === 'note')) break
        await chat.ask('Continue: I created the documents you proposed and accepted their suggestions.', real.model, { chosen: 'reverse-engineering' })
      }
    } finally {
      graph.close()
      real.report('Reverse engineering of an old system', chat.turns)
    }
    // of what is probably never used a run leaves out what lies in its area: the other file belongs to a later run
    expect(reverseEngineeringUnusedProblem(skillRunAnswers(chat.turns), { ...REVERSE_ENGINEERING_UNUSED, files: ['db/clean_up.sql'] })).toBeNull()
  }, LIMIT)
})
