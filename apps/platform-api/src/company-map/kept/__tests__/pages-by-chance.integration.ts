/**
 * USE-3 (#2467), PRV-6 (#2481): pages over the company map in the hands of four people, by chance: they keep answers, open each other's pages, keep other numbers there, order them for each morning and
 * take them away, while the rights to the two sources come and go. Who may see what is written here a second time, out of the guide (docs/cloud/data-questions.md), and after each step everybody's
 * lists and pages are held against it. Customers are in both sources: the CRM says which ones there are, and for whoever may not ask it the ERP does.
 *
 * `PAGES_SEED` walks one of them again, `PAGES_STEPS` makes it longer.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DataPage } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type KeptWorld, keptWorld, LAST_MONTH, LOOK } from './kept-world.ts'

const SEED = Number(process.env.PAGES_SEED ?? 20270102)
const STEPS = Number(process.env.PAGES_STEPS ?? 90)

type Source = 'CRM' | 'ERP'
interface Question { query: string; column: string; /** Out of which sources it is answered for whoever may ask these. Null: they get no answer. */ from(open: ReadonlySet<Source>): Source[] | null }
const whole = (...needs: Source[]) => (open: ReadonlySet<Source>) => (needs.every((one) => open.has(one)) ? needs : null)
const QUESTIONS: readonly Question[] = [
  { query: 'SELECT count(*) AS customers FROM customer', column: 'customers', from: (open) => (open.has('CRM') ? ['CRM'] : open.has('ERP') ? ['ERP'] : null) },
  { query: 'SELECT count(*) AS invoices FROM invoice', column: 'invoices', from: whole('ERP') },
  { query: "SELECT count(*) AS complaints FROM complaint WHERE state = 'open'", column: 'complaints', from: whole('CRM') },
  { query: LAST_MONTH, column: 'turnover', from: whole('CRM', 'ERP') },
]
interface Page { id: string; title: string; keeper: string; question: Question; /** Whoever may ask all of these sees it. */ sources: Source[]; /** Out of which its numbers came, and who kept them. */ kept: Source[] }

let k: KeptWorld
const people = new Map<string, Person>()
beforeAll(async () => {
  k = await keptWorld()
  for (const [name, one] of [['editor', k.a.editor], ['admin', k.a.admin], ['colleague', await k.person('colleague@a.test')], ['third', await k.person('third@a.test')]] as const) people.set(name, one)
  await k.clean()
}, 180_000)
afterAll(() => k?.a.close(), 60_000)

/** The same numbers for the same seed, on every machine. */
function chance(seed: number) {
  let state = seed >>> 0
  const next = (): number => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  return { next, one: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]! }
}

test(`${STEPS} steps with seed ${SEED}: everybody sees the pages and the numbers that are theirs, and whoever reads a page takes it from nobody`, async () => {
  const { next, one } = chance(SEED)
  const names = [...people.keys()]
  /** Whoever looks after the sources may ask each of them. */
  const rights = new Map<Source, Set<string>>([['CRM', new Set(names)], ['ERP', new Set(names)]])
  const openFor = (name: string) => new Set((['CRM', 'ERP'] as const).filter((source) => name === 'admin' || rights.get(source)!.has(name)))
  const sees = (name: string, sources: readonly Source[]) => sources.every((source) => openFor(name).has(source))
  const pages: Page[] = []
  const orders: Array<{ page: Page; who: string; isPaused: boolean }> = []
  const walked: string[] = []
  let day = Date.parse('2026-12-31T07:00:00.000Z')

  /** Somebody got an answer out of these. The page goes along, and stays with its keeper while the map still has an answer for them out of what it says. */
  const answered = (page: Page, who: string, from: Source[]): void => {
    const staysTheirs = page.keeper !== who && !sees(page.keeper, from) && sees(page.keeper, page.sources) && page.question.from(openFor(page.keeper)) !== null
    if (!staysTheirs) page.sources = from
  }
  const acts: Record<string, () => Promise<string | null>> = {
    async right() {
      const source = one(['CRM', 'ERP'] as const)
      const who = new Set(names.filter((name) => name !== 'admin' && next() < 0.7))
      rights.set(source, who)
      await k.a.set(source === 'CRM' ? k.a.crm : k.a.erp, { audience: { of: 'people', people: [...who].map((name) => people.get(name)!.userId) } })
      return `only ${[...who].join(', ') || 'nobody'} may ask the ${source}`
    },
    async keep() {
      const [who, question] = [one(names), one(QUESTIONS)]
      const from = question.from(openFor(who))
      if (from === null || pages.length >= 7) return null
      const title = `Page ${walked.length}`
      const { id } = await k.keep({ who: people.get(who)!, question: question.query, look: { ...LOOK, question: title, unit: null, valueColumn: question.column }, title })
      pages.push({ id, title, keeper: who, question, sources: from, kept: from })
      return `${who} keeps ${title} (${question.column}) from ${from.join(' and ')}`
    },
    async open() {
      if (pages.length === 0) return null
      const [who, page] = [one(names), one(pages)]
      const keep = (who === page.keeper || who === 'admin') && next() < 0.3
      const said = await k.status(people.get(who)!, 'POST', k.at(page.id, '/answers'), { keep })
      const from = page.question.from(openFor(who))
      const isTheirs = sees(who, page.sources)
      expect([said.code, said.said.card?.from.map(({ source }: { source: string }) => source).sort() ?? null]).toEqual(isTheirs ? [200, from] : [404, null])
      if (isTheirs) { answered(page, who, from!); if (keep) page.kept = from! }
      return `${who} ${keep ? 'keeps other numbers on' : 'opens'} ${page.title}${isTheirs ? '' : ', which is not there for them'}`
    },
    async order() {
      if (pages.length === 0 || orders.length >= 6) return null
      const [who, page] = [one(names), one(pages)]
      if (!sees(who, page.sources)) return null
      await k.order(page, { when: { days: [1, 2, 3, 4, 5, 6, 7] } as never }, people.get(who)!)
      orders.push({ page, who, isPaused: false })
      return `${who} orders ${page.title} for each morning`
    },
    async morning() {
      if (orders.every(({ isPaused }) => isPaused)) return null
      await k.a.x.w.t.admin`delete from notifications`
      day += 86_400_000
      await k.to(new Date(day).toISOString())
      await k.work()
      const told = (await k.told()).map(({ type, who, payload }) => `${type} ${names.find((name) => people.get(name)!.userId === who)} ${payload.title}`).sort()
      // they are asked one after the other, and in which order is for nobody to say: none of them may take a page from somebody whose turn comes later
      const wanted = orders.filter(({ isPaused }) => !isPaused).map((order) => {
        const { page, who } = order
        const isTheirs = sees(who, page.sources)
        if (!isTheirs) order.isPaused = true
        return { ...order, text: `${isTheirs ? 'data.answer' : 'data.answer_missing'} ${who} ${isTheirs ? page.title : ''}`.trim(), isTheirs }
      })
      expect(told.map((text) => (text.startsWith('data.answer_missing') ? text.split(' ').slice(0, 2).join(' ') : text)).sort()).toEqual(wanted.map(({ text }) => text).sort())
      for (const { page, who, isTheirs } of wanted) if (isTheirs) answered(page, who, page.question.from(openFor(who))!)
      return 'a morning comes'
    },
    async remove() {
      if (pages.length < 4) return null
      const [who, page] = [one(names), one(pages)]
      const isTheirs = sees(who, page.sources)
      const may = isTheirs && (who === page.keeper || who === 'admin')
      expect((await k.status(people.get(who)!, 'DELETE', k.at(page.id))).code).toBe(may ? 200 : isTheirs ? 403 : 404)
      if (may) { pages.splice(pages.indexOf(page), 1); for (const order of orders.filter((one) => one.page === page)) orders.splice(orders.indexOf(order), 1) }
      return `${who} takes ${page.title} away${may ? '' : ', and may not'}`
    },
  }
  const often = ['right', 'keep', 'keep', 'open', 'open', 'open', 'open', 'order', 'morning', 'remove'] as const

  const look = async (): Promise<void> => {
    for (const [name, person] of people) {
      const open = openFor(name)
      const { items } = await k.a.x.call(person, 'GET', `${k.at()}?limit=50`, undefined, 200)
      const theirs = pages.filter(({ sources }) => sees(name, sources))
      expect([name, items.map(({ title }: DataPage) => title).sort()]).toEqual([name, theirs.map(({ title }) => title).sort()])
      const closed = (['CRM', 'ERP'] as const).filter((source) => !open.has(source))
      for (const source of closed) expect([name, JSON.stringify(items).includes(source)]).toEqual([name, false])
      for (const page of pages) {
        const { code, text, said } = await k.status(person, 'GET', k.at(page.id))
        const isTheirs = theirs.includes(page)
        expect([name, page.title, code]).toEqual([name, page.title, isTheirs ? 200 : 404])
        for (const source of closed) expect([name, page.title, text.includes(source)]).toEqual([name, page.title, false])
        if (!isTheirs) continue
        const { page: { sources, kept } } = said as { page: DataPage }
        expect([page.title, sources!.map((one) => one.name).sort()]).toEqual([page.title, page.sources])
        // numbers that somebody else kept out of a source that is not for them are not there
        expect([name, page.title, kept?.from?.map(({ source }) => source).sort() ?? null]).toEqual([name, page.title, sees(name, page.kept) ? page.kept : null])
      }
    }
  }

  try {
    while (walked.length < STEPS) {
      const act = one(often)
      const what = await acts[act]!()
      if (what === null) continue
      walked.push(what)
      await look()
    }
  } catch (error) {
    console.error(`Seed ${SEED}, the last steps of ${walked.length}:\n${walked.slice(-12).join('\n')}`)
    throw error
  }
  expect(new Set(walked.map((one) => one.split(' ')[1])).size).toBeGreaterThan(4)
}, 60_000 + STEPS * 2_000)
