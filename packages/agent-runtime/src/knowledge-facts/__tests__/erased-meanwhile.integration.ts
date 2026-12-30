/**
 * A document is erased, or its whole base, in the very moment in which a program of ours writes something about it (part of #1979): one comes after the
 * other, nobody is refused, and no word of the document is left in any table. The program is held at each of its writes in turn (`gate.ts`), and the
 * store of the tests says in the end if two of them waited for each other.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Gate } from '../../knowledge-bases/__tests__/gate.ts'
import { Drafts } from '../../knowledge-bases/drafts.ts'
import { ScriptedModel } from '../../testing/index.ts'
import { careful, KINDS } from './company.ts'
import { ADA, AREA, DAY, EDDIE, type FactsWorld, factsWorld, OLGA, RULES } from './world.ts'

/** It stands in the document that goes, and in no other. */
const WORD = 'Zwirbelmann'
const TEXT = (more = '') => `# About ${WORD}\n\nSupplier ${WORD} delivers part P-777.${more}\n\nSupplier ${WORD} belongs to supplier Nordwerk.`
const { signal } = new AbortController()

let w: FactsWorld
let drafts: Drafts
let count = 0
let base = ''
let gate: Gate
beforeAll(async () => {
  w = await factsWorld()
  const model = new ScriptedModel(({ messages }) => `Who delivers part ${/P-\d+/.exec((messages[0] as { text: string }).text)?.[0] ?? 'P-1'}?`)
  drafts = new Drafts({ store: w.t.store, clock: w.clock, models: model, roleOf: () => 'main', labelsOf: async () => [], allowed: async (_area, text) => text })
  gate = await Gate.open(w.sql, { of: /^(knowledge|search)_/, word: WORD })
})
afterAll(() => w.drop())

/** What works in the background. */
const PROGRAMS = {
  /** Reads what was handed in, or what has to be read again, and opens the version. */
  read: () => w.read(),
  vectors: () => w.indexer.round(AREA, signal),
  compare: () => w.reader().compareAll(AREA, signal),
  facts: () => w.reader().readAll(AREA, signal),
  measure: () => w.measurer({ drafts }).measureAll(AREA, signal),
  draft: () => w.measurer({ drafts }).draftAll(AREA, signal),
}
type Program = keyof typeof PROGRAMS
async function all(): Promise<void> {
  for (let i = 0; i < 2; i++) for (const one of Object.values(PROGRAMS)) await one()
}

const put = (more?: string) => w.bases.change(AREA, EDDIE, base, { put: [{ key: 'other', text: `# Nordwerk\n\nSupplier Nordwerk delivers part P-100.${more ?? ''}` }, { key: 'person', text: TEXT(more) }] })
const setMap = () => w.facts.setMap(AREA, OLGA, base, { kinds: KINDS.kinds, links: KINDS.links, trusted: [], version: 0 })
const again = () => w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 5)

/** A new base, and the one before goes: the programs look at each base that there is, and the test counts what they write. */
async function newBase(): Promise<void> {
  if (base !== '') await w.bases.remove(AREA, ADA, base).catch(() => {})
  base = `base-${++count}`
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
}

interface Situation {
  what: string
  before(): Promise<unknown>
  /** Only this one has something to do then. */
  program: Program
  /** What else has the word then, and goes afterwards. */
  alsoIn?: string
}
const SITUATIONS: Situation[] = [
  { what: 'a first text is written', before: () => put(), program: 'read' },
  { what: 'a newer text is written', before: async () => (await put(), await all(), await put(' It is new.')), program: 'read' },
  { what: 'it is cut into other parts', before: async () => (await put(), await all(), await w.searching.set(AREA, EDDIE, base, { length: 200, shared: 0 })), program: 'read' },
  { what: 'its vectors are written', before: async () => (await put(), await PROGRAMS.read()), program: 'vectors' },
  {
    what: 'its vectors are taken from a document with the same text',
    before: async () => {
      await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'twin', text: TEXT() }] })
      await PROGRAMS.read()
      await PROGRAMS.vectors()
      await put()
      await PROGRAMS.read()
    },
    program: 'vectors', alsoIn: 'twin',
  },
  { what: 'its facts are written', before: async () => (await put(), await PROGRAMS.read(), await setMap(), await again()), program: 'facts' },
  {
    what: 'its facts are held against a newer text',
    before: async () => (await put(), await PROGRAMS.read(), await setMap(), await again(), await all(), await put(' It is new.'), await PROGRAMS.read(), await again()),
    program: 'compare',
  },
  {
    what: 'facts of its newer text are written',
    before: async () => (await put(), await PROGRAMS.read(), await setMap(), await again(), await all(), await put(' It is new.'), await PROGRAMS.read(), await PROGRAMS.compare(), await again()),
    program: 'facts',
  },
  { what: 'a question about it is drafted', before: async () => (await put(), await PROGRAMS.read(), await w.questions.draft(AREA, EDDIE, base, 2)), program: 'draft' },
  {
    what: 'a question about it is measured',
    before: async () => {
      await put()
      await PROGRAMS.read()
      await w.questions.add(AREA, EDDIE, base, { question: 'Who delivers part P-777?', right: [{ document: 'person', text: `Supplier ${WORD} delivers part P-777.` }] })
      await w.measurements.start(AREA, EDDIE, base)
    },
    program: 'measure',
  },
]
const REMOVES: Record<string, () => Promise<unknown>> = {
  'the document is erased': () => w.bases.erase(AREA, OLGA, base, 'person'),
  'the base is deleted': () => w.bases.remove(AREA, ADA, base),
}

for (const { what, before, program, alsoIn } of SITUATIONS)
  for (const [how, person] of Object.entries(REMOVES))
    test(`${how} while ${what}`, async () => {
      const { writes, wrong } = await gate.atEachWrite({
        async before() {
          await newBase()
          await before()
        },
        program: async () => void (await PROGRAMS[program]()), person,
        async after() {
          await all()
          // it went with the base
          if (alsoIn) await w.bases.erase(AREA, OLGA, base, alsoIn).catch(() => {})
        },
      })
      expect(wrong).toEqual([])
      if (process.env.SAY_WRITES) console.log(what, how, writes)
      expect(writes).toBeGreaterThan(0)
    }, 100_000)

test('a name goes with the last fact that says it, while another document is read that says it too', async () => {
  const { writes, wrong } = await gate.atEachWrite({
    async before() {
      await newBase()
      await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'other', text: 'Supplier Altona delivers part P-200.' }] })
      await PROGRAMS.read()
      await setMap()
      await again()
      await all()
      await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'other', text: 'Supplier Nordwerk delivers part P-200.' }, { key: 'person', text: `Supplier Altona belongs to supplier ${WORD}.` }] })
      await PROGRAMS.read()
      await PROGRAMS.compare()
      await again()
      let isNew = false
      w.says.now = async (...request) => {
        // while the model reads the second document, the old text of the first one is forgotten: no fact says the name now, and the next comparing takes it away
        if (!isNew) {
          isNew = true
          w.later(400 * DAY)
          await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'other', text: 'Supplier Nordwerk delivers part P-201.' }] })
          await PROGRAMS.read()
        }
        return careful(...request)
      }
    },
    program: PROGRAMS.facts, person: PROGRAMS.compare,
    async after() {
      await all()
      await again()
      await all()
      const names = ((await w.sql`select t.name from knowledge_things t where t.base_id = ${base} and t.kind = 'supplier' order by t.name`) as Array<{ name: string }>).map(({ name }) => name)
      expect(names).toEqual(['Altona', 'Nordwerk', WORD])
      await REMOVES['the base is deleted']!()
    },
  })
  expect(wrong).toEqual([])
  if (process.env.SAY_WRITES) console.log('a name', writes)
  expect(writes).toBeGreaterThan(20)
}, 100_000)
