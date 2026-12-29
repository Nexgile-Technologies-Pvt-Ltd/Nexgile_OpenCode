/**
 * MAP-1: what the code shows and the map does not have. Which part is which box, what is suggested for it, and where in the
 * document's text it goes. The request itself, with its rights and two at one moment, is in design-map.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { DesignMapKind } from '@nexgile/platform-client'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { designTemplateSections } from '@nexgile/spec-model/project-docs'
import { buildMap, nameKey } from '../build.ts'
import type { FoundPart } from '../from-code/find.ts'
import { boxesOfParts, overviewOf, placeOfProposal, proposalsOf } from '../from-code/propose.ts'
import { inputOf } from './shop.ts'
import { SHOP, type ShopDocument } from './shop-documents.ts'

const HERE = 'acme/shop'
const mapOf = (docs: readonly ShopDocument[]) => buildMap(inputOf(docs, { repository: HERE }))
const doc = (title: string, scope: ShopDocument['scope'], ...text: string[]): ShopDocument => ({ title, name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), scope, text: text.join('\n\n') })
const block = (...lines: string[]) => ['```component', ...lines, '```'].join('\n')
const part = (name: string, kind: DesignMapKind, path: string | null, uses: string[] = [], line: string | null = null): FoundPart => ({ name, key: nameKey(name), kind, line, code: path === null ? [] : [{ repository: HERE, path }], uses: uses.map(nameKey), seenIn: [`${HERE}//docker-compose.yml`] })
const pairs = (parts: FoundPart[], docs: readonly ShopDocument[]) => {
  const boxes = boxesOfParts(parts, mapOf(docs))
  return parts.map((p) => [p.name, boxes.get(p.key)?.name ?? null])
}
const proposals = (parts: FoundPart[], docs: readonly ShopDocument[]) => {
  const { proposals, known } = proposalsOf(parts, mapOf(docs))
  return { known, proposals: proposals.map((p) => [p.part.name, p.box?.name ?? null, p.kind, p.code.map((c) => c.path), p.uses.map((u) => u.name)]) }
}

const nodeOf = (markdown: string) => specSchema('system_design').nodeFromJSON(parseSpecMarkdown(markdown, 'system_design').doc)
const written = (parts: FoundPart[], docs: readonly ShopDocument[], at: number, isOwn = false) => {
  const input = inputOf(docs, { repository: HERE })
  const [p] = proposalsOf(parts, buildMap(input)).proposals
  const d = docs[at]!
  const live = nodeOf(`# ${d.title}\n\n${d.text}\n`)
  const place = placeOfProposal(p!, { title: d.title, repository: HERE, isOwn })(live, 'system_design')
  return place && { ...place, before: place.from === 0 ? null : live.resolve(place.from).nodeBefore?.textContent, after: live.resolve(place.to).nodeAfter?.textContent ?? null }
}

describe('which part is which box', () => {
  test('by the name, however it is written, or the name of its block', () => {
    expect(pairs([part('checkout-service', 'service', 'x'), part('Baskets And Orders', 'store', null), part('WebShop', 'application', 'y')], SHOP)).toEqual([
      ['checkout-service', 'Checkout service'],
      ['Baskets And Orders', 'Baskets and orders'],
      ['WebShop', 'Web shop'],
    ])
  })

  test('by the folder its document links, and by the files in it', () => {
    expect(pairs([part('pay', 'service', 'services/payments')], SHOP)).toEqual([['pay', 'Payment gateway']])
    const inside = [doc('Prices', 'service', 'Finds a price.', '[Rules](services/pricing/src/rules.ts), [table](services/pricing/data/table.csv)')]
    expect(pairs([part('pricing-svc', 'service', 'services/pricing'), part('Shop', 'service', 'services')], inside)).toEqual([['pricing-svc', 'Prices'], ['Shop', null]])
    // files of two parts say nothing
    expect(pairs([part('a', 'service', 'services/a'), part('b', 'service', 'services/b')], [doc('Both', 'service', '[A](services/a/x.ts) and [B](services/b/x.ts)')])).toEqual([['a', null], ['b', null]])
  })

  test('by a name with a word more or less, unless two fit', () => {
    expect(pairs([part('Checkout', 'service', 'c')], [doc('Checkout service', 'service', 'Baskets.')])).toEqual([['Checkout', 'Checkout service']])
    expect(pairs([part('Checkout', 'service', 'c')], [doc('Checkout service', 'service', 'Baskets.'), doc('Checkout worker', 'service', 'At night.')])).toEqual([['Checkout', null]])
    expect(pairs([part('Checkout API', 'service', 'c'), part('Checkout worker', 'job', 'd')], [doc('Checkout', 'service', 'Baskets.')])).toEqual([['Checkout API', null], ['Checkout worker', null]])
    // a database is not the service of its name
    expect(pairs([part('Checkout DB', 'store', null)], [doc('Checkout service', 'service', 'Baskets.')])).toEqual([['Checkout DB', null]])
  })

  test('a store by its product, when it is the only one of its kind', () => {
    expect(pairs([{ ...part('db', 'store', null, [], 'PostgreSQL'), product: 'PostgreSQL' }], SHOP)).toEqual([['db', 'Baskets and orders']])
    const two = [doc('System', 'overview', block('name: Orders', 'kind: store', 'responsibility: PostgreSQL'), block('name: Prices', 'kind: store', 'responsibility: PostgreSQL'))]
    expect(pairs([part('db', 'store', null, [], 'PostgreSQL')], two)).toEqual([['db', null]])
  })

  test('one box is never two parts', () => {
    const found = boxesOfParts([part('Checkout', 'service', 'a'), part('Checkout service', 'service', 'b')], mapOf([doc('Checkout service', 'service', 'Baskets.')]))
    expect([...found.keys()]).toEqual(['checkoutservice'])
  })
})

describe('what is suggested', () => {
  test('nothing for what the documents say', () => {
    const parts = [part('Web shop', 'application', 'apps/web/src/pages', ['Checkout service']), part('Checkout service', 'service', 'services/checkout', ['Payment gateway', 'Baskets and orders']), part('Payment gateway', 'service', 'services/payments', ['CardProvider']), part('CardProvider', 'outside', null), part('Baskets and orders', 'store', null)]
    expect(proposals(parts, SHOP)).toEqual({ known: 5, proposals: [] })
  })

  test('a new part with its kind, folder and what it uses, by the names of the documents', () => {
    expect(proposals([part('Mailer', 'job', 'services/mailer', ['Baskets and orders', 'Mail host']), part('Mail host', 'outside', null), part('Baskets and orders', 'store', null)], SHOP)).toEqual({
      known: 1,
      proposals: [
        ['Mailer', null, 'job', ['services/mailer'], ['BasketsAndOrders', 'MailHost']],
        ['Mail host', null, 'outside', [], []],
      ],
    })
  })

  test('of a part that is there only the arrow that it has not, also when one of its pieces has it', () => {
    // Orders, a piece of the checkout, uses the store: the part's own arrow would say it twice
    expect(proposals([part('Checkout service', 'service', 'services/checkout', ['Baskets and orders', 'Web shop']), part('Baskets and orders', 'store', null), part('Web shop', 'application', 'apps/web')], SHOP).proposals).toEqual([['Checkout service', 'Checkout service', null, [], ['WebShop']]])
  })

  test('the block of a part that only a table or an arrow names, with its folder', () => {
    const docs = [doc('System', 'overview', '## Services', '| Service | Responsibility |\n| --- | --- |\n| Stock | Counts |'), doc('Shop', 'service', 'Pages.', block('name: Shop', 'depends_on: [Prices]'))]
    expect(proposals([part('Stock', 'service', 'services/stock'), part('Prices', 'service', 'services/prices')], docs).proposals).toEqual([
      ['Stock', 'Stock', 'service', ['services/stock'], []],
      ['Prices', 'Prices', 'service', ['services/prices'], []],
    ])
  })

  test('the kind only where nobody said one, and never that a part is a piece', () => {
    const docs = [doc('Letters', 'service', 'Sends letters.', '[Code](letters/)'), doc('Batch', 'service', 'Pays.', block('name: Batch', 'kind: service', 'code: batch'))]
    expect(proposals([part('Letters', 'job', 'letters'), part('Batch', 'job', 'batch')], docs)).toEqual({ known: 1, proposals: [['Letters', 'Letters', 'job', [], []]] })
    expect(proposals([part('Letters', 'piece', 'letters')], docs).known).toBe(1)
  })

  test('what it is for, only where the map says nothing of it, and never for a page of its own', () => {
    const docs = [doc('System', 'overview', block('name: NIGHT', 'kind: job', 'code: jcl/NIGHT.jcl'), block('name: MONTH', 'kind: job', 'responsibility: Pays the agents.', 'code: jcl/MONTH.jcl')), doc('Letters', 'service', '')]
    const { proposals: found, known } = proposalsOf([part('NIGHT', 'job', 'jcl/NIGHT.jcl', [], 'Closes the day.'), part('MONTH', 'job', 'jcl/MONTH.jcl', [], 'Closes the month.'), part('Letters', 'service', null, [], 'Sends letters.')], mapOf(docs))
    expect([known, found.map((p) => [p.part.name, p.line, p.kind, p.code, p.uses])]).toEqual([2, [['NIGHT', 'Closes the day.', null, [], []]]])
    // that page's first sentence is what the map shows, and people write it
    expect(written([part('Letters', 'service', 'letters', [], 'Sends letters.')], docs, 1, true)!.markdown).not.toContain('responsibility')
    expect(written([part('NIGHT', 'job', 'jcl/NIGHT.jcl', [], 'Closes the day: all of it')], docs, 0)!.markdown).toBe('```component\nname: NIGHT\nkind: job\nresponsibility: "Closes the day: all of it"\ncode: jcl/NIGHT.jcl\n```')
  })
})

describe('where it goes in the text', () => {
  test('at the end of the section for its kind, in each language of the templates; a piece and a service under Services', () => {
    for (const language of ['en', 'de', 'fr'] as const) {
      const headings = designTemplateSections('overview', language)
      const overview = doc('System', 'overview', ...headings.map((h) => `## ${h}\n\nWords.`))
      for (const [kind, section] of [['service', 1], ['job', 1], ['piece', 1], ['application', 1], ['store', 2], ['outside', 3]] as const) {
        const place = written([part('Mailer', kind, 'mailer')], [overview], 0)!
        expect([language, kind, place.after]).toEqual([language, kind, headings[section + 1]!])
        expect(place.from).toBe(place.to)
      }
    }
  })

  test('at the end of a document without such a section, also of an empty one', () => {
    const text = written([part('Mailer', 'job', 'mailer', ['Redis'], 'Sends letters.'), part('Redis', 'store', null)], [doc('System', 'overview', 'All of it.')], 0)!
    expect([text.before, text.after]).toEqual(['All of it.', null])
    expect(text.markdown).toBe('```component\nname: Mailer\nkind: job\nresponsibility: Sends letters.\ncode: mailer\ndepends_on:\n  - Redis\n```')
    expect(written([part('Mailer', 'job', 'mailer')], [doc('System', 'overview', '')], 0)).not.toBeNull()
  })

  test("in the part's own document under what it depends on; its own block gets the lines, and keeps the ones it has", () => {
    const own = [doc('Letters', 'service', 'Sends letters.', '## Depends on', 'Nothing.', '## Failure', 'None.'), doc('Mail host', 'service', 'Mails.')]
    const added = written([part('Letters', 'service', 'letters', ['Mail host']), part('Mail host', 'service', 'm')], own, 0, true)!
    expect([added.before, added.after]).toEqual(['Nothing.', 'Failure'])
    expect(added.markdown).toBe('```component\nname: Letters\ncode: letters\ndepends_on:\n  - Mail host\n```')
    const withBlock = [doc('Letters', 'service', 'Sends letters.', block('name: Letters  # ours', 'depends_on: [Prices]'))]
    const more = written([part('Letters', 'job', 'letters', ['Redis']), part('Redis', 'store', null)], withBlock, 0, true)!
    expect(more.to).toBeGreaterThan(more.from)
    expect(more.markdown).toBe('```component\nname: Letters # ours\ndepends_on: [Prices, Redis]\nkind: job\ncode:\n  - letters\n```')
  })

  test('nowhere, when a block of the name is there by now: another request wrote it in this moment', () => {
    const before = [doc('System', 'overview', 'All of it.')]
    const [p] = proposalsOf([part('Mail host', 'service', 'm')], mapOf(before)).proposals
    const place = placeOfProposal(p!, { title: 'System', repository: HERE, isOwn: false })
    expect(place(nodeOf('# System\n'), 'system_design')).not.toBeNull()
    for (const lines of [['name: MailHost'], ['name: Post', 'title: Mail host'], ['name: mailhost', 'kind: [no, kind]']]) expect(place(nodeOf(`# System\n\n${block(...lines)}\n`), 'system_design')).toBeNull()
  })

  test('a folder of another repository is written with its name', () => {
    const other = { ...part('App', 'application', ''), code: [{ repository: 'acme/app', path: '' }] }
    expect(written([other], [doc('System', 'overview', 'All.')], 0)!.markdown).toContain('code: acme/app//\n')
    expect(written([part('Shop', 'application', '')], [doc('System', 'overview', 'All.')], 0)!.markdown).toContain('code: .\n')
  })
})

test('of several overviews the one that has the most parts takes the new ones, then the oldest; without any there is none', () => {
  const [a, b] = [doc('Landscape', 'overview', 'Words.'), doc('System', 'overview', block('name: A', 'kind: service'))]
  expect(overviewOf(mapOf([a!, b!]))?.title).toBe('System')
  expect(overviewOf(mapOf([a!, { ...b!, text: 'Words.' }]))?.title).toBe('Landscape')
  expect(overviewOf(mapOf([doc('Shop', 'service', 'Pages.')]))).toBeNull()
})
