/**
 * How fast and how dear it is that what is new in a document system is in the answers (KNW-7, #2161): played days on a real PostgreSQL against the made-up systems of `infra/dev`,
 * minute by minute. The numbers stand in `docs/agents/document-systems.md`.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ADA, AREA, BASE, DAY, HOUR, type Library, OLGA, SVEN, type ThereWorld, thereWorld } from './there-world.ts'

setDefaultTimeout(300_000)
const [SECOND, MINUTE] = [1_000, 60_000]
let w: ThereWorld
beforeEach(async () => {
  w = await thereWorld({ news: true })
  w.later(HOUR + MINUTE - (w.clock.now().getTime() % HOUR))
})
afterEach(() => w?.drop())

const guide = (about: string) => `# ${about}\n\nHow somebody sets up a laptop: ${about}.\n`
/** A word of its own for each number: the search looks for words, and `12` is in many texts. */
const word = (i: number) => `zu${[...String(i).padStart(3, '0')].map((digit) => 'bdfgklmnpr'[Number(digit)]).join('a')}`
const best = async (question: string) => (await w.searching.search(AREA, SVEN, BASE, { question, by: 'words' })).parts[0]
const news = async (id: string) => (await w.source(id)).news!
const openSite = () => {
  const site = w.site()
  site.siteGroup('IT Service Visitors', [w.people.sven, w.people.olga])
  return site
}
const settled = async () => {
  for (const { notices } of [w.docs.graph, w.docs.google]) await notices.post.settled()
}
/** Numbers that look like chance, and are the same each time. */
function chance(seed: number): () => number {
  let at = seed
  return () => {
    at = (at * 1_103_515_245 + 12_345) % 2_147_483_648
    return at / 2_147_483_648
  }
}
const p95 = (all: readonly number[]) => all.toSorted((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!

/** 50 changes at any moment of some hours; each time a person asks every ten seconds until the answer has it. How long that took. */
async function timesOf50(change: (i: number) => void): Promise<number[]> {
  const [next, times] = [chance(7), [] as number[]]
  for (let i = 1; i <= 50; i++) {
    w.later(Math.round(next() * 4 * MINUTE))
    await settled()
    await w.settle()
    change(i)
    await settled()
    const from = w.clock.now().getTime()
    for (let n = 0; ; n++) {
      if (n > 60) throw new Error(`Change ${i} is not there after ten minutes.`)
      await w.settle()
      const found = await best(word(i))
      if (found?.text.includes(word(i))) {
        // the source of the answer is the new version of the document
        expect(found.document.title).toBe('Rules')
        break
      }
      w.later(10 * SECOND)
    }
    times.push(w.clock.now().getTime() - from)
  }
  return times
}

describe('how long a change takes', () => {
  let docs: Library
  beforeEach(() => {
    docs = openSite().library('Documents')
    docs.addFile('Rules.md', guide('the first rules'))
  })

  test('with notices, 95 of 100 are in the answer in less than two minutes', async () => {
    await w.add('microsoft', ['IT Service', 'Documents'])
    await w.settle()
    const times = await timesOf50((i) => docs.change('Rules.md', guide(word(i))))
    console.log(`with notices: p95 ${p95(times) / SECOND} s, longest ${Math.max(...times) / SECOND} s`)
    expect(p95(times)).toBeLessThan(2 * MINUTE)
    expect(Math.max(...times)).toBeLessThan(2 * MINUTE)
  })

  test('without them, in less than seven', async () => {
    w.docs.graph.notices.post.arrives = () => Promise.resolve(null)
    const source = await w.add('microsoft', ['IT Service', 'Documents'])
    await w.settle()
    expect(await news(source.id)).toMatchObject({ state: 'looks', why: 'not_reached' })
    const times = await timesOf50((i) => docs.change('Rules.md', guide(word(i))))
    console.log(`without: p95 ${p95(times) / SECOND} s, longest ${Math.max(...times) / SECOND} s`)
    expect(p95(times)).toBeLessThan(7 * MINUTE)
    expect(Math.max(...times)).toBeLessThan(7 * MINUTE)
  })
})

test('24 hours in which every third notice gets lost, and the subscription twice: nothing is lost', async () => {
  const docs = openSite().library('Documents')
  const texts = new Map<string, string>()
  const name = (i: number) => `Guide ${String(i).padStart(3, '0')}.md`
  for (let i = 0; i < 40; i++) {
    texts.set(name(i), word(i))
    docs.addFile(name(i), guide(word(i)))
  }
  const source = await w.add('microsoft', ['IT Service', 'Documents'])
  await w.settle()
  const [next, late] = [chance(11), [] as number[]]
  let [i, changes] = [40, 0]
  for (let minute = 0; minute < 24 * 60; minute++) {
    if (next() < 0.14) {
      changes++
      if (next() < 0.34) w.docs.graph.notices.post.lose = 1
      const [names, what] = [[...texts.keys()], next()]
      const one = names[Math.floor(next() * names.length)]!
      if (what < 0.2 || names.length < 20) {
        i++
        texts.set(name(i), word(i))
        docs.addFile(name(i), guide(word(i)))
      } else if (what < 0.35) {
        texts.delete(one)
        docs.remove(one)
      } else {
        i++
        texts.set(one, word(i))
        docs.change(one, guide(word(i)))
      }
      w.docs.graph.notices.post.lose = 0
    }
    if (minute === 300 || minute === 900) w.docs.graph.notices.remove(undefined, { tells: false })
    await settled()
    w.later(MINUTE)
    await w.settle()
    if (minute % 240 === 239) late.push((await w.source(source.id)).documents)
  }
  // the last hour of the day belongs to the hourly look
  w.later(HOUR)
  await w.settle()
  expect(changes).toBeGreaterThan(150)
  expect(await w.sees(SVEN)).toEqual([...texts.keys()].map((one) => one.replace('.md', '')).toSorted())
  const lost: string[] = []
  for (const [title, text] of texts) {
    const found = await best(text)
    if (!found?.text.includes(text) || `${found.document.title}.md` !== title) lost.push(title)
  }
  expect(lost).toEqual([])
  expect(await news(source.id)).toMatchObject({ state: 'arrive' })
  expect(w.docs.graph.notices.all()).toHaveLength(1)
  console.log(`24 hours: ${changes} changes, 0 lost, ${(await news(source.id)).taken} notices came, ${late.join(', ')} documents`)
})

describe('a source in which nothing happens asks its system less than 400 times a day', () => {
  /** After an hour in which everything finds its place. */
  async function askedInADay(id: string): Promise<number> {
    for (let minute = 0; minute < 60; minute++) {
      await settled()
      w.later(MINUTE)
      await w.settle()
    }
    w.docs.server.forget()
    const before = w.docs.server.seen.length
    for (let minute = 0; minute < DAY / MINUTE; minute++) {
      w.later(MINUTE)
      await w.settle()
    }
    const asked = w.docs.server.seen.length - before
    const kinds = Map.groupBy(w.docs.server.seen, ({ method, path }) => `${method} ${path.split('?')[0]!.replace(/[0-9a-zA-Z!_-]{20,}/g, '…')}`)
    console.log(`${(await w.source(id)).title}: ${asked} requests a day`, [...kinds].map(([kind, all]) => `${all.length} ${kind}`).slice(0, 14).join(' · '))
    return asked
  }

  test('SharePoint with notices, and without', async () => {
    const docs = openSite().library('Documents')
    docs.fill({ files: 60, types: ['md'] })
    const first = await w.add('microsoft', ['IT Service', 'Documents'])
    await w.settle()
    expect(await news(first.id)).toMatchObject({ state: 'arrive' })
    expect(await askedInADay(first.id)).toBeLessThan(400)
    w.docs.graph.notices.remove(undefined, { tells: false })
    w.docs.graph.notices.post.arrives = () => Promise.resolve(null)
    // 288 short questions, and each hour who is in the groups of the site, whether the notices can come by now, and two new tokens
    expect(await askedInADay(first.id)).toBeLessThan(500)
    expect(await news(first.id)).toMatchObject({ state: 'looks' })
  })

  test('Google Drive with notices, and without', async () => {
    const { drive, users } = w.drive()
    for (const user of [users.sven!, users.olga!]) drive.member(user, 'reader')
    for (let i = 0; i < 60; i++) drive.addFile(`Guide ${i}.md`, guide(word(i)))
    const source = await w.add('google', ['Laptops'])
    await w.settle()
    expect(await askedInADay(source.id)).toBeLessThan(400)
    expect(await news(source.id)).toMatchObject({ state: 'arrive' })
    await w.sources.remove(AREA, ADA, BASE, source.id, 'go')
    await w.settle()
    w.docs.google.notices.post.arrives = () => Promise.resolve(null)
    const second = await w.add('google', ['Laptops'])
    await w.settle()
    expect(await askedInADay(second.id)).toBeLessThan(400)
    expect(await news(second.id)).toMatchObject({ state: 'looks' })
  })

  test('Confluence, and Notion', async () => {
    const { wiki, users, reader } = w.wiki('cloud')
    const space = wiki.space('GUIDE', 'Guides', { readers: [{ person: users.sven! }, { person: users.olga! }, { person: reader }] })
    for (let i = 0; i < 60; i++) space.addPage({ title: `Guide ${i}`, body: `<p>${word(i)}</p>` })
    const guides = await w.add('wiki', ['Guides'])
    await w.settle()
    expect(await askedInADay(guides.id)).toBeLessThan(400)
    await w.sources.remove(AREA, ADA, BASE, guides.id, 'go')
    const { notion } = w.docs
    const connection = notion.connection('Runtime')
    w.connections.set('notion', { settings: { system: 'notion', sign_in: 'token' }, secret: connection.token })
    const top = notion.page('Handbook', { text: 'How somebody sets up a laptop.' })
    top.share(connection)
    for (let i = 0; i < 20; i++) notion.page(`Page ${i}`, { in: top, text: word(i) })
    const handbook = await w.add('notion', ['Handbook'])
    await w.settle()
    expect(await askedInADay(handbook.id)).toBeLessThan(400)
  })
})
