/** "For the country, the ERP is right": which system counts for a field of a thing (#2428). A model proposes it, and only what a sentence names is taken. */
import { describe, expect, test } from 'bun:test'
import { MapThingSchema } from '@nexgile/agent-spec/schema'
import { addToEntry, type EntryContent, type MapEntry } from '../../entry/index.ts'
import { leadsAdded, leadsQuestion, type LeadSentence, type PaperOrigin, readLeads } from '../index.ts'

const AT = '2027-01-01T10:00:00.000Z'
const MAP_SOURCE = { kind: 'database', ref: 'crm', place: 'crm.accounts', read_at: AT }
const object = (id: string, fields: Record<string, string>) => ({ kind: 'object', content: { id, title: id, fields: Object.fromEntries(Object.entries(fields).map(([name, title]) => [name, { type: 'string', title, agents_may: ['show'] }])) } as unknown as EntryContent })
const thing = (more: object = {}) => ({
  kind: 'thing', content: {
    id: 'customer', title: 'Customer', leading: 'crm', source: MAP_SOURCE, owner: 'role:head', valid: { from: '2027-01-01', until: null },
    in: { crm: { object: 'account', key: 'account_no' }, erp: { object: 'kna1', key: 'KUNNR', fields: { country: 'LAND1', name: 'NAME1', credit: 'KLIMK' } } }, ...more,
  } as unknown as EntryContent,
})
const OBJECTS = [object('account', { account_no: 'Account number', name: 'Name', country: 'Country', branch: 'Branch' }), object('kna1', { KUNNR: 'Customer number', NAME1: 'Name 1', LAND1: 'Country key', KLIMK: 'Credit limit' })]
const NAMES: Record<string, string> = { crm: 'CRM of sales', erp: 'ERP production' }
const nameOf = (connection: string) => NAMES[connection] ?? null
const sentence = (text: string, paper = 0): LeadSentence => ({ paper, sentence: { text, from: 0, to: text.length, place: 'Who says what' } })
const NAME = 'For the name, the region, the branch and the mark of a key account, the CRM is right.'
const COUNTRY = 'For the country and the credit limit, the ERP is right, because the invoices go there.'
const PAPERS: PaperOrigin[] = [{ ref: 'handbook.md', digest: `sha256:${'1'.repeat(64)}`, inCharge: null, model: 'small' }, { ref: 'old.md', digest: `sha256:${'2'.repeat(64)}`, inCharge: null, model: 'small' }]
const ask = (sentences = [sentence(NAME), sentence(COUNTRY)], own = thing()) => leadsQuestion([...OBJECTS, own], sentences, nameOf)
const BY = { kind: 'program', name: 'agent' } as const
const draft = (content = thing().content): MapEntry => ({ kind: 'thing', content, state: 'draft', revision: 1, writtenBy: BY, writtenAt: AT, open: [{ kind: 'guess', code: 'same', text: 'Before', risk: 'low' }] } as unknown as MapEntry)
const said = (...leads: Array<[sentence: number, field: string, system: string]>) => ({ leads: leads.map(([at, field, system]) => ({ sentence: at, thing: 'customer', field, system })) })

describe('which system is right for a field', () => {
  test('a sentence says it for the fields that several systems have, and it stands at the thing with the sentence', async () => {
    const asked = ask()!
    expect(asked.request.text).toContain('customer ("Customer") in the systems "CRM of sales", "ERP production". Fields: name (Name, Name 1); country (Country, Country key)')
    const leads = readLeads(said([1, 'name', 'CRM of sales'], [2, 'country', 'erp']), asked)
    // the CRM leads, so that it counts for the name is no news
    expect(leads.map(({ field, part, isDisputed }) => [field, part, isDisputed])).toEqual([['country', 'erp', false]])
    const { entry, how } = await addToEntry(draft(), leadsAdded(leads, PAPERS, AT), BY, AT)
    expect(how).toBe('updated')
    expect(entry.content).toMatchObject({ leads: { country: 'erp' }, source: [MAP_SOURCE, { kind: 'document', ref: 'handbook.md', quote: COUNTRY, found_by: { prompt: 'leads/1' } }] })
    expect(MapThingSchema.safeParse({ ...entry.content, state: 'draft' }).error).toBeUndefined()
    expect(entry.open).toMatchObject([{ code: 'same' }, { code: 'guessed_leads', risk: 'middle', text: '"ERP production" counts for "country". Is that so?' }])
    expect((await addToEntry(entry, leadsAdded(leads, PAPERS, AT), BY, AT)).how).toBe('unchanged')
  })
  test('a thing that somebody approved gets a proposal, once, and what they decided stays', async () => {
    const own = { ...draft(thing({ leads: { name: 'erp' } }).content), state: 'approved' } as MapEntry
    const leads = readLeads(said([1, 'country', 'erp']), ask([sentence(COUNTRY)], { kind: 'thing', content: own.content })!)
    const added = leadsAdded([...leads, { ...leads[0]!, field: 'name', part: 'crm' }, { ...leads[0]!, field: 'branch', part: 'shop' }], PAPERS, AT)
    const { entry, how } = await addToEntry(own, added, BY, AT)
    expect(how).toBe('proposed')
    expect(entry.content).toEqual(own.content)
    expect(entry.proposals).toMatchObject([{ content: { leads: { name: 'erp', country: 'erp' } }, open: [{ code: 'guessed_leads' }] }])
    const { proposals: _turnedDown, ...left } = entry
    expect((await addToEntry(left, added, BY, AT)).how).toBe('unchanged')
  })
  test('a sentence that stands there already, without what it says, is not written twice', async () => {
    const added = leadsAdded(readLeads(said([2, 'country', 'erp']), ask()!), PAPERS, AT)
    const own = draft({ ...thing().content, source: [MAP_SOURCE, ...added.sources] } as EntryContent)
    const { entry } = await addToEntry(own, added, BY, AT)
    expect(entry.content).toMatchObject({ leads: { country: 'erp' } })
    expect(entry.content.source).toHaveLength(2)
  })
  test('a model that takes the title for the name is understood', () => {
    expect(readLeads({ leads: [{ sentence: 2, thing: 'Customer', field: 'Country key', system: 'erp production' }] }, ask()!)).toMatchObject([{ thing: 'customer', field: 'country', part: 'erp' }])
  })
  test('nobody is asked when no sentence names a field and a system, when only one system has the field, and when a person decided it', () => {
    expect(ask([sentence('A customer is a company that has bought from us.'), sentence('The CRM is open from six to ten.'), sentence('The country stands on the invoice.')])).toBeNull()
    expect(ask([sentence('For the branch, the CRM is right.')])).toBeNull()
    expect(ask([sentence(COUNTRY)], thing({ leads: { country: 'crm', name: 'crm' } }))).toBeNull()
    expect(ask([sentence(COUNTRY)], thing({ in: { crm: { object: 'account', key: 'account_no' } } }))).toBeNull()
    // a word that both systems have in their names says nothing about which one is meant
    expect(leadsQuestion([...OBJECTS, thing()], [sentence('For the country, SAP is right.')], (connection) => `SAP ${connection === 'crm' ? 'Cloud' : 'Finance'}`)).toBeNull()
  })
  test.each<[string, unknown]>([
    ['a field that the sentence does not name', said([2, 'name', 'ERP production'])],
    ['a system that the sentence does not name', said([2, 'country', 'CRM of sales'])],
    ['a field that only one of them has', said([2, 'credit', 'ERP production'])],
    ['a system that is none', said([2, 'country', 'The warehouse'])],
    ['a sentence that was not there', said([7, 'country', 'ERP production'])],
    ['another thing', { leads: [{ sentence: 2, thing: 'order', field: 'country', system: 'ERP production' }] }],
    ['no list', { leads: 'all of them' }],
    ['what is no answer', { leads: [null, 3, 'x', {}] }],
  ])('a model that says %s brings nothing', (_, json) => {
    expect(readLeads(json as Record<string, unknown>, ask()!)).toEqual([])
  })
  test('of two documents that do not agree the newer one comes first, and a person is told', () => {
    const asked = ask([sentence(COUNTRY), sentence('The country in the CRM is the right one.', 1)])!
    const leads = readLeads(said([2, 'country', 'CRM of sales'], [1, 'country', 'ERP production']), asked)
    expect(leads.map(({ part, isDisputed }) => [part, isDisputed])).toEqual([['erp', true]])
    expect(leadsAdded(leads, PAPERS, AT).leads!.open).toMatchObject({ risk: 'high' })
  })
})
