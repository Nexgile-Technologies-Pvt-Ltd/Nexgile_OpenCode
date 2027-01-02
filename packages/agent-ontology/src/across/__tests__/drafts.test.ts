import { describe, expect, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { type MapThing } from '@nexgile/agent-spec/schema'
import { stringify } from 'yaml'
import { addEntry, changeContent, EMPTY_MAP, mergeDrafts, removeEntry, type Actor, type BusinessMap, type EntryContent, type MapEntry } from '../../entry/index.ts'
import type { EntryKind } from '../../kinds.ts'
import { draftsAcross, sayNotDrafted, withoutSources, type AcrossDrafts, type DraftedSource } from '../drafts.ts'
import { proposeThings, type Proposals } from '../propose.ts'
import { crm, erp, inCrm, inErp, table } from './tables.ts'
import { memorySource, type MemoryTable } from './worlds.ts'

const AT = '2027-01-01T09:00:00.000Z'
const LATER = '2027-01-02T09:00:00.000Z'
const program = { kind: 'program', name: 'across' } as const
const eddie = { kind: 'person', id: 'eddie' } as unknown as Actor
const inHelp = crm.map(({ number, name, city }, at) => ({ id: String(at + 1), ref: `c${number}`, client_name: name, town: city }))
const orders = Array.from({ length: 500 }, (_, at) => ({ order_no: String(1_000_100 + at * 3).padStart(10, '0'), total: String((at * 37) % 900) }))
const tickets = Array.from({ length: 700 }, (_, at) => ({ id: `T${at}`, client_id: String((at % crm.length) + 1), order_ref: `#${1_000_100 + ((at * 11) % 500) * 3}`, text: `ticket ${at * 37}` }))

/** A table of the CRM that names an account in each row. */
const ofAccount = (name: string) => table(name, crm.map(({ number }, at) => ({ id: `${name[3]}${at}`, account_no: `C-${String(number).padStart(6, '0')}`, note: `${at * 91}` })), { foreignKeys: [{ name: `${name}_account`, columns: ['account_no'], to: { schema: 'public', name: 'accounts' }, toColumns: ['account_no'] }] })
/** Three systems with one customer, and orders that the tickets of the support name. */
const SYSTEMS: readonly (readonly [name: string, connection: string, tables: readonly MemoryTable[]])[] = [
  ['CRM', 'crm', [table('accounts', inCrm(crm), { comment: 'Companies that buy from us.' }), ...['contacts', 'contracts'].map(ofAccount)]],
  ['ERP', 'erp', [table('KNA1', inErp(erp)), table('orders', orders)]],
  ['Support', 'support', [table('clients', inHelp), table('tickets', tickets, { foreignKeys: [{ name: 'of_client', columns: ['client_id'], to: { schema: 'public', name: 'clients' }, toColumns: ['id'] }] })]],
]
const sources: DraftedSource[] = SYSTEMS.map(([name, connection, tables]) => ({ name, connection, tables: tables.map((one) => one.table) }))
const proposals: Proposals = await proposeThings(SYSTEMS.map(([name, , tables]) => memorySource(name, tables)), { today: '2026-12-31' })
const draft = (map: BusinessMap = EMPTY_MAP, more: Partial<Proposals> = {}, at = AT): AcrossDrafts => draftsAcross({ ...proposals, ...more }, { sources, map, at })
const merged = async (map: BusinessMap, drafts: AcrossDrafts, at = AT) => await mergeDrafts(map, drafts.finds, program, at)
const contentOf = (map: BusinessMap, kind: EntryKind, id: string) => map.entries.find((entry) => entry.kind === kind && entry.content.id === id)!.content
const ids = ({ finds }: AcrossDrafts) => finds.map(({ kind, content }) => `${kind} ${content.id}`)
const pointsOf = ({ finds }: AcrossDrafts, kind: EntryKind) => finds.find((find) => find.kind === kind)!.open!

/** The map as the files of a package, as the check of packages reads them. */
function findingsIn(map: BusinessMap): string[] {
  const entry = { owner: 'role:sales-head', valid: { from: '2027-01-01', until: null }, state: 'draft' }
  const files = new Map<string, Uint8Array>()
  const put = (path: string, value: unknown) => files.set(path, new TextEncoder().encode(stringify(value)))
  put('agent-package.yaml', { format: 'nexgile.agents/v1', name: 'drafts', version: '1.0.0', title: 'Drafts', description: 'What was found in three systems.', owner: 'role:sales-head' })
  put('connections.yaml', { connections: Object.fromEntries(sources.map(({ connection, name }) => [connection, { kind: 'sql', title: name, access: 'itself' }])) })
  for (const { kind, content } of map.entries) put(`ontology/${kind}s/${content.id}.yaml`, { ...entry, ...content })
  return checkPackage(files, { only: 'error' }).findings.map(({ code, file, message }) => `${code} ${file} ${message}`)
}

describe('a thing that one system alone has', () => {
  test('is called as a model called its table in the language of the map, and keeps its id', async () => {
    const objects = draft().finds.filter(({ kind }) => kind === 'object')
    const called = async (method: 'model' | 'key', language?: string) => {
      const named = objects.map((find) => ({ ...find, content: { ...find.content, ...(find.content.id === 'order' && { title: 'Auftrag' }), source: { ...[find.content.source].flat()[0] as object, found_by: method === 'model' ? { method, model: 'm', prompt: 'drafting/3' } : { method } } } }))
      const { map } = await mergeDrafts(EMPTY_MAP, named as never, program, AT)
      const { finds } = draftsAcross(proposals, { sources, map, at: AT, ...(language && { language }) })
      const { content, open } = finds.find(({ kind, content: { in: parts } }) => kind === 'thing' && Object.keys(parts as object).join() === 'erp')!
      return [content.id, content.title, open![0]!.text, finds.some(({ kind, content: link }) => kind === 'link' && String(link.title).endsWith(`→ ${String(content.title)}`))]
    }
    const inGerman = await called('model', 'de')
    expect(inGerman).toEqual([inGerman[0], 'Auftrag', 'Is "Auftrag" a thing that other systems name too?', true])
    // the program knows the English word, and what it calls a table by itself is no better in another language
    for (const other of [await called('model'), await called('model', 'en-GB'), await called('key', 'de')]) expect(other).toEqual([inGerman[0], 'Order', 'Is "Order" a thing that other systems name too?', true])
  })
})

describe('proposals become drafts', () => {
  const drafts = draft()

  test('of the tables that are not in the map, of the things and of the links, and a package can hold them', async () => {
    expect(ids(drafts)).toEqual(['object account', 'object client', 'object kna1', 'object ticket', 'object order', 'thing customer', 'thing order-as-one', 'link ticket-order'])
    const { map, report } = await merged(EMPTY_MAP, drafts)
    expect([report.added.length, report.withoutSource, drafts.not]).toEqual([8, 0, []])
    expect(findingsIn(map)).toEqual([])
  })

  test('a table that questions may reach says nothing about rows and roles: for a company that is said at the source', () => {
    const asked = draftsAcross(proposals, { sources: sources.map((one) => ({ ...one, asks: true })), map: EMPTY_MAP, at: AT }).finds.filter(({ kind }) => kind === 'object')
    expect(asked.length).toBeGreaterThan(3)
    for (const { content, open = [] } of asked) expect([content.id, typeof content.questions, open.some(({ code }) => code === 'rows_of_roles')]).toEqual([content.id, 'object', false])
  })

  test('the thing says each key, each rule, who leads, and what its fields are called in each system', () => {
    const { in: parts, leading, source, title } = contentOf2(drafts, 'thing', 'customer') as unknown as MapThing
    expect(title).toBe('Customer')
    expect(Object.keys(parts).sort()).toEqual(['crm', 'erp', 'support'])
    expect(parts[leading!]).toBeDefined()
    expect(parts.crm).toMatchObject({ object: 'account', key: 'account_no', zeros: 'none' })
    expect(parts.erp).toMatchObject({ object: 'kna1', key: 'KUNNR', zeros: 'none' })
    expect(parts.support).toMatchObject({ object: 'client', key: 'ref' })
    // one name for each meaning, whoever leads
    const called = (name: string) => [parts.crm!.fields?.[name] ?? name, parts.erp!.fields?.[name] ?? name, parts.support!.fields?.[name] ?? name]
    expect(called('name')).toEqual(['name', 'NAME1', 'client_name'])
    expect(called('city')).toEqual(['city', 'ORT01', 'town'])
    expect((source as { ref: string; place: string; found_by: { method: string; share?: number } }[]).map(({ ref, place, found_by: { method, share } }) => [ref, place, method, share])).toEqual(
      expect.arrayContaining([['crm', 'public.accounts', 'match', leading === 'crm' ? undefined : expect.any(Number)], ['erp', 'public.KNA1', 'match', leading === 'erp' ? undefined : expect.any(Number)]]),
    )
  })

  test('what is closed in one system and open in another one is told to the person who approves, and only then', () => {
    const said = (access: Record<string, unknown>): string[] => {
      const open = draftsAcross(proposals, { sources: sources.map((one) => ({ ...one, asks: true })), map: EMPTY_MAP, at: AT }).finds
      const map = { ...EMPTY_MAP, entries: open.filter(({ kind }) => kind === 'object').map(({ kind, content }) => ({ kind, content: { ...content, fields: Object.fromEntries(Object.entries(content.fields as Record<string, object>).map(([name, field]) => [name, { ...field, personal: undefined, agents_may: ['show'], ...(access[`${content.id}.${name}`] as object) }])) }, state: 'draft', writtenBy: program })) } as unknown as BusinessMap
      return draftsAcross(proposals, { sources, map, at: LATER }).finds.find(({ kind, content }) => kind === 'thing' && content.id === 'customer')!.open!.flatMap(({ code, risk, text }) => (code === 'closed_in_one' ? [`${risk}: ${text}`] : []))
    }
    const closed = { personal: true, agents_may: 'never' }
    expect(said({ 'kna1.NAME1': closed })).toEqual(['middle: Agents may show "name (accounts of CRM)" and "client_name (clients of Support)", and the same is kept back from them as personal in another system: "NAME1 (KNA1 of ERP)". Close it in both, or open it in both when it is not about people.'])
    expect(said({ 'kna1.NAME1': closed, 'account.name': closed, 'client.town': closed })[0]!.match(/Agents may show [^.]+\./g)).toEqual([expect.stringMatching(/^Agents may show "client_name \(clients of Support\)", .*"NAME1 \(KNA1 of ERP\)"/), expect.stringMatching(/: "town \(clients of Support\)"\.$/)])
    // closed everywhere, closed nowhere, and closed for another reason than a person
    for (const access of [{}, { 'kna1.NAME1': closed, 'account.name': closed, 'client.client_name': closed }, { 'kna1.NAME1': { agents_may: 'never' } }]) expect(said(access)).toEqual([])
  })

  test('a link goes to the thing and says how its column becomes the common key', () => {
    expect(contentOf2(drafts, 'link', 'ticket-order')).toMatchObject({ title: 'Ticket → Order', from: { object: 'ticket', fields: ['order_ref'], key_rule: { strip: '#' } }, to: { thing: 'order-as-one' }, many: 'from' })
    // only the ERP has orders. The thing says what their common key is
    expect(contentOf2(drafts, 'thing', 'order-as-one').in).toEqual({ erp: { object: 'order', key: 'order_no', zeros: 'none' } })
  })

  test('beside each stands what was counted, what speaks against it and what only a person knows', () => {
    const points = pointsOf(drafts, 'thing')
    expect(points.filter(({ code }) => code === 'same_thing')).toHaveLength(2)
    for (const { reason } of points.filter(({ code }) => code === 'same_thing')) expect(reason).toMatch(/\d+% of the keys have a partner on the other side\. .*How sure: [01]\.\d\d\.$/)
    expect(points.find(({ code }) => code === 'leading_part')!.reason).toMatch(/ leads: /)
    expect(points.find(({ code }) => code === 'who_counts')!.text).toMatch(/^Which system is right when they say different things about "name", "city", and "customer_since"\?/)
    expect(pointsOf(drafts, 'link')[0]).toMatchObject({ kind: 'guess', code: 'guessed_link', text: 'Does order_ref in tickets of Support hold the number of "Order"?' })
  })

  test('each guess says how sure it is, how many keys met, and three keys that nobody has', () => {
    const [same, link] = [pointsOf(drafts, 'thing').filter(({ code }) => code === 'same_thing'), pointsOf(drafts, 'link')[0]!]
    for (const { evidence, reason, field } of [...same, link]) {
      expect([field, reason]).toEqual([field, expect.stringContaining(`How sure: ${evidence!.sure!.toFixed(2)}.`)])
      expect(evidence!.keys!.found / evidence!.keys!.of).toBeGreaterThan(0.5)
      expect(evidence!.examples).toHaveLength(3)
    }
    // the person decides about `ref` of the support, and the account beside it is the one that leads
    const support = same.find(({ field }) => field === 'in.support')!.evidence!.examples!
    const real = new Set(crm.map(({ number }) => String(number)))
    const thing = contentOf2(drafts, 'thing', 'customer') as unknown as MapThing
    const shapes = { crm: /^C-0*(\d+)$/, erp: /^0*(\d+)$/, support: /^c(\d+)$/ }
    for (const { here, there, common } of support) {
      expect([shapes.support.exec(here)?.[1], shapes[thing.leading as 'crm'].exec(there)?.[1]]).toEqual([common, common])
      expect(real.has(common)).toBe(false)
    }
    // a question that only a person can answer has nothing to count
    expect(pointsOf(drafts, 'thing').find(({ code }) => code === 'leading_part')!.evidence).toBeUndefined()
  })

  test('that only a part of a very large table was looked at is no doubt about it', () => {
    const link = proposals.links[0]!
    const about = (signs: typeof link.against) => pointsOf(draft(EMPTY_MAP, { links: [{ ...link, sure: 0.95, against: signs }] }), 'link').map(({ kind, code, risk }) => [kind, code, risk])
    const [part, few] = [{ sign: 'only_a_part', side: 'right' }, { sign: 'few_keys', keys: 12 }] as const
    expect(about([part])).toEqual([['guess', 'guessed_link', 'low'], ['warning', 'only_a_part', 'low']])
    expect(about([part, few])).toEqual([['guess', 'guessed_link', 'low'], ['warning', 'speaks_against', 'middle'], ['warning', 'only_a_part', 'low']])
  })

  test('nobody has approved them, and no row is in them', async () => {
    const { map } = await merged(EMPTY_MAP, drafts)
    expect(map.entries.map(({ state, approved }) => [state, approved])).toEqual(map.entries.map(() => ['draft', undefined]))
    const text = JSON.stringify([drafts, map])
    for (const { number, name } of crm) { expect(text).not.toContain(name); expect(text).not.toContain(String(number).padStart(6, '0')) }
    for (const { order_no: number } of orders) expect(text).not.toContain(number.slice(3))
  })

  test('a model gives the title and a sentence, and the id stays the one of the program', () => {
    const [thing, ...others] = proposals.things
    const said = { ...thing!, title: 'Kunde', parts: thing!.parts.map((part, index) => (index === 1 ? { ...part, said: { same: 'yes' as const, why: 'Both list the companies that buy.' } } : part)) }
    const own = draft(EMPTY_MAP, { things: [said, ...others], model: { model: 'small-1', prompt: 'across/1', questions: 1, usage: { input: 1, output: 1 }, silent: 0, why: null, thrown: { invented: 0, impossible: 0, unusable: 0 } } as unknown as Proposals['model'] })
    expect(contentOf2(own, 'thing', 'customer').title).toBe('Kunde')
    expect(pointsOf(own, 'thing')[0]!.reason).toEndWith('The model small-1 writes: Both list the companies that buy.')
  })

  test('a proposal with a warning is a high risk, with what speaks against it', async () => {
    const old = table('kunden_alt', inErp(erp.slice(0, 300), 'kunde').map(({ ERDAT: _, ...row }) => row), { comment: 'Alte Kunden' })
    const found = await proposeThings([memorySource('CRM', [table('accounts', inCrm(crm))]), memorySource('ERP', [old])], { today: '2026-12-31' })
    const own = draftsAcross(found, { sources: [sources[0]!, { name: 'ERP', connection: 'erp', tables: [old.table] }], map: EMPTY_MAP, at: AT })
    const points = pointsOf(own, 'thing')
    expect(points.find(({ code }) => code === 'same_thing')!.risk).toBe('high')
    expect(points.find(({ code }) => code === 'speaks_against')).toMatchObject({ kind: 'warning', risk: 'high', text: expect.stringContaining('The name of kunden_alt of ERP says "alt".') })
  })
})
const contentOf2 = ({ finds }: AcrossDrafts, kind: EntryKind, id: string): EntryContent => finds.find((find) => find.kind === kind && find.content.id === id)!.content as EntryContent

describe('the map that is there', () => {
  test('the same proposals again are no news, also when a model calls the thing otherwise this time', async () => {
    const first = (await merged(EMPTY_MAP, draft())).map
    const again = draft(first, { things: proposals.things.map((thing) => ({ ...thing, title: 'Companies' })) }, LATER)
    // the objects are there, so only the things and the link are said again
    expect(ids(again)).toEqual(['thing customer', 'thing order-as-one', 'link ticket-order'].filter((one) => one !== 'thing order-as-one'))
    const { map, report } = await merged(first, again, LATER)
    expect([report.added, report.updated, report.proposed, report.unchanged.length]).toEqual([[], [], [], 2])
    expect(contentOf(map, 'thing', 'customer').title).toBe('Customer')
  })

  test('what a person changed stays, and the same find again is no proposal beside it', async () => {
    const first = (await merged(EMPTY_MAP, draft())).map
    const entries = first.entries.map((entry) => (entry.kind === 'thing' && entry.content.id === 'customer' ? changedBy(entry, { ...entry.content, title: 'Kunde', leads: { name: 'crm' } }) : entry))
    const { map, report } = await merged({ ...first, entries }, draft({ ...first, entries }, {}, LATER), LATER)
    expect(report.proposed).toEqual([])
    expect(contentOf(map, 'thing', 'customer')).toMatchObject({ title: 'Kunde', leads: { name: 'crm' } })
  })

  test('the object of a table that is in the map is used, with the names that a person gave to its fields', async () => {
    const own: EntryContent = {
      id: 'firm', title: 'Firm', table: 'accounts', key: ['number'], fields: { number: { type: 'string', column: 'account_no' }, called: { type: 'string', column: 'name' }, city: { type: 'string' } },
      source: { kind: 'database', ref: 'crm', place: 'accounts' },
    }
    const map = added(EMPTY_MAP, 'object', own)
    const drafts = draft(map)
    expect(ids(drafts)).not.toContain('object account')
    const { in: parts } = contentOf2(drafts, 'thing', 'customer') as unknown as MapThing
    expect(parts.crm).toMatchObject({ object: 'firm', key: 'number' })
    // the word of the person is the word of the thing, because this part leads
    expect([parts.crm!.fields, parts.erp!.fields?.called, parts.support!.fields?.called]).toEqual([undefined, 'NAME1', 'client_name'])
    expect(findingsIn((await merged(map, drafts)).map)).toEqual([])
  })

  test('an id that the map has for something else is not taken, and nothing leads to the wrong one', async () => {
    const map = added(added(EMPTY_MAP, 'object', { id: 'account', title: 'Bank account', table: 'ledger.accounts', key: ['id'], fields: { id: { type: 'string' } }, source: { kind: 'database', ref: 'books', place: 'ledger.accounts' } }), 'thing', {
      id: 'customer', title: 'Customer of the bank', in: { books: { object: 'account', key: 'id' } }, source: { kind: 'person', ref: 'Eddie' },
    })
    const { map: next } = await merged(map, draft(map))
    expect((contentOf(next, 'thing', 'customer') as unknown as MapThing).in).toEqual({ books: { object: 'account', key: 'id' } })
    const own = next.entries.find(({ kind, content: { id, title } }) => kind === 'thing' && id !== 'customer' && title === 'Customer')!.content as unknown as MapThing
    expect(own.in.crm!.object).toBe('crm-account')
  })

  test('a field of the key that the object of the map does not have is said, and the other systems go on', () => {
    const map = added(EMPTY_MAP, 'object', { id: 'client', title: 'Client', table: 'public.clients', key: ['id'], fields: { id: { type: 'string' } }, source: { kind: 'database', ref: 'support', place: 'public.clients' } })
    const { finds, not } = draft(map)
    expect(Object.keys((contentOf2({ finds, not }, 'thing', 'customer') as unknown as MapThing).in).sort()).toEqual(['crm', 'erp'])
    expect(not.map(sayNotDrafted)).toEqual(['clients of Support: The map has an object for this table without a field for its number. Add the field, and look again.'])
  })

  test('a table, a thing or a link that a person took out does not come back', async () => {
    const first = (await merged(EMPTY_MAP, draft())).map
    const without = (map: BusinessMap, kind: EntryKind, id: string) => { const gone = removeEntry(map, kind, id, eddie, AT); if (!gone.ok) throw new Error(gone.message); return gone.map }
    const noTable = without(without(without(without(first, 'link', 'ticket-order'), 'thing', 'order-as-one'), 'thing', 'customer'), 'object', 'client')
    const drafts = draft(noTable, {}, LATER)
    expect(ids(drafts)).toEqual([])
    expect(drafts.not.map(({ why }) => why)).toEqual(['taken_out', 'taken_out', 'taken_out'])
    const { map } = await merged(noTable, drafts, LATER)
    expect(map.entries.map(({ content }) => content.id).sort()).toEqual(['account', 'kna1', 'order', 'ticket'])
  })
})

describe('a thing that a person wrote', () => {
  const objects = draft().finds.filter(({ kind }) => kind === 'object').reduce((map, { content }) => added(map, 'object', content as EntryContent), EMPTY_MAP)
  const parts = (contentOf2(draft(), 'thing', 'customer') as unknown as MapThing).in
  const written = (more: Partial<MapThing>): BusinessMap => added(objects, 'thing', { id: 'buyer', title: 'Buyer', leading: 'crm', source: { kind: 'person', ref: 'The head of sales' }, ...more } as unknown as EntryContent)

  test('gets the system that it does not have yet as a proposal beside it, in its own words', async () => {
    const map = written({ in: { crm: { ...parts.crm!, fields: { label: 'name' } }, erp: { ...parts.erp!, fields: { label: 'NAME1' } } }, leads: { label: 'crm' } })
    const drafts = draft(map)
    expect(ids(drafts)).toEqual(['thing buyer', 'thing order-as-one', 'link ticket-order'])
    const { map: next, report } = await merged(map, drafts)
    expect(report.proposed).toEqual(['thing/buyer'])
    const [proposal] = next.entries.find(({ content }) => content.id === 'buyer')!.proposals!
    expect(proposal!.content).toMatchObject({ title: 'Buyer', leads: { label: 'crm' }, leading: 'crm', in: { crm: { object: 'account' }, support: { object: 'client', key: 'ref', fields: { label: 'client_name' } } } })
    expect(proposal!.open!.map(({ field }) => field)).toContain('in.support')
    expect(contentOf(next, 'thing', 'buyer').in).toEqual(map.entries.at(-1)!.content.in)
  })

  test('that has all of it is left as it is, and links lead to it', () => {
    const { finds, not } = draft(written({ in: parts }))
    expect(ids({ finds, not })).toEqual(['thing order-as-one', 'link ticket-order'])
    expect(not.map(sayNotDrafted)).toEqual(['accounts of CRM, clients of Support, and KNA1 of ERP: The map has them already as "buyer".'])
  })

  test('has one key for each system, and a link goes by that of its own one', () => {
    const [{ parts: [lead] }, [link]] = [proposals.things.find(({ name }) => name === 'customer')!, proposals.links]
    const to = (columns: readonly string[]) => ({ source: lead!.source, table: lead!.table, columns: [...columns], rule: lead!.rule })
    // the map has only the part of the ERP, whose key is written in another way
    const drafted = (columns: readonly string[]) => draft(written({ in: { erp: parts.erp! }, leading: 'erp' }), { links: [{ ...link!, to: to(columns) }] })
    expect(drafted(lead!.key).finds.find(({ kind }) => kind === 'link')!.content.to).toEqual({ thing: 'buyer' })
    // a name fits too, and no number of a customer would be found by it
    const { finds, not } = drafted(['name'])
    expect(finds.filter(({ kind }) => kind === 'link')).toEqual([])
    expect(not).toContainEqual({ why: 'other_rule', tables: ['accounts of CRM'], things: ['buyer'] })
  })

  test('with another rule is not touched, because nobody tried whether the two rules meet', () => {
    const { not } = draft(written({ in: { crm: { object: 'account', key: 'account_no', capitals: true } } }))
    expect(not).toEqual([{ why: 'other_rule', tables: expect.any(Array), things: ['buyer'] }])
  })

  test('two things that the proposal would make one are said', () => {
    const map = added(written({ in: { crm: parts.crm! } }), 'thing', { id: 'debtor', title: 'Debtor', in: { erp: parts.erp! }, source: { kind: 'person', ref: 'Accounts' } } as unknown as EntryContent)
    const { finds, not } = draft(map)
    expect(finds.filter(({ kind, content }) => kind === 'thing' && content.id !== 'order-as-one')).toEqual([])
    expect(not.map(({ why, things }) => [why, things])).toEqual([['two_things', ['buyer', 'debtor']]])
  })
})

function added(map: BusinessMap, kind: EntryKind, content: EntryContent): BusinessMap {
  const next = addEntry(map, kind, content, eddie, AT)
  if (!next.ok) throw new Error(next.message)
  return next.map
}
function changedBy(entry: MapEntry, content: EntryContent): MapEntry {
  const next = changeContent(entry, content, eddie, AT)
  if (!next.ok) throw new Error(next.message)
  return next.entry
}

describe('a source that a person may not ask any more', () => {
  const left = (...gone: string[]) => withoutSources(proposals, new Set(gone))
  const partsOf = ({ things }: Pick<Proposals, 'things'>) => things.map(({ parts }) => parts.map(({ source }) => source))

  test('goes with all that is known of it: a part, a column of a field, a link', () => {
    expect([partsOf(proposals), proposals.links.length]).toEqual([[['CRM', 'Support', 'ERP']], 1])
    expect(partsOf(left('Support'))).toEqual([['CRM', 'ERP']])
    expect(left('Support').links).toEqual([])
    expect(JSON.stringify(left('Support').things.map(({ parts, ...rest }) => rest))).not.toContain('Support')
    expect(left()).toEqual({ ...proposals })
  })

  test('takes the thing along when it led it, or when only one part is left', () => {
    expect(partsOf(left('CRM'))).toEqual([])
    expect(partsOf(left('ERP', 'Support'))).toEqual([])
  })
})
