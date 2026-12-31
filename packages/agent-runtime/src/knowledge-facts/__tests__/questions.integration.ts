/** From 20 documents to 40 answered questions (KBS-9): read, approve, join two names, ask. Whatever nobody can say is not guessed. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { careful, DOCUMENTS, writesPath } from './company.ts'
import { approveAll, askAll } from './measure.ts'
import { AREA, EDDIE, FACT_PLACES, type FactsWorld, factsWorld, OLGA, SVEN } from './world.ts'

describe.each(FACT_PLACES)('20 documents of a company, whose facts lie %s,', (place) => {
  let w: FactsWorld
  beforeAll(async () => {
    w = await factsWorld({ facts: place })
  })
  // every question that led to a path got its answer there
  afterAll(async () => {
    if (w.graph) expect([w.graph.answered.count > 40, w.graph.problems]).toEqual([true, []])
    await w.drop()
  })

  test('are read, approved by a person in groups, and two names of one supplier are joined with one press', async () => {
    const base = await w.company('company')
    expect(DOCUMENTS).toHaveLength(20)
    expect(await w.facts.view(AREA, EDDIE, base)).toMatchObject({ counts: { approved: 0, draft: 0, gone: 0, pairs: 0 }, readings: [], toRead: [{ source: null, documents: 20 }], may: { ask: true, decide: true, read: true, set: false, trust: false } })
    const reading = await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)
    expect(reading).toMatchObject({ number: 1, state: 'open', documents: 20, documentsRead: 0 })
    await w.readFacts()
    const view = await w.facts.view(AREA, EDDIE, base)
    // 10 parts, 12 of the order book, 8 deliveries, 6 sites, 3 owners, and the letter. The canteen gave two that no program takes over
    expect(view.readings[0]).toMatchObject({ state: 'done', documentsRead: 20, found: 40, approved: 0, known: 0, dropped: 2, unread: 0, calls: 20, why: null })
    expect(Number(view.readings[0]!.usd)).toBeGreaterThan(0)
    expect(Number(view.readings[0]!.usd)).toBeLessThan(5)
    expect(view.counts).toMatchObject({ approved: 0, draft: 40, pairs: 1 })
    expect(view.toRead).toEqual([])
    // nobody has approved anything, so nobody hears anything
    expect(await w.facts.ask(AREA, SVEN, base, 'Which orders wait because of P-20?')).toMatchObject({ cannot: 'no_name', facts: [] })

    const { groups } = await w.facts.waiting(AREA, EDDIE, base)
    expect(groups).toHaveLength(17)
    expect(groups[0]).toMatchObject({ count: 6 })
    expect(await approveAll(w, base)).toBe(40)
    expect((await w.facts.view(AREA, EDDIE, base)).counts).toMatchObject({ approved: 39, draft: 0 })

    // before anybody has joined them, the names are two suppliers, and the answer says that this is open
    const before = await w.facts.ask(AREA, SVEN, base, 'Which parts does Nordwerk deliver?')
    expect(before).toMatchObject({ cannot: null, isUndecided: true, count: 2 })
    const { pairs } = await w.facts.pairs(AREA, EDDIE, base)
    expect(pairs.map(({ one, two, why }) => [[one.name, two.name].sort(), why])).toEqual([[['Nordwerk', 'Nordwerk GmbH'], 'spelling']])
    await w.facts.decidePair(AREA, EDDIE, base, [pairs[0]!.one.id, pairs[0]!.two.id], { was: 'open', is: 'same' })
    expect(await w.facts.ask(AREA, SVEN, base, 'Which parts does Nordwerk deliver?')).toMatchObject({ cannot: null, isUndecided: false, count: 3 })
    expect((await w.facts.view(AREA, EDDIE, base)).counts).toMatchObject({ pairs: 0 })
  })

  test('answer 40 questions: at least 36 right, each with its pages, and none wrong', async () => {
    const outcomes = await askAll(w, 'company')
    const got = {
      right: outcomes.filter(({ end }) => end === 'right').length, others: outcomes.filter(({ end }) => end !== 'right').map(({ question, end }) => [question.question, end]),
      cannot: outcomes.flatMap(({ question, said }) => (said.cannot === null ? [] : [`${question.question} ${said.cannot}`])),
    }
    expect(got).toEqual({ right: 40, others: [], cannot: ['Which orders wait because of P-50? nothing', 'When was order 4711 placed? cannot', 'What does P-20 cost? cannot', 'Which orders wait because of P-99? no_name', 'Is U-3 or U-5 the better unit? cannot'] })
  })

  test('say nothing when the model writes a path that does not exist, and take the second one when that is right', async () => {
    const question = 'Which orders wait because of P-20?'
    const wrong = [
      '{"start": 1, "path": [{"link": "drop table"}], "answer": "order"}', '{"start": 1, "path": [{"link": "waited_for"}], "answer": "order"}', '{"start": 1, "path": [{"link": "built_into", "back": true}], "answer": "unit"}', '{"start": 7, "path": [{"link": "built_into"}], "answer": "unit"}',
      '{"start": 1, "path": [{"link": "built_into"}], "answer": "order"}', '{"start": 1, "path": [], "answer": "part"}', 'The orders 4711 and 4712.', '{"start": 1, "path": "select * from knowledge_facts", "answer": "order"}',
      JSON.stringify({ start: 1, path: Array.from({ length: 7 }, () => ({ link: 'built_into' })), answer: 'unit' }),
    ]
    for (const [at, written] of wrong.entries()) {
      const before = w.model.requests.length
      w.says.now = () => written
      // another question each time, because one that was answered is kept
      expect(await w.facts.ask(AREA, SVEN, 'company', `${question} ${'?'.repeat(at)}`)).toMatchObject({ cannot: 'bad_path', answers: [], facts: [], path: null })
      expect(w.model.requests).toHaveLength(before + 2)
    }
    let tries = 0
    w.says.now = ({ messages }) => {
      const { text } = messages[0] as { text: string }
      if (tries++ === 0) return wrong[1]!
      expect(text).toContain('joins "unit" and "order", and the path is at "part" there.')
      return writesPath(text.replace(' !!"', '"'))
    }
    expect(await w.facts.ask(AREA, SVEN, 'company', `${question} !!`)).toMatchObject({ cannot: null, count: 3 })
    expect(tries).toBe(2)
    w.says.now = careful
  })

  test('are decided by whoever is first: the second person changes nothing, and hears of how many', async () => {
    const base = await w.company('first', [{ key: 'a', text: '# A\n\nPart P-1 is built into unit U-1.\n\nPart P-2 is built into unit U-1.' }])
    await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)
    await w.readFacts()
    const { document } = (await w.facts.waiting(AREA, EDDIE, base)).groups[0]!
    const { facts } = await w.facts.ofDocument(AREA, EDDIE, base, document)
    const [one, two] = facts.map(({ id }) => id) as [string, string]
    expect(await w.facts.decide(AREA, EDDIE, base, [one], { was: 'draft', is: 'refused' })).toEqual({ changed: 1 })
    // somebody else still sees both of them waiting
    expect(await w.facts.decide(AREA, EDDIE, base, [one, two], { was: 'draft', is: 'approved' })).toEqual({ changed: 1 })
    const state = async (is: 'approved' | 'refused' | 'draft') => (await w.facts.ofDocument(AREA, EDDIE, base, document, { states: [is] })).facts.map(({ id }) => id)
    expect([await state('refused'), await state('approved'), await state('draft')]).toEqual([[one], [two], []])
  })

  test('are asked once for the same question, and the answer is a new one each time', async () => {
    const before = w.model.requests.length
    const question = 'Which orders wait because of part P-40?'
    expect(await w.facts.ask(AREA, SVEN, 'company', question)).toMatchObject({ count: 1 })
    expect(w.model.requests).toHaveLength(before)
    const [fact] = (await w.facts.ask(AREA, SVEN, 'company', question)).facts
    await w.facts.decide(AREA, EDDIE, 'company', [fact!.id], { was: 'approved', is: 'refused' })
    expect(await w.facts.ask(AREA, SVEN, 'company', question)).toMatchObject({ cannot: 'nothing' })
    await w.facts.decide(AREA, OLGA, 'company', [fact!.id], { was: 'refused', is: 'approved' })
    expect(await w.facts.ask(AREA, SVEN, 'company', question)).toMatchObject({ count: 1 })
  })

  test('leave no word of a question, of a thing or of a document in the log and the record', async () => {
    const said = JSON.stringify([w.lines, w.asked, await w.record()])
    for (const word of ['P-20', '4711', 'Nordwerk', 'Kranbau', 'built into unit', 'Which orders']) expect(said).not.toContain(word)
    expect(w.asked.at(-1)).toEqual({ outcome: 'found', why: '', links: 2, answers: 1, ms: expect.any(Number) as never })
  })
})
