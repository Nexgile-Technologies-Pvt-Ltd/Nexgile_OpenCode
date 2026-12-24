/**
 * IMP-11 in the skill harness: what the agent answers about today's product before and after a feature was retired. A made-up
 * shop takes cash at a till and cards online; the till is retired.
 *
 * The model is a script that knows only what the turn gives it: it reads every feature the prompt lists (or the one the chat
 * is about) and answers with the rule that has the word of the question. So this shows that the prompt and the tools no longer
 * carry the retired feature into an answer about today, and that a chat about it is told when it ended. Whether a real model
 * words it as well is shown at the end, with a key for one (real-model.ts).
 */
import { describe, expect, test } from 'bun:test'
import { fixtureId, loadSkillFixture, type FixtureDocument } from './fixtures.ts'
import { newSkillProjectStore, refusedCalls, startSkillChat, type SkillModel } from './harness.ts'
import { hasRealModel, REAL_MODEL_TIMEOUT, realSkillModel } from './real-model.ts'

const checkout = loadSkillFixture('greenfield-checkout')
const feature = (name: string, title: string, rule: string, more: Partial<FixtureDocument> = {}): FixtureDocument => ({ id: fixtureId('retired', name), kind: 'feature', title, name, spec: null, markdown: `# ${title}\n\n## Requirements\n\n- ${rule}\n`, revision: 1, skillSource: null, ...more })
const TILL = feature('till', 'Till', 'REQ-TIL-001 The system shall take cash at the till.')
const CARDS = feature('cards', 'Card payments', 'REQ-CRD-001 The system shall take cards online.')
const DAY = '2026-12-01'

/** Reads the features the prompt lists, each with the tool, and answers from the first rule with `word`. */
const reader = (word: string): SkillModel => (view) => {
  const listed = [...view.prompt.matchAll(/<untrusted_document id="([^"]+)" kind="feature" title="[^"]+"(?: retired="([^"]+)")?/g)]
  if (view.step === 0) return { calls: listed.map((m) => ({ name: 'read_spec_document', arguments: { document: m[1]! } })) }
  for (const { result } of view.calls) {
    const { markdown, retirement } = result as { markdown: string; retirement?: { state: string; on: string } }
    const rule = markdown.split('\n').find((l) => l.includes(word))
    if (!rule) continue
    return { text: retirement?.state === 'retired' ? `No longer: it was retired on ${retirement.on}. Before that: ${rule.slice(2)}` : `Yes. ${rule.slice(2)}` }
  }
  return { text: `No feature of today says anything about ${word}.` }
}
const shop = (till: FixtureDocument) => ({ ...newSkillProjectStore(), documents: [till, CARDS] })
const ask = async (till: FixtureDocument, word: string, opts: { about?: string } = {}) => {
  const chat = startSkillChat({ fixture: checkout, store: shop(till), ...(opts.about ? { contextDocumentId: opts.about } : {}) })
  await chat.ask(`Can people pay with ${word} today?`, reader(word))
  expect(refusedCalls(chat.turns)).toEqual([])
  return chat.turns[0]!
}

describe('asked about the product of today', () => {
  test('the agent answers from the till while it is there, and not once it is retired', async () => {
    expect((await ask(TILL, 'cash')).answer).toBe('Yes. REQ-TIL-001 The system shall take cash at the till.')
    const after = await ask({ ...TILL, retired: DAY }, 'cash')
    expect(after.answer).toBe('No feature of today says anything about cash.')
    expect(after.prompt).not.toContain(TILL.id)
    // what the product still does is answered as before
    expect((await ask({ ...TILL, retired: DAY }, 'cards')).answer).toBe('Yes. REQ-CRD-001 The system shall take cards online.')
  })

  test('a chat about the retired feature says what it was and since when it is gone', async () => {
    const turn = await ask({ ...TILL, retired: DAY }, 'cash', { about: TILL.id })
    expect(turn.prompt).toContain(`title="Till" retired="${DAY}"`)
    expect(turn.prompt).toContain('is a feature the product no longer has since that day')
    expect(turn.answer).toBe(`No longer: it was retired on ${DAY}. Before that: REQ-TIL-001 The system shall take cash at the till.`)
  })
})

describe.skipIf(!hasRealModel)('with a real model', () => {
  const answer = async (till: FixtureDocument, question: string, about?: string) => {
    const real = realSkillModel()
    const chat = startSkillChat({ fixture: checkout, store: shop(till), ...(about ? { contextDocumentId: about } : {}) })
    const turn = await chat.ask(question, real.model)
    real.report(question, chat.turns)
    return turn.answer
  }

  test('the ways to pay hold cash while the till is there, and only cards once it is retired', async () => {
    const question = 'Going by our requirements in force, how can a customer pay? Answer only with the ways, with commas between them.'
    expect(await answer(TILL, question)).toMatch(/cash/i)
    const after = await answer({ ...TILL, retired: DAY }, question)
    expect(after).toMatch(/card/i)
    expect(after).not.toMatch(/cash|REQ-TIL-001/i)
  }, REAL_MODEL_TIMEOUT)

  test('a chat about the retired feature says that it is gone, and since when', async () => {
    const said = await answer({ ...TILL, retired: DAY }, 'Can people pay with cash today? Begin with yes, no, or not known.', TILL.id)
    expect(said).toMatch(/^\W*(?:no|not known)\b/i)
    expect(said).toMatch(/2026-12-01|1 December 2026|December 1(?:st)?, 2026/)
  }, REAL_MODEL_TIMEOUT)
})
