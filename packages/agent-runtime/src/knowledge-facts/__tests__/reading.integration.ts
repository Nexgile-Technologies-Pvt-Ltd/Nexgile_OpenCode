/** Reading documents for facts, and what happens to them later (KBS-9): money, stops, a model that fails, trusted sources, a changed document, and who may see what. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { FactRow } from '../../store/index.ts'
import { careful, KINDS } from './company.ts'
import { ADA, AREA, BRITTA, EDDIE, FACT_PLACES, type FactsWorld, factsWorld, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'

describe.each(FACT_PLACES)('Facts that lie %s:', (place) => {
  let w: FactsWorld
  let count = 0
  beforeAll(async () => {
    w = await factsWorld({ facts: place })
  })
  afterAll(async () => {
    if (w.graph) expect(w.graph.problems).toEqual([])
    await w.drop()
  })

  const NEW = { sources: null, names: null, again: false }
  const text = (...lines: string[]): string => `# Title\n\n${lines.join('\n\n')}`
  const listed = (at: number): string => text(`Part P-${at} is built into unit U-${at}.`)
  const says = (...lines: string[]) => [{ key: 'one', text: text(...lines) }]
  const inUnits = (count: number) => Array.from({ length: count }, (_, at) => ({ key: `doc-${String(at + 1).padStart(3, '0')}`, text: listed(at + 1) }))
  async function made(documents: Parameters<FactsWorld['company']>[1], kinds: Partial<typeof KINDS> = {}): Promise<string> {
    return w.company(`base-${++count}`, documents, kinds)
  }
  const begin = (base: string, mostUsd = 5, which: Partial<typeof NEW> = {}) => w.facts.begin(AREA, EDDIE, base, { ...NEW, ...which }, mostUsd)
  const last = async (base: string) => (await w.facts.view(AREA, EDDIE, base)).readings[0]!
  const code = (work: Promise<unknown>): Promise<string> => work.then(() => 'done', (error: { code?: string }) => error.code ?? String(error))
  /** Every fact that waits, and with it all of them approved. */
  async function approve(base: string): Promise<FactRow[]> {
    const all: FactRow[] = []
    for (const { document } of (await w.facts.waiting(AREA, EDDIE, base)).groups) all.push(...(await w.facts.ofDocument(AREA, EDDIE, base, document)).facts)
    await w.facts.decide(AREA, EDDIE, base, all.map(({ id }) => id), { was: 'draft', is: 'approved' })
    return all
  }
  async function read(base: string, which: Partial<typeof NEW> = {}): Promise<void> {
    await begin(base, 5, which)
    await w.readFacts()
  }

  describe('The money of a reading', () => {
    test('is never more than somebody has said, and with more of it the reading goes on where it was', async () => {
      // a first one says what a call can cost
      await read(await made(inUnits(1)))
      const base = await made(inUnits(12))
      // enough for some of them: what a call can cost at the most is set aside first, and most of it comes back
      const most = Number(((await w.model.highestCost({ ...w.model.requests.at(-1)! })) as { usd: string }).usd)
      await begin(base, most * 1.1)
      await w.readFacts()
      const paused = await last(base)
      expect(paused).toMatchObject({ state: 'paused', why: 'no_money', documents: 12 })
      expect(paused.documentsRead).toBeGreaterThan(0)
      expect(paused.documentsRead).toBeLessThan(12)
      expect(Number(paused.usd)).toBeLessThanOrEqual(most * 1.1)
      expect(await code(w.facts.change(AREA, EDDIE, base, 1, { do: 'go_on', mostUsd: Number(paused.usd) }))).toBe('too_little')
      // another one cannot begin beside it
      expect(await code(begin(base))).toBe('is_reading')
      await w.facts.change(AREA, EDDIE, base, 1, { do: 'go_on', mostUsd: 5 })
      await w.readFacts()
      expect(await last(base)).toMatchObject({ state: 'done', why: null, documentsRead: 12, found: 12, calls: 12, known: 0 })
      expect(await code(begin(base))).toBe('nothing_to_read')
      // once more on purpose: each fact is known already
      await read(base, { again: true })
      expect(await last(base)).toMatchObject({ number: 2, state: 'done', found: 0, known: 12 })
    })

    test('is not needed without a price or a model, and a person hears why nothing goes on', async () => {
      const dear = await factsWorld({ prices: null })
      try {
        const base = await dear.company('no-price', inUnits(1))
        await dear.facts.begin(AREA, EDDIE, base, NEW, 5)
        await dear.readFacts()
        expect((await dear.facts.view(AREA, EDDIE, base)).readings[0]).toMatchObject({ state: 'paused', why: 'no_price', calls: 0, usd: '0' })
        expect(dear.model.requests).toHaveLength(0)
      } finally {
        await dear.drop()
      }
    })
  })

  describe('A model that does not do what it is told', () => {
    test('writes nothing that can be read, stops in the middle, or invents words: only what stands in the text comes in', async () => {
      const base = await made([{ key: 'a', text: listed(1) }, { key: 'b', text: listed(2) }, { key: 'c', text: text('Part P-3 is built into unit U-3.', 'Part P-4 is built into unit U-4.') }])
      w.says.now = ({ messages }) => {
        const { text: given } = messages[0] as { text: string }
        if (given.includes('P-1 ')) return 'I am sorry, I cannot help with that.'
        if (given.includes('P-2 ')) return ['```json', '{"from": "P-2", "link": "built_into", "to": "U-2", "words": "Part P-2 is built into unit U-2."}', '{"from": "P-2", "link": "built_into", "to": "U-7", "words": "Part P-2 is built into unit U-7."}', '{"from": "P-2", "link": "is_like", "to": "U-2", "words": "Part P-2 is built into unit U-2."}', '{"from": "P-22", "link": "built_into", "to": "U-2", "words": "Part P-2 is built into unit U-2."}', '```'].join('\n')
        return { text: '{"from": "P-3", "link": "built_into", "to": "U-3", "words": "Part P-3 is built into unit U-3."}\n{"from": "P-4", "li', cut: true }
      }
      await read(base)
      w.says.now = careful
      expect(await last(base)).toMatchObject({ state: 'done', found: 2, dropped: 3, unread: 2, documentsRead: 3 })
      expect((await approve(base)).map(({ from, to }) => `${from.name} ${to.name}`).sort()).toEqual(['P-2 U-2', 'P-3 U-3'])
    })

    test('is asked once more when nothing of its answer can be read, and no third time, and what it cost is counted', async () => {
      const base = await made(inUnits(3))
      const asked: string[] = []
      w.says.now = (request, place, signal) => {
        const part = /Part (P-\d+) /u.exec((request.messages[0] as { text: string }).text)![1]!
        asked.push(part)
        const times = asked.filter((one) => one === part).length
        return part === 'P-1' || (part === 'P-2' && times === 1) ? 'I have read the text.' : careful(request, place, signal)
      }
      await read(base)
      w.says.now = careful
      expect(asked.toSorted()).toEqual(['P-1', 'P-1', 'P-2', 'P-2', 'P-3'])
      expect(await last(base)).toMatchObject({ state: 'done', documentsRead: 3, found: 2, unread: 1, calls: 5 })
    })

    test('refuses one text: the others are read, and the reading says how many were not', async () => {
      const base = await made(inUnits(3))
      w.says.now = (request, place, signal) => ((request.messages[0] as { text: string }).text.includes('P-2 ') ? { fails: 'filtered' } : careful(request, place, signal))
      await read(base)
      w.says.now = careful
      expect(await last(base)).toMatchObject({ state: 'done', documentsRead: 3, found: 2, unread: 1, rests: 0 })
    })

    test('says nothing at all about one text: it is asked once more, the others are read, and nobody hears that the model is away', async () => {
      const base = await made(inUnits(3))
      w.says.now = (request, place, signal) => ((request.messages[0] as { text: string }).text.includes('P-2 ') ? ' \n' : careful(request, place, signal))
      await read(base)
      w.says.now = careful
      expect(await last(base)).toMatchObject({ state: 'done', documentsRead: 3, found: 2, unread: 1, rests: 0, calls: 4 })
    })

    test('never gets a text or a question that the rules for contents keep back, and the page says how many there were', async () => {
      const kept = await factsWorld({ drafts: { allowed: async (_area, text) => (/\bP-2\b/u.test(text) ? null : text.replace('U-3', '[unit]')) } })
      try {
        const base = await kept.company('kept', inUnits(3))
        await kept.facts.begin(AREA, EDDIE, base, NEW, 5)
        await kept.readFacts()
        // the third one goes out with a word covered, and nobody finds the words that the model has seen in the document
        expect((await kept.facts.view(AREA, EDDIE, base)).readings[0]).toMatchObject({ state: 'done', documentsRead: 3, found: 1, keptBack: 1, dropped: 1, unread: 0, calls: 2 })
        const { facts } = await kept.facts.ofDocument(AREA, EDDIE, base, (await kept.facts.waiting(AREA, EDDIE, base)).groups[0]!.document)
        await kept.facts.decide(AREA, EDDIE, base, facts.map(({ id }) => id), { was: 'draft', is: 'approved' })
        const calls = kept.model.requests.length
        expect(await kept.facts.ask(AREA, EDDIE, base, 'Which unit has part P-1, and is it like P-2 ?')).toMatchObject({ cannot: 'not_asked', why: 'kept', facts: [] })
        expect(kept.model.requests).toHaveLength(calls)
        expect(JSON.stringify(kept.model.requests)).not.toMatch(/P-2\b|U-3/)
      } finally {
        await kept.drop()
      }
    })

    test('is asked for half of a long text when it has more to say than it may write', async () => {
      const lines = Array.from({ length: 40 }, (_, at) => `Part P-${at + 1} is built into unit U-${at + 1}.`)
      const base = await made([{ key: 'long', text: `# Long\n\n${lines.map((line, at) => `## Chapter ${at + 1}\n\n${line} ${'The workshop has checked it, and nothing else is to be said about it. '.repeat(2)}`).join('\n\n')}` }])
      w.says.now = (request, place, signal) => {
        const { text: given } = request.messages[0] as { text: string }
        const all = [...given.matchAll(/Part (P-\d+) is built into unit (U-\d+)\./gu)].map(([words, from, to]) => JSON.stringify({ from, link: 'built_into', to, words }))
        void [place, signal]
        return all.length > 12 ? { text: all.slice(0, 12).join('\n'), cut: true } : all.join('\n')
      }
      await read(base)
      w.says.now = careful
      expect(await last(base)).toMatchObject({ state: 'done', found: 40, unread: 0, dropped: 0 })
      // each one stands at its place in the document
      const places = (await approve(base)).map(({ from, place }) => `${from.name} ${place}`)
      expect(places).toContain('P-7 Long > Chapter 7')
    })

    test('does not answer: the reading rests, longer each time, and waits for a person in the end. Nothing that was read is read again', async () => {
      const base = await made(inUnits(5))
      let calls = 0
      w.says.now = (request, place, signal) => (++calls > 2 ? { fails: 'rate_limited' } : careful(request, place, signal))
      await begin(base)
      await w.reader({ atOnce: 1 }).readAll(AREA, new AbortController().signal)
      expect(await last(base)).toMatchObject({ state: 'open', documentsRead: 2, rests: 1 })
      // nobody asks again before the time is over
      await w.readFacts()
      expect(calls).toBe(3)
      for (let rests = 2; rests <= 6; rests++) {
        w.later(15_000 * 2 ** rests)
        await w.reader({ atOnce: 1 }).readAll(AREA, new AbortController().signal)
      }
      expect(await last(base)).toMatchObject({ state: 'paused', why: 'away', documentsRead: 2, rests: 6 })
      w.says.now = careful
      await w.facts.change(AREA, EDDIE, base, 1, { do: 'go_on', mostUsd: null })
      await w.readFacts()
      expect(await last(base)).toMatchObject({ state: 'done', documentsRead: 5, found: 5, rests: 0 })
    })
  })

  describe('A reading', () => {
    test('stands still while the area is stopped, and after a person has said so; one that was stopped does not come back', async () => {
      const base = await made(inUnits(8))
      await begin(base)
      w.stopped.add(AREA)
      await w.readFacts()
      expect(await last(base)).toMatchObject({ state: 'open', documentsRead: 0 })
      w.stopped.delete(AREA)
      // somebody presses the button while the third document is read: what is under way is written down
      let calls = 0
      w.says.now = async (request, place, signal) => {
        if (++calls === 3) await w.facts.change(AREA, EDDIE, base, 1, { do: 'pause' })
        return careful(request, place, signal)
      }
      await w.reader({ atOnce: 1 }).readAll(AREA, new AbortController().signal)
      w.says.now = careful
      expect(await last(base)).toMatchObject({ state: 'paused', why: 'person', documentsRead: 2, found: 2 })
      await w.facts.change(AREA, EDDIE, base, 1, { do: 'stop' })
      await w.readFacts()
      expect(await last(base)).toMatchObject({ state: 'stopped', documentsRead: 2 })
      expect(await code(w.facts.change(AREA, EDDIE, base, 1, { do: 'go_on', mostUsd: null }))).toBe('not_paused')
      // the next one takes what is left
      await read(base)
      expect(await last(base)).toMatchObject({ number: 2, state: 'done', documents: 6, found: 6 })
    })

    test('is done once when two Runtimes work on it', async () => {
      const base = await made(inUnits(20))
      await begin(base)
      const { signal } = new AbortController()
      await Promise.all([w.reader(), w.reader(), w.reader()].map((one) => one.readAll(AREA, signal)))
      expect(await last(base)).toMatchObject({ state: 'done', documentsRead: 20, found: 20, calls: 20 })
    })

    test('approves by itself what a trusted source says, in the name of the person who has set the rule', async () => {
      const base = await made(inUnits(2), { trusted: ['hand'] })
      await read(base)
      expect(await last(base)).toMatchObject({ found: 2, approved: 2 })
      const answer = await w.facts.ask(AREA, SVEN, base, 'Which units is P-1 built into?')
      expect(answer.cannot).toBe('cannot')
      const { things } = await w.facts.things(AREA, SVEN, base, { find: 'p-1' })
      expect((await w.facts.around(AREA, SVEN, base, things[0]!.id)).facts).toMatchObject([{ state: 'approved', byRule: true, decidedBy: 'olga', words: 'Part P-1 is built into unit U-1.' }])
      // a program has no word in which sources are trusted
      const { map } = await w.facts.view(AREA, OLGA, base)
      expect(await code(w.facts.setMap(AREA, ROBOT, base, { kinds: map.kinds, links: map.links, trusted: [], version: 1 }))).toBe('person_only')
      expect(await code(w.facts.setMap(AREA, ROBOT, base, { kinds: map.kinds, links: map.links, trusted: ['hand'], version: 1 }))).toBe('done')
      expect(await code(w.facts.setMap(AREA, OLGA, base, { kinds: map.kinds, links: map.links, trusted: [], version: 1 }))).toBe('changed')
      // the same request once more, because its answer got lost, is done already
      expect(await code(w.facts.setMap(AREA, OLGA, base, { kinds: map.kinds, links: map.links, trusted: ['hand'], version: 1 }))).toBe('done')
      expect((await w.facts.view(AREA, OLGA, base)).map.version).toBe(2)
      expect(await code(w.facts.setMap(AREA, OLGA, base, { kinds: map.kinds, links: map.links, trusted: [Bun.randomUUIDv7()], version: 2 }))).toBe('bad_kinds')
      expect(await code(w.facts.setMap(AREA, OLGA, base, { kinds: [], links: map.links, trusted: [], version: 2 }))).toBe('bad_kinds')
    })
  })

  describe('A document with a newer text', () => {
    test('keeps the approval of what it still says, and answers say that something is gone', async () => {
      const base = await made(says('Part P-1 is built into unit U-1.', 'Part P-1 is built into unit U-2.', 'Unit U-1 is waited for by order 1.', 'Unit U-2 is waited for by order 2.'))
      await read(base)
      await approve(base)
      w.says.now = () => '{"start": 1, "path": [{"link": "built_into"}, {"link": "waited_for"}], "answer": "order"}'
      const question = 'Which orders wait because of P-1?'
      expect(await w.facts.ask(AREA, SVEN, base, question)).toMatchObject({ count: 2, gone: 0, version: 1 })
      await w.bases.change(AREA, EDDIE, base, { put: says('A new first line.', 'Part P-1  is built into unit U-1.', 'Unit U-1 is waited for by order 1.', 'Unit U-2 is waited for by order 2.') })
      await w.read()
      // before a program has compared them, the answer says that it does not know everything yet
      expect(await w.facts.ask(AREA, SVEN, base, question)).toMatchObject({ cannot: 'no_name', isComparing: true, version: 2 })
      await w.readFacts()
      const answer = await w.facts.ask(AREA, SVEN, base, question)
      expect(answer).toMatchObject({ cannot: null, count: 1, gone: 1, isComparing: false, version: 2 })
      expect(answer.answers[0]!.thing.name).toBe('1')
      expect(answer.facts[0]).toMatchObject({ decidedBy: 'eddie', state: 'approved', document: { name: 'one', version: 2 } })
      expect((await w.facts.view(AREA, EDDIE, base)).counts).toMatchObject({ approved: 3, gone: 1, draft: 0 })
      // the text of before says it again
      await w.bases.back(AREA, EDDIE, base, 1)
      await w.readFacts()
      expect(await w.facts.ask(AREA, SVEN, base, question)).toMatchObject({ count: 2, gone: 0, version: 3 })
      // and without the document nobody hears of any of it, nor of the names
      await w.bases.change(AREA, EDDIE, base, { remove: ['one'] })
      await w.read()
      await w.readFacts()
      expect(await w.facts.ask(AREA, SVEN, base, question)).toMatchObject({ cannot: 'no_name' })
      expect(await w.facts.things(AREA, SVEN, base)).toMatchObject({ things: [] })
      w.says.now = careful
      expect((await w.record()).filter(({ type, details }) => type === 'base.facts_gone' && details.base === base).map(({ details }) => details.facts)).toEqual([1])
    })

    test('is not read before it was compared, so a fact that a person has refused does not come back as a new one', async () => {
      const base = await made(says('Part P-1 is built into unit U-1.', 'Part P-2 is built into unit U-1.'))
      await read(base)
      const now = async () => (await w.facts.ofDocument(AREA, EDDIE, base, (await w.facts.waiting(AREA, EDDIE, base)).groups[0]!.document, { states: ['draft', 'refused'] })).facts
      const facts = await now()
      await w.facts.decide(AREA, EDDIE, base, [facts[0]!.id], { was: 'draft', is: 'refused' })
      await w.bases.change(AREA, EDDIE, base, { put: says('Another first line.', 'Part P-1 is built into unit U-1.', 'Part P-2 is built into unit U-1.') })
      await w.read()
      await begin(base)
      const { signal } = new AbortController()
      const keeper = w.reader()
      await keeper.readAll(AREA, signal)
      expect(await last(base)).toMatchObject({ number: 2, state: 'open', calls: 0 })
      await keeper.compareAll(AREA, signal)
      await keeper.readAll(AREA, signal)
      expect(await last(base)).toMatchObject({ number: 2, state: 'done', known: 2, found: 0 })
      expect((await now()).map(({ from, state }) => [from.name, state])).toEqual([['P-1', 'refused'], ['P-2', 'draft']])
    })

    test('that is erased takes its facts and the names with it, and two names that were joined by a third stay together', async () => {
      const same = (key: string, name: string) => ({ key, text: text(`Supplier ${name} delivers part P-1.`) })
      const base = await made([same('a', 'Nordwerk'), same('b', 'Nordwerk GmbH'), same('c', 'NORD-WERK')])
      await read(base)
      await approve(base)
      const { pairs } = await w.facts.pairs(AREA, EDDIE, base)
      expect(pairs).toHaveLength(2)
      // each is compared with the one that was there first
      const first = pairs[0]!.one.name
      expect(pairs[1]!.one.name).toBe(first)
      const others = pairs.map(({ two }) => two.name)
      for (const { one, two } of pairs) await w.facts.decidePair(AREA, EDDIE, base, [one.id, two.id], { was: 'open', is: 'same' })
      const suppliers = async () => (await w.facts.things(AREA, EDDIE, base, { kind: 'supplier' })).things.map(({ name, also }) => [name, ...also])
      expect(await suppliers()).toEqual([[first, ...others]])
      await w.bases.erase(AREA, OLGA, base, { Nordwerk: 'a', 'Nordwerk GmbH': 'b', 'NORD-WERK': 'c' }[first]!)
      expect(await suppliers()).toEqual([others])
      expect((await w.sql`select count(*)::int as n from knowledge_things where base_id = ${base} and name = ${first}`)[0].n).toBe(0)
    })
  })

  describe('Facts that go in a circle or against each other', () => {
    test('end where they began, and each side of a contradiction is named with its page', async () => {
      const owners = says('Supplier Alder belongs to supplier Birke.', 'Supplier Birke belongs to supplier Cedar.', 'Supplier Cedar belongs to supplier Alder.')
      const base = await made([...owners, { key: 'two', text: text('Supplier Alder belongs to supplier Esche.') }])
      await read(base)
      await approve(base)
      const six = (links: number) => () => JSON.stringify({ start: 1, path: Array.from({ length: links }, () => ({ link: 'belongs_to', says: 'X belongs to Y' })), answer: 'supplier' })
      const names = async (links: number) => {
        w.says.now = six(links)
        const { cannot, answers } = await w.facts.ask(AREA, SVEN, base, `Who is ${links} above Alder?`)
        return cannot ?? answers.map(({ thing }) => thing.name)
      }
      expect(await names(1)).toEqual(['Birke', 'Esche'])
      expect(await names(2)).toEqual(['Cedar'])
      // three links lead back to where the question began
      expect(await names(3)).toBe('nothing')
      expect(await names(4)).toEqual(['Birke', 'Esche'])
      w.says.now = six(1)
      const answer = await w.facts.ask(AREA, SVEN, base, 'Who is 1 above Alder?')
      // the link says that there is only one: both documents are named, and neither is chosen
      expect(answer.facts.map(({ to, contradicts, document }) => [to.name, contradicts, document!.name]).sort()).toEqual([['Birke', true, 'one'], ['Esche', true, 'two']])
      // also when the way leads only over one of the two
      w.says.now = six(2)
      const further = await w.facts.ask(AREA, SVEN, base, 'Who is 2 above Alder?')
      expect(further.facts.map(({ to, step, contradicts }) => [to.name, step, contradicts])).toEqual([['Birke', 1, true], ['Cedar', 2, false], ['Esche', null, true]])
      w.says.now = careful
    })
  })

  describe('One thing under two names', () => {
    test('is joined and taken apart again, and what was before is there exactly', async () => {
      const base = await made([{ key: 'a', text: text('Supplier Birke AG delivers part P-1.') }, { key: 'b', text: text('Supplier Birke GmbH delivers part P-2.') }])
      await read(base)
      await approve(base)
      const picture = async () => (await w.facts.things(AREA, EDDIE, base)).things
      const before = await picture()
      const [pair] = (await w.facts.pairs(AREA, EDDIE, base)).pairs
      const names = [pair!.two.id, pair!.one.id] as const
      await w.facts.decidePair(AREA, EDDIE, base, names, { was: 'open', is: 'same' })
      expect(await picture()).toHaveLength(before.length - 1)
      const [joined] = (await w.facts.things(AREA, EDDIE, base, { find: 'birke' })).things
      expect((await w.facts.around(AREA, EDDIE, base, joined!.id)).facts.map(({ from, to }) => [from.id === joined!.id, to.name]).sort()).toEqual([[true, 'P-1'], [true, 'P-2']])
      // two people at the same moment: the second one is told
      expect(await code(w.facts.decidePair(AREA, OLGA, base, names, { was: 'open', is: 'two' }))).toBe('changed')
      expect((await w.facts.pairs(AREA, EDDIE, base, { state: 'same' })).pairs).toMatchObject([{ decidedBy: 'eddie' }])
      await w.facts.decidePair(AREA, OLGA, base, names, { was: 'same', is: 'open' })
      expect(await picture()).toEqual(before)
      await w.facts.decidePair(AREA, OLGA, base, names, { was: 'open', is: 'two' })
      expect(await w.facts.pairs(AREA, EDDIE, base)).toMatchObject({ pairs: [], count: 0 })
      expect((await w.record()).filter(({ type, details }) => type.startsWith('base.things') && details.base === base).map(({ type }) => type)).toEqual(['base.things_joined', 'base.things_undone', 'base.things_apart'])
    })
  })

  describe('Who may do what', () => {
    test('follows the base and the document, and whoever may not read a document does not hear of what only it says', async () => {
      const base = await made([{ key: 'open', text: listed(1) }, { key: 'closed', text: listed(2), readers: ['role:finance-head'] }])
      await w.facts.begin(AREA, OLGA, base, NEW, 5)
      await w.readFacts()
      const groups = async (who: typeof OLGA) => (await w.facts.waiting(AREA, who, base)).groups.map(({ name }) => name).sort()
      expect([await groups(OLGA), await groups(EDDIE)]).toEqual([['closed', 'open'], ['open']])
      for (const { document } of (await w.facts.waiting(AREA, OLGA, base)).groups) {
        const { facts } = await w.facts.ofDocument(AREA, OLGA, base, document)
        // Eddie brings documents, and may not read this one: his approval of it changes nothing
        await w.facts.decide(AREA, EDDIE, base, facts.map(({ id }) => id), { was: 'draft', is: 'approved' })
        expect((await w.facts.ofDocument(AREA, EDDIE, base, document, { states: ['draft', 'approved'] })).facts).toHaveLength(facts[0]!.from.name === 'P-2' ? 0 : 1)
        await w.facts.decide(AREA, OLGA, base, facts.map(({ id }) => id), { was: 'draft', is: 'approved' })
      }
      const names = async (who: typeof OLGA) => (await w.facts.things(AREA, who, base)).things.map(({ name }) => name).sort()
      expect([await names(OLGA), await names(SVEN)]).toEqual([['P-1', 'P-2', 'U-1', 'U-2'], ['P-1', 'U-1']])
      const [secret] = (await w.facts.things(AREA, OLGA, base, { find: 'P-2' })).things
      expect(await code(w.facts.around(AREA, SVEN, base, secret!.id))).toBe('not_there')
      w.says.now = () => '{"start": 1, "path": [{"link": "built_into"}], "answer": "unit"}'
      expect(await w.facts.ask(AREA, OLGA, base, 'Where is P-2?')).toMatchObject({ count: 1 })
      expect(await w.facts.ask(AREA, SVEN, base, 'Where is P-2?')).toMatchObject({ cannot: 'no_name' })
      w.says.now = careful

      // Sven only reads, Britta sees that the base is there, Nils does not even hear that, and a program approves nothing
      const { may } = await w.facts.view(AREA, SVEN, base)
      expect(may).toEqual({ ask: true, decide: false, read: false, set: false, trust: false })
      const { map } = await w.facts.view(AREA, OLGA, base)
      const tries = async (who: typeof OLGA) => [
        await code(w.facts.setMap(AREA, who, base, { ...map })), await code(w.facts.begin(AREA, who, base, NEW, 1)), await code(w.facts.decide(AREA, who, base, ['1'], { was: 'draft', is: 'approved' })),
        await code(w.facts.decidePair(AREA, who, base, ['1', '2'], { was: 'open', is: 'same' })), await code(w.facts.change(AREA, who, base, 1, { do: 'stop' })), await code(w.facts.ask(AREA, who, base, 'P-1?')),
      ]
      expect(await tries(SVEN)).toEqual(['not_allowed', 'not_allowed', 'not_allowed', 'not_allowed', 'not_allowed', 'done'])
      expect(await tries(BRITTA)).toEqual(Array(6).fill('not_allowed'))
      expect(await tries(NILS)).toEqual(Array(6).fill('not_there'))
      expect((await tries(ROBOT)).slice(2, 4)).toEqual(['person_only', 'person_only'])
      // Ada looks after the area, and may not read in this base
      expect((await tries(ADA)).slice(2, 4)).toEqual(['not_allowed', 'not_there'])
      expect(await code(w.facts.ask(AREA, ADA, base, 'P-1?'))).toBe('not_allowed')
      // in another area there is no such base, and nothing says that there is one here
      expect(await code(w.facts.view('sales', OLGA, base))).toBe('not_there')
      expect(await code(w.facts.around('sales', OLGA, base, secret!.id))).toBe('not_there')
      await w.bases.make('sales', { ...ADA }, { id: base, ...RULES })
      expect(await code(w.facts.around('sales', OLGA, base, secret!.id))).toBe('not_there')
    })
  })
})
