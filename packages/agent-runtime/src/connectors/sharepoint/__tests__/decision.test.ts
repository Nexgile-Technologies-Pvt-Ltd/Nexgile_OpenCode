/** What a search gives when something is decided with it (KDL-5): only pages that their owner has approved, each in exactly this version. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ApprovedVersion, FoundDocument, ToolOutcome } from '../../../contracts/index.ts'
import { whyNoQuote } from '../../../knowledge/statements.ts'
import { callOf, closeDocuments, own, partsOf, settingsFor, titlesOf, World } from './world.ts'

let w: World
beforeEach(async () => {
  w = await World.open()
})
/** A page of the site that everybody may read. */
function sitePage(title: string, html: string, role: 'read' | 'write' = 'read') {
  const page = w.site.page(title, { parts: [{ html }] })
  page.permissions([{ everyoneExceptExternal: true, role }])
  return page
}
afterAll(closeDocuments)

const found = (outcome: ToolOutcome): FoundDocument[] => (outcome.kind === 'done' ? outcome.documents! : [])
/** Each found document with the reason why nothing of it is in the answer. */
const why = (outcome: ToolOutcome) => Object.fromEntries(found(outcome).map((one) => [one.title, one.why]))
const decide = (onlyPages: readonly ApprovedVersion[], { question = 'lantern', person = 'mia', limit = 10 } = {}) => w.connector().read(callOf(question, { forPerson: person, onlyPages }, limit))
/** All documents about lanterns as they are now, as whoever approves them finds them. */
async function pages(person = 'mia'): Promise<Record<string, ApprovedVersion>> {
  return Object.fromEntries(found(await decide([], { person })).map(({ title, page, version }) => [title, { page, version }]))
}
const look = (page: string, { person = 'mia', withText = true } = {}) => w.connector().document!({ areaId: 'support', connection: 'handbook', forPerson: person, timeoutMs: 30_000, page, withText })

describe('a search for a decision', () => {
  test('gives the parts of approved pages, and names the others without a word of them', async () => {
    w.library.addFile('Rules.md', '# Returns\n\nA lantern comes back within 30 days.')
    w.library.addFile('Old rules.md', '# Returns\n\nA lantern comes back within 14 days.')
    sitePage('Lantern page', '<h2>Returns</h2><p>A lantern comes back within 7 days.</p>')
    const all = await pages()
    expect(Object.keys(all).sort()).toEqual(['Lantern page', 'Old rules.md', 'Rules.md'])
    expect(JSON.stringify(await decide([]))).not.toContain('comes back')

    const outcome = await decide([all['Rules.md']!])
    expect(partsOf(outcome).map(({ title, text }) => [title, text])).toEqual([['Rules.md', 'A lantern comes back within 30 days.']])
    expect(why(outcome)).toEqual({ 'Rules.md': null, 'Old rules.md': 'not_approved', 'Lantern page': 'not_approved' })
    expect(found(outcome)[0]).toMatchObject({ title: 'Rules.md', version: '1.0', address: `${w.site.address}/Documents/Rules.md`, parts: [{ place: 'Returns', text: 'A lantern comes back within 30 days.' }] })
    for (const word of ['14 days', '7 days']) expect(JSON.stringify(outcome)).not.toContain(word)
    // a page of the site has a number of its own, too
    expect(partsOf(await decide([all['Lantern page']!])).map(({ title }) => title)).toEqual(['Lantern page'])
  })

  describe('for one day (#2215)', () => {
    const then = (day: string, more: Partial<Parameters<typeof callOf>[1]> = {}, limit = 10) => w.connector().read(callOf('lantern', { input: { question: 'lantern', day }, operation: { search: '${input.question}', holds_on: '${input.day}', limit }, ...more }))

    test('gives what held then, and names what did not without a word of it', async () => {
      w.library.addFile('Terms 2026.md', 'Valid until 31 December 2026.\n\nA lantern comes back within 30 days.')
      w.library.addFile('Terms 2027.md', 'These terms apply to orders from 1 January 2027.\n\nA lantern comes back within 14 days.')
      w.library.addFile('Care.md', 'A lantern is cleaned with a dry cloth.')
      const all = Object.values(await pages())
      for (const onlyPages of [undefined, all]) {
        const old = await then('2026-12-28', onlyPages && { onlyPages })
        expect(why(old)).toEqual({ 'Terms 2026.md': null, 'Terms 2027.md': 'not_now', 'Care.md': null })
        expect(JSON.stringify(old)).not.toContain('14 days')
        expect(why(await then('2027-01-02', onlyPages && { onlyPages }))).toEqual({ 'Terms 2026.md': 'not_now', 'Terms 2027.md': null, 'Care.md': null })
      }
      expect(why(await then('', {}))).toEqual({ 'Terms 2026.md': null, 'Terms 2027.md': null, 'Care.md': null })
    })

    test('reads further in place of those that did not hold then, also behind a dozen of them', async () => {
      for (let year = 2010; year < 2026; year++) w.library.addFile(`Terms ${year}.md`, `Valid from 1 January ${year} to 31 December ${year}.\n\nA lantern and another lantern come back within ${year - 2000} days.`)
      w.library.addFile('Terms 2026.md', 'Valid until 31 December 2026 and from 1 January 2026 on.\n\nA lantern comes back within 30 days.')
      const outcome = await then('2026-12-28')
      expect(Object.entries(why(outcome)).filter(([, one]) => one === null)).toEqual([['Terms 2026.md', null]])
      expect(partsOf(outcome).map(({ text }) => text).join(' ')).toContain('30 days')
    })
  })

  test('a new version is not used, whatever stands in it, and another name or place changes nothing', async () => {
    w.library.addFile('Rules.txt', 'A lantern comes back within 30 days.')
    const { 'Rules.txt': approved } = await pages()
    w.library.rename('Rules.txt', 'Return rules.txt')
    expect(why(await decide([approved!]))).toEqual({ 'Return rules.txt': null })
    w.library.change('Return rules.txt', 'A lantern comes back within 90 days.')
    const outcome = await decide([approved!])
    expect(partsOf(outcome)).toEqual([])
    expect(JSON.stringify(outcome)).not.toContain('90 days')
    expect(found(outcome)).toMatchObject([{ page: approved!.page, version: '2.0', why: 'other_version', parts: [] }])
  })

  test('nobody can approve a version that SharePoint does not tell', async () => {
    w.library.addFile('Rules.txt', 'A lantern comes back within 30 days.')
    const { 'Rules.txt': approved } = await pages()
    expect(why(await decide([{ page: approved!.page, version: 'unknown' }]))).toEqual({ 'Rules.txt': 'other_version' })
  })

  test('a page that this person may not read is not there, and nothing says that it exists', async () => {
    w.library.addFile('Rules.txt', 'A lantern comes back within 30 days.')
    const { 'Rules.txt': approved } = await pages()
    w.library.permissions('Rules.txt', [{ person: w.mia, role: 'read' }])
    expect(titlesOf(await decide([approved!]))).toEqual(['Rules.txt'])
    const outcome = await decide([approved!], { person: 'victor' })
    expect([partsOf(outcome), found(outcome), outcome.kind === 'done' && outcome.notes]).toEqual([[], [], []])
  })

  test('each approved page gives a part before one gives a second one, and all of them are told with the best of theirs', async () => {
    const chapters = Array.from({ length: 9 }, (_, i) => `## Lantern ${i}\n\nThe lantern and the lantern, rule ${i}.`)
    w.library.addFile('Long.md', chapters.join('\n\n'))
    w.library.addFile('Short.txt', 'Something about many other things, and at the end: a lantern comes back within 5 days.')
    const outcome = await decide(Object.values(await pages()), { limit: 2 })
    expect(titlesOf(outcome)).toEqual(['Long.md', 'Short.txt'])
    expect(outcome).toMatchObject({ more: true })
    expect(found(outcome).map(({ title, parts }) => [title, parts.length]).sort()).toEqual([['Long.md', 6], ['Short.txt', 1]])
    // with room for one part only, the other page is still told, with its text
    const one = await decide(Object.values(await pages()), { limit: 1 })
    expect(new Set(Object.values(why(one)))).toEqual(new Set([null, 'no_room']))
    expect(found(one).every(({ parts }) => parts.length > 0)).toBe(true)
  })

  test('an approved page behind forty old ones is found', async () => {
    for (let i = 0; i < 40; i++) w.library.addFile(`Old ${i}.txt`, 'lantern '.repeat(20))
    w.library.addFile('Rules.txt', 'A lantern comes back within 30 days.')
    const [rules] = found(await w.ask('lantern days')).filter(({ title }) => title === 'Rules.txt')
    const outcome = await decide([rules!])
    expect(titlesOf(outcome)).toEqual(['Rules.txt'])
    // the others are named, but not all forty
    expect(found(outcome)).toHaveLength(11)
  })

  describe('more approved pages than can be read', () => {
    const nameOf = (number: number) => `Rules ${String(number).padStart(2, '0')}.txt`
    /** So many pages that are approved as they are now. */
    async function approved(count: number): Promise<Record<string, ApprovedVersion>> {
      const names = Array.from({ length: count }, (_, number) => nameOf(number))
      for (const [number, name] of names.entries()) w.library.addFile(name, `A lantern comes back within ${30 + number} days.`)
      return Object.fromEntries(await Promise.all(names.map(async (name) => [name, found(await decide([], { question: name })).find(({ title }) => title === name)!] as const)))
    }

    test('those with every word are told without a text, and never as if nobody had approved them', async () => {
      const outcome = await decide(Object.values(await approved(12)))
      expect(new Set(partsOf(outcome).map(({ title }) => title)).size).toBe(10)
      expect(found(outcome).map(({ why: reason, parts }) => [reason, parts.length]).sort()).toEqual([...Array(10).fill([null, 1]), ...Array(2).fill(['no_room', 0])])
      expect(outcome).toMatchObject({ more: true })
    })

    test('those with some of the words fit less: the answer says that there is more', async () => {
      const pages = Object.values(await approved(12))
      w.library.addFile('Best.txt', 'A broken lantern comes back within 5 days.')
      const [best] = found(await decide([], { question: 'broken lantern' }))
      const outcome = await decide([...pages, best!], { question: 'broken lantern' })
      expect(titlesOf(outcome)).toContain('Best.txt')
      expect([found(outcome).length, new Set(Object.values(why(outcome)))]).toEqual([10, new Set([null])])
      expect(outcome).toMatchObject({ more: true })
    })

    test('one with a new version gives its place to the next one', async () => {
      const pages = await approved(12)
      for (let number = 0; number < 11; number++) w.library.change(nameOf(number), 'A lantern comes back within 30 days or later.')
      const outcome = await decide(Object.values(pages))
      expect(titlesOf(outcome)).toEqual(['Rules 11.txt'])
      expect(why(outcome)).toEqual(Object.fromEntries(Object.keys(pages).map((title) => [title, title === 'Rules 11.txt' ? null : 'other_version'])))
    })
  })

  test('when one approved page cannot be read now, there is no answer: it may say something else', async () => {
    w.library.addFile('Rules.txt', 'A lantern comes back within 30 days.')
    w.library.addFile('More rules.txt', 'A lantern never comes back.')
    const all = Object.values(await pages())
    /** Microsoft does not give out the first of the two files, however often it is asked. */
    const failing = () => {
      let broken: string | null = null
      return w.connector({
        fetch: async (address, init) => {
          const file = /\/items\/([^/]+)\/content$/.exec(String(address))?.[1]
          if (file) broken ??= file
          return file && file === broken ? Response.json({ error: { code: 'generalException' } }, { status: 500 }) : w.fetch(address, init)
        },
      })
    }
    expect((await failing().read(callOf('lantern', { onlyPages: all }))).kind).toBe('not_known')
    // for an answer that a person reads, the other one is good enough: it says that one is missing
    const outcome = await failing().read(callOf('lantern'))
    expect([titlesOf(outcome).length, outcome.kind === 'done' && outcome.notes]).toEqual([1, [expect.stringContaining('One more document was found')]])
  })

  test('a file without a text says so, also when it is approved', async () => {
    w.library.addFile('Prices.xlsx', 'no text', { words: 'lantern' })
    const all = await pages()
    const outcome = await decide(Object.values(all))
    expect(why(outcome)).toEqual({ 'Prices.xlsx': 'not_read' })
    expect(partsOf(outcome)).toMatchObject([{ title: 'Prices.xlsx', is_read: false }])
  })
})

describe('a draft', () => {
  test('that a writer of a file sees changes nothing: the approved version is the published one', async () => {
    const library = w.site.library('Drafts', { drafts: true })
    library.permissions('', [{ everyoneExceptExternal: true, role: 'write' }])
    library.addFile('Rules.txt', 'A lantern comes back within 30 days.', { published: true })
    const { 'Rules.txt': approved } = await pages()
    library.change('Rules.txt', 'A lantern comes back within 90 days.')
    expect(await pages()).toEqual({ 'Rules.txt': approved! })
    expect(why(await decide([approved!]))).toEqual({ 'Rules.txt': null })
    library.publish('Rules.txt')
    expect(why(await decide([approved!]))).toEqual({ 'Rules.txt': 'other_version' })
  })

  test('of a page of the site cannot be used by whoever writes it, and says why', async () => {
    const page = sitePage('Lamps', '<p>The lantern is green.</p>', 'write')
    const { Lamps: approved } = await pages()
    page.change({ parts: [{ html: '<p>The lantern is red.</p>' }] })
    const outcome = await decide([approved!])
    expect([partsOf(outcome), why(outcome)]).toEqual([[], { Lamps: 'draft' }])
  })
})

describe('one document by its number', () => {
  test('comes with all of its parts, or only with its name and its version', async () => {
    w.library.addFile('Rules.md', '# Returns\n\nA lantern comes back.\n\n# Prices\n\nIt costs nothing.')
    sitePage('Lantern page', '<h2>Returns</h2><p>A lantern comes back within 7 days.</p>')
    const all = await pages()
    expect(await look(all['Rules.md']!.page)).toMatchObject({ kind: 'done', document: { title: 'Rules.md', version: '1.0', why: null, address: `${w.site.address}/Documents/Rules.md`, parts: [{ place: 'Returns', text: 'A lantern comes back.' }, { place: 'Prices', text: 'It costs nothing.' }] } })
    expect(await look(all['Rules.md']!.page, { withText: false })).toMatchObject({ kind: 'done', document: { ...all['Rules.md']!, parts: [] } })
    const page = await look(all['Lantern page']!.page)
    expect(page).toMatchObject({ kind: 'done', document: { title: 'Lantern page', address: expect.stringMatching(/^https:\/\/[^ ]+\/SitePages\/.+\.aspx$/), parts: [{ place: 'Returns', text: 'A lantern comes back within 7 days.' }] } })
    expect(page).toMatchObject({ document: { address: found(await decide([all['Lantern page']!])).find(({ title }) => title === 'Lantern page')!.address } })
  })

  test('is not there for whoever may not read it, after it was deleted, with a wrong number, and in a site that the settings do not name', async () => {
    w.library.addFile('Rules.txt', 'A lantern comes back.')
    sitePage('Lantern page', '<p>A lantern.</p>')
    const { 'Rules.txt': file, 'Lantern page': page } = await pages()
    const nothing = { kind: 'done', document: null }
    w.library.permissions('Rules.txt', [{ person: w.mia, role: 'read' }])
    expect(await look(file!.page, { person: 'victor' })).toMatchObject(nothing)
    for (const wrong of ['', 'file/a', 'file/a/b/c', 'page/x/y', '../me', `other/${file!.page}`]) expect(await look(wrong)).toMatchObject(nothing)
    const before = w.settings
    w.settings = settingsFor([w.docs.graph.site(`/sites/${own('other')}`, 'Other').address])
    for (const one of [file!, page!]) expect(await look(one.page)).toMatchObject(nothing)
    w.settings = before
    w.library.remove('Rules.txt')
    expect(await look(file!.page)).toMatchObject(nothing)
  })
})

test('a rule that is struck out in a page proves nothing, however long it is', async () => {
  const old = 'A lantern comes back within 60 days, and nobody asks for the bill. '.repeat(40).trim()
  sitePage('Lantern page', `<p><s>${old}</s></p><p>A lantern comes back <span style="text-decoration:line-through">without a bill,</span> within 14 days.</p>`)
  const [page] = Object.values(await pages())
  const parts = found(await decide([page!]))[0]!.parts.map(({ text }) => text)
  expect(parts.length).toBeGreaterThan(1)
  for (const quote of ['A lantern comes back within 60 days', 'nobody asks for the bill', 'without a bill']) expect(whyNoQuote(quote, parts)).toContain('struck out')
  expect(whyNoQuote('A lantern comes back within 14 days.', parts)).toBeNull()
})

test('what a document quotes from an older one begins with ">"', async () => {
  sitePage('Lantern page', '<p>Until last year, this stood here:</p><blockquote><p>A lantern comes back within 14 days.</p><p>Without a bill.</p></blockquote><p>Now it is 30 days.</p>')
  const [page] = Object.values(await pages())
  expect(found(await decide([page!]))[0]!.parts.map(({ text }) => text)).toEqual(['Until last year, this stood here:\n> A lantern comes back within 14 days.\n> Without a bill.\nNow it is 30 days.'])
})
