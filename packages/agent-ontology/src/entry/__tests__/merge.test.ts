import { describe, expect, test } from 'bun:test'
import { addEntry, approve, changeContent, compareDrafts, dropProposal, EMPTY_MAP, entryDigest, freeId, idFrom, mergeDrafts, removeEntry, sameNames, takeProposal, withoutOwner, withStanding, type BusinessMap, type EntryContent, type Find, type MapEntry } from '../index.ts'
import { approved, AT, content, done, FINDER, LATER, LENA, table, tested, TODAY, TOM } from './helpers.ts'

const find = (name: string, more: Record<string, unknown> = {}, ref = 'stockly'): Find => ({ kind: 'object', content: { title: name, source: table(`public.${name}`, ref), fields: { id: { type: 'integer' } }, ...more } })
const merge = async (map: BusinessMap, finds: Find[], at = AT) => await mergeDrafts(map, finds, FINDER, at)
const start = async (...finds: Find[]) => (await merge(EMPTY_MAP, finds)).map
/** The map with one entry replaced. */
const put = (map: BusinessMap, entry: MapEntry): BusinessMap => ({ ...map, entries: map.entries.map((one) => (one.kind === entry.kind && one.content.id === entry.content.id ? entry : one)) })
const only = (map: BusinessMap) => { expect(map.entries).toHaveLength(1); return map.entries[0]! }

describe('a find', () => {
  test('becomes a draft with its source and the program that wrote it', async () => {
    const { map, report } = await merge(EMPTY_MAP, [find('Invoice')])
    expect(only(map)).toMatchObject({ kind: 'object', state: 'draft', writtenBy: FINDER, writtenAt: AT, content: { id: 'invoice', title: 'Invoice' } })
    expect(report).toMatchObject({ added: ['object/invoice'], withoutSource: 0 })
  })

  test('the same twice changes nothing the second time, in every state of the entry', async () => {
    const finds = [find('invoice'), find('customer'), find('item'), find('order'), find('gone')]
    let map = await start(...finds)
    const [invoice, customer, item] = map.entries as [MapEntry, MapEntry, MapEntry]
    map = put(map, done(changeContent(invoice, { ...invoice.content, title: 'Bill' }, TOM, LATER)))
    map = put(map, await approved({ ...customer, content: { ...customer.content, owner: 'role:finance-head' } }))
    map = put(map, await tested(item))
    const removed = removeEntry(map, 'object', 'gone', TOM, LATER)
    if (!removed.ok) throw new Error(removed.message)
    const other = finds.map((one) => ({ ...one, content: { ...one.content, fields: { id: { type: 'string' } } } }))
    for (const again of [finds, other]) {
      const first = await merge(removed.map, again, LATER)
      const second = await merge(first.map, again, '2027-02-01T00:00:00Z')
      expect(second.map).toEqual(first.map)
      expect(second.report).toMatchObject({ added: [], updated: [], proposed: [], stayRemoved: ['object/gone'] })
      expect(second.report.unchanged).toHaveLength(4)
    }
  })

  test('waits beside an entry in which a person typed a value that no entry can have', async () => {
    const [invoice] = (await start(find('invoice'))).entries as [MapEntry]
    // somebody wrote a number with a point into the file: it has no digest, and still nothing breaks
    const broken: MapEntry = { ...invoice, writtenBy: LENA, content: { ...invoice.content, share: 0.5 } }
    const found = find('invoice', { fields: { id: { type: 'string' } } })
    const { map, report } = await merge({ entries: [broken], removed: [] }, [found], LATER)
    expect(report).toMatchObject({ proposed: ['object/invoice'], added: [] })
    expect(only(map)).toMatchObject({ content: broken.content, proposals: [{ content: { fields: { id: { type: 'string' } } } }] })
    expect((await merge(map, [found], LATER)).report.unchanged).toEqual(['object/invoice'])
  })

  test('without a source is not taken', async () => {
    const { map, report } = await merge(EMPTY_MAP, [{ kind: 'object', content: { title: 'Invented' } }, { kind: 'object', content: { title: 'Invented too', source: [] } }])
    expect(map.entries).toEqual([])
    expect(report.withoutSource).toBe(2)
  })

  test('that is new replaces only the draft of a machine that nobody touched', async () => {
    const map = await start(find('invoice'))
    const { map: next, report } = await merge(map, [find('invoice', { fields: { id: { type: 'string' } } })], LATER)
    expect(only(next)).toMatchObject({ state: 'draft', writtenAt: LATER, content: { id: 'invoice', fields: { id: { type: 'string' } } } })
    expect(report.updated).toEqual(['object/invoice'])
    const checked = put(map, await tested(only(map)))
    expect(only((await merge(checked, [find('invoice', { note: 'x' })], LATER)).map).state).toBe('draft')
  })
})

describe('what a person wrote or approved', () => {
  test('stays, and the find becomes a proposal beside it', async () => {
    const map = await start(find('invoice'))
    const mine = put(map, done(changeContent(only(map), { ...only(map).content, title: 'Bill' }, TOM, LATER)))
    const { map: next, report } = await merge(mine, [find('invoice', { fields: { id: { type: 'string' } } })], LATER)
    expect(only(next).content).toEqual(only(mine).content)
    expect(only(next).proposals).toMatchObject([{ at: LATER, content: { id: 'invoice', title: 'invoice', fields: { id: { type: 'string' } } } }])
    expect(report.proposed).toEqual(['object/invoice'])
  })

  test('is not questioned by a find that says what it said before', async () => {
    const map = await start(find('invoice'))
    const mine = put(map, done(changeContent(only(map), { ...only(map).content, title: 'Bill' }, TOM, LATER)))
    expect((await merge(mine, [find('invoice')], LATER)).map).toEqual(mine)
  })

  test('an approved entry keeps its approval, and also one with a draft beside it', async () => {
    const map = await start(find('invoice', { owner: 'role:finance-head' }))
    const signed = await approved(only(map))
    const next = only((await merge(put(map, signed), [find('invoice', { note: 'x' })], LATER)).map)
    expect(next).toMatchObject({ state: 'approved', approved: signed.approved!, content: signed.content })
    expect(next.proposals).toHaveLength(1)
    const taken = takeProposal(next, next.proposals![0]!.digest, LENA, LATER)!
    expect(taken).toMatchObject({ state: 'draft', content: { note: 'x' }, inUse: { content: signed.content }, writtenBy: LENA })
    expect(taken.proposals).toBeUndefined()
  })

  test('a draft that a machine wrote beside an approved version is written anew, and the approved version stays in use', async () => {
    const map = await start(find('invoice', { owner: 'role:finance-head' }))
    const signed = await approved(only(map))
    const beside = done(changeContent(signed, { ...signed.content, note: 'x' }, FINDER, LATER))
    const next = only((await merge(put(map, beside), [find('invoice', { owner: 'role:finance-head', note: 'y' })], LATER)).map)
    expect(next).toMatchObject({ state: 'draft', content: { note: 'y' }, inUse: { content: signed.content } })
    expect(next.proposals).toBeUndefined()
  })

  test('a proposal that was turned down comes back only when the source says something new', async () => {
    const map = await start(find('invoice'))
    const mine = put(map, done(changeContent(only(map), { ...only(map).content, title: 'Bill' }, TOM, LATER)))
    const proposed = (await merge(mine, [find('invoice', { note: 'x' })])).map
    const turnedDown = put(proposed, dropProposal(only(proposed), only(proposed).proposals![0]!.digest))
    expect(only((await merge(turnedDown, [find('invoice', { note: 'x' })])).map).proposals).toBeUndefined()
    expect(only((await merge(turnedDown, [find('invoice', { note: 'y' })])).map).proposals).toHaveLength(1)
    expect(takeProposal(only(proposed), 'sha256:other', TOM, LATER)).toBeNull()
  })

  test('an entry that a person wrote for the same place is found by that place', async () => {
    const added = addEntry(EMPTY_MAP, 'object', content('bill', { source: table('public.invoice') }), TOM, AT)
    if (!added.ok) throw new Error(added.message)
    const { map, report } = await merge(added.map, [find('invoice')])
    expect(report).toMatchObject({ added: [], proposed: ['object/bill'] })
    expect(only(map).content.title).toBe('bill')
  })
})

describe('a find of which a person says that it is this entry', () => {
  const theirs = (more: Record<string, unknown> = {}) => find('turnover', { source: { kind: 'code', ref: 'model', place: 'metrics.turnover' }, note: 'theirs', ...more })
  const say = (map: BusinessMap, finds: Find[], onto: [number, string][]) => mergeDrafts(map, finds, FINDER, LATER, {}, undefined, new Map(onto))

  test('waits beside what a person approved, and the next one from there finds the entry by itself', async () => {
    const signed = await approved(only(await start(find('invoice', { owner: 'role:finance-head' }))))
    const map = put(await start(find('invoice', { owner: 'role:finance-head' })), signed)
    // without a word it is another entry
    expect((await merge(map, [theirs()])).report.added).toEqual(['object/turnover'])
    const { map: next, report } = await say(map, [theirs()], [[0, 'object/invoice']])
    expect(report).toMatchObject({ added: [], proposed: ['object/invoice'], placed: ['object/invoice'] })
    expect(only(next)).toMatchObject({ state: 'approved', content: signed.content, proposals: [{ content: { id: 'invoice', note: 'theirs' } }] })
    const taken = put(next, takeProposal(only(next), only(next).proposals![0]!.digest, TOM, LATER)!)
    expect(only(taken)).toMatchObject({ state: 'draft', content: { id: 'invoice', note: 'theirs', owner: 'role:finance-head' }, inUse: { content: signed.content } })
    expect((await merge(taken, [theirs()])).report).toMatchObject({ unchanged: ['object/invoice'], added: [], proposed: [] })
    expect((await merge(taken, [theirs({ note: 'newer' })])).report).toMatchObject({ proposed: ['object/invoice'], added: [] })
  })

  test('is written anew where nobody touched the draft of a machine, and what names it follows', async () => {
    const map = await start(find('invoice'))
    const { map: next, report } = await say(map, [theirs(), { kind: 'link', content: { id: 'l', title: 'l', source: { kind: 'code', ref: 'model', place: 'l' }, from: { object: 'turnover', fields: ['id'] }, to: { object: 'turnover', fields: ['id'] }, many: 'none' } }], [[0, 'object/invoice']])
    expect(report).toMatchObject({ updated: ['object/invoice'], added: ['link/l'] })
    expect(next.entries[1]!.content).toMatchObject({ from: { object: 'invoice' }, to: { object: 'invoice' } })
  })

  test('is a new one when that entry is not there, is of another kind, or belongs to another find already', async () => {
    const map = await start(find('invoice'))
    for (const key of ['object/gone', 'number/invoice', '']) expect((await say(map, [theirs()], [[0, key]])).report.added).toEqual(['object/turnover'])
    expect((await say(map, [theirs(), find('invoice')], [[0, 'object/invoice']])).report).toMatchObject({ added: ['object/turnover'], unchanged: ['object/invoice'] })
    const two = await say(map, [theirs(), theirs({ source: { kind: 'code', ref: 'model', place: 'metrics.other' } })], [[0, 'object/invoice'], [1, 'object/invoice']])
    expect(two.report).toMatchObject({ updated: ['object/invoice'], added: ['object/turnover'] })
    const gone = removeEntry(map, 'object', 'invoice', TOM, AT)
    if (!gone.ok) throw new Error(gone.message)
    expect((await say(gone.map, [theirs()], [[0, 'object/invoice']])).report.added).toEqual(['object/turnover'])
  })

  test('is compared with that entry before anybody takes it', async () => {
    const map = await start(find('invoice'))
    expect(await compareDrafts(map, [theirs()], FINDER, LATER, new Map([[0, 'object/invoice']]))).toMatchObject([{ becomes: 'updated', id: 'invoice', before: { content: { id: 'invoice' } }, content: { id: 'invoice', note: 'theirs' } }])
    expect(await compareDrafts(map, [theirs()], FINDER, LATER)).toMatchObject([{ becomes: 'added', id: 'turnover' }])
  })
})

describe('the owner and the days that a person says once for all finds', () => {
  const VALID = { from: '2027-01-01', until: null }
  const SAID = { owner: 'role:shop-lead', valid: VALID }
  const say = async (map: BusinessMap, finds: Find[], standing: Parameters<typeof mergeDrafts>[4]) => await mergeDrafts(map, finds, FINDER, LATER, standing)

  test('fill what a find does not say, each for itself, and change nothing else', async () => {
    const until = { from: '2026-06-01', until: '2026-12-31' }
    const { map } = await say(EMPTY_MAP, [find('neither'), find('owner', { owner: 'role:finance-head' }), find('days', { valid: until }), find('both', { owner: 'role:finance-head', valid: until })], SAID)
    expect(map.entries.map(({ content: { owner, valid } }) => [owner, valid])).toEqual([['role:shop-lead', VALID], ['role:finance-head', VALID], ['role:shop-lead', until], ['role:finance-head', until]])
    const one = find('one').content
    expect(withStanding(one, {})).toBe(one)
    expect(withStanding(one, { owner: 'role:a' })).toEqual({ ...one, owner: 'role:a' })
    expect(withStanding({ ...one, owner: 'role:b' }, { owner: 'role:a', valid: VALID })).toEqual({ ...one, owner: 'role:b', valid: VALID })
  })

  test('said only the second time, or said again in other words, reach the drafts that nobody touched', async () => {
    const map = await start(find('invoice'))
    const first = await say(map, [find('invoice')], SAID)
    expect([first.report.updated, only(first.map)]).toEqual([['object/invoice'], expect.objectContaining({ state: 'draft', content: { ...only(map).content, ...SAID } })])
    // the same once more, and a night in which a program looks and nobody says anything
    for (const standing of [SAID, {}, undefined, { owner: undefined, valid: undefined }]) {
      const again = await say(first.map, [find('invoice')], standing)
      expect([again.map, again.report.unchanged]).toEqual([first.map, ['object/invoice']])
    }
    const other = await say(first.map, [find('invoice')], { owner: 'role:finance-head' })
    expect([other.report.updated, only(other.map).content]).toEqual([['object/invoice'], { ...only(map).content, owner: 'role:finance-head', valid: VALID }])
    // checks were about the content before
    const checked = put(first.map, await tested(only(first.map)))
    expect(only((await say(checked, [find('invoice')], { owner: 'role:finance-head' })).map)).toMatchObject({ state: 'draft' })
    expect(only((await say(checked, [find('invoice')], SAID)).map)).toMatchObject({ state: 'tested' })
  })

  test('a find that says something new keeps them, and one that names its own owner brings that', async () => {
    const { map } = await say(EMPTY_MAP, [find('invoice')], SAID)
    const next = await merge(map, [find('invoice', { note: 'x' })], LATER)
    expect([next.report.updated, only(next.map).content]).toEqual([['object/invoice'], expect.objectContaining({ note: 'x', ...SAID })])
    expect(only((await merge(map, [find('invoice', { owner: 'role:finance-head' })], LATER)).map).content).toMatchObject({ owner: 'role:finance-head', valid: VALID })
    // the find names one, so what is said for all does not count for it, also not the second time
    const own = await say(EMPTY_MAP, [find('invoice', { owner: 'role:finance-head' })], SAID)
    expect((await say(own.map, [find('invoice', { owner: 'role:finance-head' })], { owner: 'role:other' })).map).toEqual(own.map)
  })

  test('an entry that a person wrote or approved keeps its own, and also when it has none', async () => {
    const map = await start(find('invoice'))
    const bill = put(map, done(changeContent(only(map), { ...only(map).content, title: 'Bill' }, TOM, LATER)))
    for (const mine of [bill, put(bill, { ...only(bill), content: { ...only(bill).content, owner: 'person:lena@acme.test' } }), put(map, await approved({ ...only(map), content: { ...only(map).content, owner: 'role:finance-head' } }))]) {
      expect((await say(mine, [find('invoice')], SAID)).map).toEqual(mine)
      const next = only((await say(mine, [find('invoice', { note: 'x' })], SAID)).map)
      expect(next.content).toEqual(only(mine).content)
      // what waits beside it says only what the source says: whoever takes it does not lose the owner, nor get another one
      expect([next.proposals![0]!.content.owner, next.proposals![0]!.content.valid]).toEqual([undefined, undefined])
      expect(takeProposal(next, next.proposals![0]!.digest, TOM, LATER)!.content).toEqual({ ...only(map).content, note: 'x', ...(only(mine).content.owner !== undefined && { owner: only(mine).content.owner }) })
    }
  })

  test('a person who only named the owner is not asked about what they have already', async () => {
    const map = await start(find('invoice'))
    const given = put(map, done(changeContent(only(map), { ...only(map).content, ...SAID, note: 'x' }, TOM, LATER)))
    const { map: next, report } = await merge(given, [find('invoice', { note: 'x' })], LATER)
    expect([report.unchanged, only(next).proposals]).toEqual([['object/invoice'], undefined])
  })
})

describe('names, places and ids', () => {
  test('the same name in two systems: two entries and a hint, not one', async () => {
    const { map, report } = await merge(EMPTY_MAP, [find('Customer', {}, 'finance'), find('customer ', {}, 'service')])
    expect(map.entries.map((entry) => entry.content.id)).toEqual(['customer', 'customer-2'])
    expect(report.sameNames).toEqual([{ kind: 'object', name: 'customer', ids: ['customer', 'customer-2'] }])
    expect(sameNames(map)).toEqual(report.sameNames)
    // Found again in the other order, each finds its own entry.
    expect((await merge(map, [find('customer ', {}, 'service'), find('Customer', {}, 'finance')])).map).toEqual(map)
  })

  test('a read and an action never get one name, because a policy could not tell the two tools apart (#1536)', async () => {
    const tool = (kind: 'read' | 'action', place: string, more: Record<string, unknown> = {}): Find => ({ kind, content: { id: 'limit', title: 'Limit', source: { kind: 'service', ref: 'shop', place }, ...more } })
    const change = tool('action', 'PUT /limit', { check: { read: 'limit', expect: '${output.max} == 1' } })
    const { map } = await merge(EMPTY_MAP, [change, tool('read', 'GET /limit')])
    expect(map.entries.map(({ kind, content: { id } }) => `${kind}/${id}`)).toEqual(['action/limit', 'read/limit-2'])
    // what names the read follows it
    expect(map.entries[0]!.content['check']).toMatchObject({ read: 'limit-2' })
    expect((await merge(map, [change, tool('read', 'GET /limit')])).map).toEqual(map)

    // also when the one was drafted long before the other, and when somebody took the first one out
    const first = await start(tool('read', 'GET /limit'))
    expect((await merge(first, [tool('action', 'PUT /limit')])).map.entries.map(({ content: { id } }) => id)).toEqual(['limit', 'limit-2'])
    const gone = removeEntry(first, 'read', 'limit', TOM, LATER)
    if (!gone.ok) throw new Error(gone.message)
    expect((await merge(gone.map, [tool('action', 'PUT /limit')])).map.entries.map(({ content: { id } }) => id)).toEqual(['limit-2'])
    // an object is no tool
    expect((await merge(first, [find('limit')])).map.entries.map(({ content: { id } }) => id)).toEqual(['limit', 'limit'])
  })

  test('an object and a thing never get one name, because a question names both as tables and would mean the object (#2427)', async () => {
    const thing = (id: string): Find => ({ kind: 'thing', content: { id, title: 'Customer', in: { crm: { object: 'customer', key: 'customer_no' } }, source: { kind: 'database', ref: 'crm', place: 'dbo.customers' } } as unknown as EntryContent })
    const { map } = await merge(EMPTY_MAP, [find('Customer', {}, 'crm'), thing('customer')])
    expect(map.entries.map(({ kind, content: { id } }) => `${kind}/${id}`)).toEqual(['object/customer', 'thing/customer-2'])
    expect((await merge(map, [thing('customer'), find('Customer', {}, 'crm')])).map).toEqual(map)
    // also the other way round, and when somebody took the thing out
    const first = await start(thing('customer'))
    expect((await merge(first, [find('Customer', {}, 'crm')])).map.entries.map(({ content: { id } }) => id)).toEqual(['customer', 'customer-2'])
    const gone = removeEntry(first, 'thing', 'customer', TOM, LATER)
    if (!gone.ok) throw new Error(gone.message)
    expect((await merge(gone.map, [find('Customer', {}, 'crm')])).map.entries.map(({ content: { id } }) => id)).toEqual(['customer-2'])
  })

  test('two rules on one page are two entries, and the same page again finds both', async () => {
    const rule = (id: string, quote?: string): Find => ({ kind: 'rule', content: { id, title: id, source: { kind: 'document', ref: 'policy.pdf', place: 'page 4', ...(quote ? { quote } : {}) } } })
    for (const finds of [[rule('a', 'First words.'), rule('b', 'Second words.')], [rule('a'), rule('b')]]) {
      const { map, report } = await merge(EMPTY_MAP, finds)
      expect(report).toMatchObject({ added: ['rule/a', 'rule/b'], twice: [] })
      expect((await merge(map, finds)).map).toEqual(map)
      expect((await merge(map, [finds[1]!])).report.unchanged).toEqual(['rule/b'])
    }
  })

  // In a database the place is a table, and a table has many numbers and links. What comes alone is not the one that is there already
  const number = (id: string, formula: string, more: Record<string, unknown> = {}): Find => ({ kind: 'number', content: { id, title: id, object: 'order', formula, source: table('shop.orders'), ...more } })
  const link = (id: string, field: string, more: Record<string, unknown> = {}): Find => ({ kind: 'link', content: { id, title: id, from: { object: 'order', fields: [field] }, to: { object: 'person', fields: ['id'] }, many: 'from', source: table('shop.orders'), ...more } })
  const PAIRS: ReadonlyArray<readonly [string, Find, Find, (id: string) => Find]> = [
    ['number', number('turnover', 'sum(total)'), number('paid-back', 'sum(refund)'), (id) => number(id, 'sum(refund)')],
    ['link', link('bought-by', 'customer_id'), link('sold-by', 'seller_id'), (id) => link(id, 'seller_id')],
  ]
  test.each(PAIRS)('a second %s of a table that comes in a list of its own is an entry of its own', async (kind, first, second, called) => {
    const [one, two] = [`${kind}/${first.content.id}`, `${kind}/${second.content.id}`]
    const drafted = await start(first)
    const signed = put(drafted, await approved({ ...only(drafted), content: { ...only(drafted).content, owner: 'role:finance-head' } }))
    for (const map of [drafted, signed]) {
      const { map: next, report } = await merge(map, [second], LATER)
      expect(report).toMatchObject({ added: [two], updated: [], proposed: [], placed: [two] })
      expect(next.entries[0]).toEqual(map.entries[0]!)
      // each of them is found again, alone and with the other one, in both orders
      for (const finds of [[first], [second], [first, second], [second, first]]) expect((await merge(next, finds, LATER)).map).toEqual(next)
      // what the source says anew goes to the right one
      const news = await merge(next, [{ ...second, content: { ...second.content, description: 'Said anew.' } }], LATER)
      expect([...news.report.updated, ...news.report.proposed]).toEqual([two])
      // another name for the same is no third one, whatever the first one is called meanwhile
      expect((await merge(next, [called('another-name')], LATER)).report).toMatchObject({ added: [], placed: [two] })
      expect(await compareDrafts(map, [second], FINDER, LATER)).toMatchObject([{ becomes: 'added', id: second.content.id, before: null }])
    }
    // the first one under another name is still the first one
    expect((await merge(signed, [{ ...first, content: { ...first.content, id: 'new-name', title: 'New name' } }], LATER)).report).toMatchObject({ added: [], proposed: [one] })
    // that a person took the first one out says nothing about the second one
    const gone = removeEntry(drafted, first.kind, first.content.id!, TOM, LATER)
    if (!gone.ok) throw new Error(gone.message)
    const after = await merge(gone.map, [second], LATER)
    expect(after.report).toMatchObject({ added: [two], stayRemoved: [] })
    expect((await merge(after.map, [first, second], LATER)).report).toMatchObject({ added: [], stayRemoved: [one], unchanged: [two] })
    expect((await merge(after.map, [{ ...first, content: { ...first.content, id: 'new-name' } }], LATER)).report).toMatchObject({ added: [], stayRemoved: [one] })
  })

  test('of several numbers of a table that a person wrote, each is found by its name or by its formula', async () => {
    let map: BusinessMap = EMPTY_MAP
    for (const { content: { id, ...rest } } of [number('turnover', 'sum(total)'), number('paid-back', 'sum(refund)'), number('orders', 'count()')]) {
      const added = addEntry(map, 'number', { id: id!, ...rest } as never, TOM, AT)
      if (!added.ok) throw new Error(added.message)
      map = added.map
    }
    const { map: next, report } = await merge(map, [number('paid-back', 'sum(refund) + 0'), number('how-many', 'count()'), number('largest', 'max(total)')], LATER)
    expect(report).toMatchObject({ added: ['number/largest'], proposed: ['number/paid-back', 'number/orders'], placed: ['number/paid-back', 'number/orders', 'number/largest'] })
    expect(next.entries.map(({ content: { id, formula } }) => `${id} ${String(formula)}`)).toEqual(['turnover sum(total)', 'paid-back sum(refund)', 'orders count()', 'largest max(total)'])
    // two finds that say the same are not both the one that is there
    expect((await merge(map, [number('a', 'count()'), number('b', 'count()')], LATER)).report).toMatchObject({ added: ['number/b'], proposed: ['number/orders'] })
    // what a person says about a find goes before what its formula says, and the entry that they named is not given to another find
    const told = await mergeDrafts(map, [number('sold', 'count()'), number('bought', 'sum(refund)')], FINDER, LATER, {}, undefined, new Map([[0, 'number/paid-back']]))
    expect(told.report).toMatchObject({ placed: ['number/paid-back', 'number/bought'], added: ['number/bought'] })
    // a place in code is one number: there another formula under another name is that number, as it was before
    const inCode = (id: string, formula: string) => number(id, formula, { source: { kind: 'code', ref: 'model', place: 'metrics.turnover' } })
    expect((await merge(await start(inCode('turnover', 'sum(total)')), [inCode('revenue', 'sum(net)')], LATER)).report).toMatchObject({ added: [], updated: ['number/turnover'] })
  })

  test('the map may call an object otherwise than the find does: the number is the same', async () => {
    const taken = await start({ kind: 'object', content: { id: 'order', title: 'Order', source: table('public.orders', 'other') } })
    const finds = [{ kind: 'object' as const, content: { id: 'order', title: 'Order', source: table('shop.orders') } }, number('turnover', 'sum(total)')]
    const { map } = await merge(taken, finds)
    expect(map.entries.map(({ kind, content: { id, object } }) => [kind, id, object])).toEqual([['object', 'order', undefined], ['object', 'order-2', undefined], ['number', 'turnover', 'order-2']])
    expect((await merge(map, [finds[0]!, number('sales', 'sum(total)')], LATER)).report).toMatchObject({ added: [], updated: ['number/turnover'] })
  })

  test('one place twice with other words: the first counts, and the report says it', async () => {
    const { map, report } = await merge(EMPTY_MAP, [find('invoice'), find('invoice', { note: 'x' }), find('invoice')])
    expect(only(map).content['note']).toBeUndefined()
    expect(report.twice).toEqual(['invoice'])
  })

  test('an entry that a person took out stays out when it is found again, and the find is noted', async () => {
    const map = await start(find('invoice'))
    const removed = removeEntry(map, 'object', 'invoice', TOM, LATER)
    if (!removed.ok) throw new Error(removed.message)
    const again = await merge(removed.map, [find('invoice')], '2027-02-01T00:00:00Z')
    expect(again.map.entries).toEqual([])
    expect(again.map.removed).toMatchObject([{ id: 'invoice', by: TOM, foundAgain: { at: '2027-02-01T00:00:00Z', content: { title: 'invoice' } } }])
    expect(again.report).toMatchObject({ added: [], stayRemoved: ['object/invoice'] })
  })

  test('an id is not used again after its entry went, and a new title keeps the id', async () => {
    const map = await start(find('invoice'))
    const removed = removeEntry(map, 'object', 'invoice', TOM, LATER)
    if (!removed.ok) throw new Error(removed.message)
    expect(addEntry(removed.map, 'object', content('invoice'), TOM, LATER)).toMatchObject({ ok: false, code: 'id_was_used', message: '"invoice" was an object that somebody took out. Choose another id, so that old records stay clear.' })
    expect(addEntry(removed.map, 'rule', content('invoice'), TOM, LATER).ok).toBe(true)
    expect(addEntry(map, 'object', content('invoice'), TOM, LATER)).toMatchObject({ ok: false, code: 'id_is_taken' })
    expect(removeEntry(removed.map, 'object', 'invoice', TOM, LATER)).toMatchObject({ ok: false, code: 'not_there' })
    // Another table with the same name gets the next number.
    expect((await merge(removed.map, [find('invoice', {}, 'other')])).map.entries[0]!.content.id).toBe('invoice-2')
    const renamed = done(changeContent(only(map), { ...only(map).content, title: 'Bill' }, TOM, LATER))
    expect(renamed.content.id).toBe('invoice')
  })

  test('an id comes from every kind of title', () => {
    const ids = ['Kunden-Rechnung (EU)', 'Größe', 'invoiceLine', 'KUNNR', '客户', '🧾', 'con', 'constructor', 'Prénom', '  --  ', 'x'.repeat(300)].map((title) => idFrom(title, 'object'))
    expect(ids).toEqual(['kunden-rechnung-eu', 'groesse', 'invoice-line', 'kunnr', 'object', 'object', 'con-object', 'constructor-object', 'prenom', 'object', 'x'.repeat(59)])
    expect(['고객', 'Заказ клиента', 'Τιμολόγιο', 'キャンペーン'].map((title) => idFrom(title, 'object'))).toEqual(['gogaek', 'zakaz-klienta', 'timologio', 'kyanpen'])
    // another name says more than the sounds, and is taken for a title in other letters alone
    expect([['売上', 'net_sales'], ['매출', 'net_sales'], ['Umsatz', 'net_sales'], ['客户', '顧客']].map(([title, instead]) => idFrom(title!, 'number', instead))).toEqual(['net-sales', 'net-sales', 'umsatz', 'number'])
    expect(freeId('a', new Set(['a', 'a-2']))).toBe('a-3')
    expect(freeId('x'.repeat(64), new Set(['x'.repeat(64)]))).toBe(`${'x'.repeat(59)}-2`)
  })
})

test('an owner who left is found, by person and by role, and what they approved stays in use', async () => {
  const map: BusinessMap = { entries: [], removed: [] }
  const add = async (id: string, owner?: string) => map.entries.push(owner ? await approved({ kind: 'object', content: content(id, { owner }), state: 'draft', writtenBy: TOM, writtenAt: AT }, { kind: 'person', id: 'person:lena@acme.test', roles: ['role:finance-head'] }) : { kind: 'object', content: content(id, { owner }), state: 'draft', writtenBy: TOM, writtenAt: AT })
  await add('a', 'person:lena@acme.test'); await add('b', 'role:finance-head'); await add('c')
  expect(withoutOwner(map, { persons: new Set(['person:tom@acme.test']), roles: new Set(['role:finance-head']) }).map((entry) => entry.content.id)).toEqual(['a', 'c'])
  expect(map.entries[0]!.state).toBe('approved')
  // The new owner has to approve what they now stand for, and the old version stays in use until then.
  const given = done(changeContent(map.entries[0]!, { ...map.entries[0]!.content, owner: 'person:tom@acme.test' }, LENA, LATER))
  expect(given).toMatchObject({ state: 'draft', inUse: { approved: { by: 'person:lena@acme.test' } } })
  expect(await approve(given, { by: LENA, at: LATER, today: TODAY, seen: await entryDigest(given) })).toMatchObject({ code: 'not_the_owner' })
  expect((await approved(given, TOM)).approved?.by).toBe('person:tom@acme.test')
})
