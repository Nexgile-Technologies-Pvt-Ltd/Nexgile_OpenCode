/** Which system leads for a field, without a browser (ONE-5): what the card says to whom, what a decision writes, and the file with the records. In the browser: apps/web/e2e/company-map-leads.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MAP_NO_FIELDS, MapThingField, MapThingFields } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapWords } from '../../../studio/ontology/map-text'
import { COMPANY_WORDS } from '../../words'
import { LeadingCard } from '../LeadingFields'
import { choiceNow, fileName, fileOf, leadIn, noListWords, reasonWords, shownFields, withLead } from '../leads-words'
import { loadAhead } from '../../tabs'
import { forgetFields, type LeadingState, type LeadsClient, readAgainIn, readAhead, takeAhead } from '../use-leading'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /companyMap\.|studio\.|\{\{|\}\}|undefined|null|\[object|NaN/

const numbers = (differ: number, more: object = {}) => ({ compared: 11_870, differ, spelling: 0, apart: 0, empty: 0, ...more })
const field = (over: object): MapThingField => MapThingField.parse({ field: 'name', title: 'Name', parts: ['crm', 'erp'], state: 'decided', numbers: numbers(214), proposal: null, ...over })
const FIELDS = [
  field({}),
  field({ field: 'country', title: 'Country', parts: ['erp', 'crm'], numbers: numbers(12, { spelling: 50, apart: 3, empty: 25 }) }),
  field({ field: 'credit', title: 'Credit limit', parts: ['erp'], state: 'only', numbers: null }),
  field({ field: 'in_charge', title: 'Person in charge', state: 'open', numbers: numbers(1_032), proposal: { part: 'erp', reason: { why: 'newer', times: 70, of: 100 }, but: null } }),
]
const view = (over: object = {}): MapThingFields => MapThingFields.parse({
  entryId: 'customer', counts: true, systems: [{ part: 'crm', name: 'CRM' }, { part: 'erp', name: 'ERP' }], fields: FIELDS, counted: { at: '2027-01-01T09:00:00.000Z', things: 11_870, part: null }, isCounting: false, why: null, responsible: 'Olivia Owner',
  may: { decide: true, count: true, list: true }, ...over,
})
const never = async () => { throw new Error('not in this test') }
const stateOf = (fields: MapThingFields | null, more: Partial<LeadingState> = {}): LeadingState => ({ fields, error: null, isReading: false, isAsking: false, refused: null, read: never, count: never, differences: never, ...more })
const card = (fields: MapThingFields | null, more?: Partial<LeadingState>) => html(<LeadingCard entry={{ id: 'customer', revision: 1, state: 'approved', content: {} }} orgId="o" state={stateOf(fields, more)} busy={false} mayApprove={false} onDecide={async () => true} />)
/** The row of a field. */
const row = (markup: string, name: string) => textOf(new RegExp(`<tr[^>]*data-leading-field="${name}".*?</tr>`).exec(markup)![0])

describe('the card', () => {
  test('each field says which system leads, in how many records they differ, and what an answer does', () => {
    const markup = card(view())
    expect(row(markup, 'name')).toMatch(/Name .*CRM .*214 of 11,870 .*CRM counts, the other one is named/)
    expect(row(markup, 'country')).toMatch(/Country .*ERP .*12 of 11,870 50 only in spelling 3 in two currencies or units 25 have none in ERP .*ERP counts/)
    expect(row(markup, 'credit')).toMatch(/Credit limit .*ERP, only there/)
    expect(row(markup, 'in_charge')).toMatch(/Person in charge .*nobody decided .*1,032 of 11,870 .*an answer says both .*Decide .*See the records/)
    expect(textOf(markup)).toMatch(/in 11,870 records\. Olivia Owner is responsible for this thing\./)
    expect(textOf(markup)).not.toMatch(RAW)
    // each button says for which field it is
    expect(markup).toContain('aria-label="Decide: Person in charge"')
    expect(markup).toContain('aria-label="Change: Name"')
  })
  test('one record is one record', () => {
    const [name] = FIELDS
    const numbers = { ...name!.numbers!, compared: 1, differ: 1, empty: 1 }
    const markup = card(view({ fields: [{ ...name!, numbers }], counted: { at: '2027-01-01T09:00:00.000Z', things: 1, part: null } }))
    expect(row(markup, 'name')).toContain('1 has none in CRM')
    expect(textOf(markup)).toMatch(/in 1 record\./)
  })
  test('whoever may only read gets no button, and somebody who is not told a number no promise of one', () => {
    const markup = card(view({ may: { decide: false, count: false, list: false }, counted: null, fields: FIELDS.map((one) => ({ ...one, numbers: null, proposal: null })) }))
    expect(markup).not.toContain('<button')
    expect(textOf(markup)).not.toMatch(/\d of \d/)
  })
  test('three systems are not "both", and where another system counts the page only says whose value is here', () => {
    const three = view({ systems: [{ part: 'crm', name: 'CRM' }, { part: 'erp', name: 'ERP' }, { part: 'shop', name: 'Shop' }], fields: [field({ parts: ['crm', 'erp', 'shop'] }), field({ field: 'in_charge', state: 'open', parts: ['crm', 'erp', 'shop'] }), field({ field: 'country', state: 'elsewhere', parts: ['crm', 'shop'], numbers: null })] })
    const markup = card(three)
    expect(row(markup, 'name')).toContain('CRM counts, the others are named')
    expect(row(markup, 'in_charge')).toContain('an answer says all of them')
    expect(row(markup, 'country')).toMatch(/CRM, for you/)
    expect(row(markup, 'country')).not.toContain('Change')
  })
  test('what somebody has written and nobody approved stands beside what counts', () => {
    expect(row(card(view({ fields: [field({ waits: 'erp' })] })), 'name')).toContain('ERP is written, and counts as soon as somebody approves it.')
    expect(row(card(view({ fields: [field({ waits: null })] })), 'name')).toContain('“Nobody yet” is written')
  })
  test('while somebody counts, before anybody has, without an approved thing, and each reason why there are no new numbers', () => {
    expect(textOf(card(view({ isCounting: true })))).toContain('The numbers of before stay until then.')
    expect(textOf(card(view({ isCounting: true, counted: null })))).toContain('The records are being counted.')
    expect(textOf(card(view({ counted: null })))).toContain('Nobody has counted yet.')
    expect(textOf(card(view({ counts: false, counted: null })))).toContain('as soon as somebody has approved this thing')
    expect(textOf(card(view({ counted: { at: '2027-01-01T09:00:00.000Z', things: 20_000, part: 20_000 } })))).toContain('in the first 20,000 records, because there are very many.')
    const said = MAP_NO_FIELDS.map((why) => textOf(card(view({ why }))))
    for (const one of said) expect(one).not.toMatch(RAW)
    expect(new Set(said).size).toBe(MAP_NO_FIELDS.length)
  })
  test('reading, one that failed, and a thing that lies in one system', () => {
    expect(card(null)).toContain('aria-busy="true"')
    expect(textOf(card(null, { error: new Error('gone') }))).toContain('Try again')
    expect(card(view({ systems: [{ part: 'crm', name: 'CRM' }] }))).toBe('')
    expect(card(view({ fields: [] }))).toBe('')
  })
  test('a name that somebody typed is shown as it is', () => {
    expect(card(view({ fields: [field({ title: '<b>"Größe" & 🚚</b>' })] }))).toContain('&lt;b&gt;&quot;Größe&quot; &amp; 🚚&lt;/b&gt;')
  })
  test('of the fields that one system alone has the first three stand there, and with a press all of them', () => {
    const only = Array.from({ length: 5 }, (_, at) => field({ field: `o${at}`, title: `Only ${at}`, state: 'only', parts: ['erp'], numbers: null }))
    const all = [...only, FIELDS[0]!]
    expect(shownFields(all, false).map((one) => one.field)).toEqual(['o0', 'o1', 'o2', 'name'])
    expect(shownFields(all, true)).toHaveLength(6)
    expect(textOf(card(view({ fields: all })))).toContain('Show 2 more that only one system has')
  })
})

describe('a decision', () => {
  test('changes this field of the entry and nothing else', () => {
    const content = { title: 'Customer', in: { crm: {}, erp: {} }, leads: { name: 'crm' } }
    expect(withLead(content, 'country', 'erp')).toEqual({ ...content, leads: { name: 'crm', country: 'erp' } })
    expect(withLead(content, 'name', 'erp')).toEqual({ ...content, leads: { name: 'erp' } })
    // the last one goes, and with it an empty group, which would be a change that nobody made
    expect(withLead(content, 'name', null)).toEqual({ title: 'Customer', in: { crm: {}, erp: {} } })
    expect(content.leads).toEqual({ name: 'crm' })
    expect([leadIn(content, 'name'), leadIn(content, 'toString'), leadIn({}, 'name')]).toEqual(['crm', null, null])
  })
  test('the reasons of a proposal, without a share that is not true', () => {
    expect(reasonWords(t, { why: 'fuller', share: 0.9999, other: 0.5 })).toBe('It has a value in 99% of its records, and the next one in 50%.')
    expect(reasonWords(t, { why: 'fuller', share: 1, other: 0 })).toContain('100%')
    expect(reasonWords(t, { why: 'newer', times: 1_200, of: 2_000 })).toBe('Of 2,000 records that differ, 1,200 were changed here last.')
    expect(reasonWords(t, { why: 'entered' })).toBe('The records of this thing come from here.')
  })
})

describe('what is chosen in the dialog', () => {
  const at = (now: string | null, opened: string | null = null) => ({ opened, now, proposed: 'crm', parts: ['crm', 'erp'] })
  test('what was decided, or else what the program proposes, or what this person chose before', () => {
    expect(choiceNow(null, at('erp', 'erp'))).toEqual({ chosen: 'erp', from: 'erp', isOther: false })
    expect(choiceNow(null, at(null))).toEqual({ chosen: 'crm', from: null, isOther: false })
    expect(choiceNow({ part: null, from: 'erp' }, at('erp', 'erp'))).toEqual({ chosen: null, from: 'erp', isOther: false })
    // a system that the thing does not have any more
    expect(choiceNow({ part: 'shop', from: 'erp' }, at('crm', 'crm'))).toEqual({ chosen: 'crm', from: 'crm', isOther: false })
  })
  test('somebody else decides meanwhile: it is known, also after the page was loaded again, and the own choice stays', () => {
    expect(choiceNow({ part: 'erp', from: null }, at('crm'))).toEqual({ chosen: 'erp', from: null, isOther: true })
    expect(choiceNow({ part: 'erp', from: null }, at('crm', 'crm'))).toEqual({ chosen: 'erp', from: null, isOther: true })
    expect(choiceNow({ part: 'erp', from: 'crm' }, at(null, 'crm'))).toEqual({ chosen: 'erp', from: 'crm', isOther: true })
    // whoever has chosen nothing yet has theirs before them
    expect(choiceNow(null, at('erp'))).toEqual({ chosen: 'erp', from: null, isOther: true })
  })
})

test('why there is no list: the sentence of the source is enough, and a limit also says what somebody can do', () => {
  const said = '"ERP" gave no answer. The database did not answer.'
  for (const reason of ['away', 'failed', 'nothing'] as const) expect(noListWords(t, { reason, said })).toBe(said)
  expect(noListWords(t, { reason: 'limit', said: 'It gives 100 rows.' })).toBe('It takes more than a source gives now. Try it again later, or look at its limits under Sources. It gives 100 rows.')
  const ours = MAP_NO_FIELDS.map((reason) => noListWords(t, { reason, said: null }))
  for (const one of ours) expect(one).not.toMatch(RAW)
  expect(new Set(ours).size).toBe(MAP_NO_FIELDS.length)
})

describe('the file', () => {
  const list = {
    parts: [{ part: 'crm', name: 'CRM' }, { part: 'erp', name: 'ERP; old' }], leads: 'erp',
    items: [
      { key: ['C-1', '2'], label: 'Lind "AG"', is: 'different' as const, values: ['=HYPERLINK("http://x.test")', '-12.50'], newest: 'erp' },
      { key: ['C-2'], label: null, is: 'different' as const, values: [null, "O'Hara\nsecond line"], newest: null },
    ],
  }
  test('a formula is a text in it, a negative amount a number, and no value is an empty cell', () => {
    expect(fileOf(t, list, 'comma')).toBe([
      '\uFEFFKey,Name,CRM,ERP; old (counts),Changed last in', `C-1 · 2,"Lind ""AG""","'=HYPERLINK(""http://x.test"")",-12.50,ERP; old`, `C-2,,,"O'Hara\nsecond line",`, '',
    ].join('\r\n'))
  })
  test('columns in which nobody has anything are left out, and the semicolon of a German Excel is taken', () => {
    expect(fileOf(t, { ...list, items: [list.items[1]!] }, 'semicolon')).toBe(`\uFEFFKey;CRM;"ERP; old (counts)"\r\nC-2;;"O'Hara\nsecond line"\r\n`)
  })
  test('its name is one that every system takes', () => {
    expect(fileName(t, 'Name')).toBe('Name that differs.csv')
    expect(fileName(t, '../a:b*"<c>|?\u202e')).toBe('.. a b c that differs.csv')
    expect([...fileName(t, '🚚'.repeat(200))].length).toBeLessThanOrEqual(84)
  })
})

test('the fields are read again soon while somebody counts, and later when it takes long', () => {
  expect(readAgainIn(null, 0)).toBeNull()
  expect(readAgainIn({ isCounting: false }, 3)).toBeNull()
  expect(readAgainIn({ isCounting: true }, 1)).toBe(2_000)
  expect(readAgainIn({ isCounting: true }, 10)).toBe(20_000)
})

describe('a link to a thing', () => {
  const clientOf = (answer: () => Promise<unknown>) => {
    const asked: unknown[] = []
    return { asked, client: { call: (name: string, { params }: { params: unknown }) => { asked.push([name, params]); return answer() } } as unknown as LeadsClient }
  }
  const NOW = Date.parse('2027-01-01T12:00:00Z')

  test('its fields are asked for once, together with the entry, and the card takes that answer', async () => {
    const { asked, client } = clientOf(async () => view())
    readAhead(client, 'o', 'customer', NOW)
    expect(asked).toEqual([['companyMap.leads.get', { orgId: 'o', entryId: 'customer' }]])
    expect((await takeAhead('o', 'customer', NOW + 200)!).entryId).toBe('customer')
    // whoever reads them again asks the service
    expect(takeAhead('o', 'customer', NOW + 300)).toBeNull()
  })
  test('no answer of another thing, of another organisation or from a while ago', () => {
    const { client } = clientOf(async () => view())
    readAhead(client, 'o', 'customer', NOW)
    expect(takeAhead('o', 'order', NOW + 10)).toBeNull()
    readAhead(client, 'o', 'customer', NOW)
    expect(takeAhead('other', 'customer', NOW + 10)).toBeNull()
    readAhead(client, 'o', 'customer', NOW)
    expect(takeAhead('o', 'customer', NOW + 10_000)).toBeNull()
    readAhead(client, 'o', 'customer', NOW)
    readAhead(client, 'o', 'order', NOW)
    expect(takeAhead('o', 'customer', NOW + 10)).toBeNull()
  })
  test('the address asks for them before the page does, and the page does not ask again, unless it is a while ago or something changed', () => {
    const { asked, client } = clientOf(async () => view())
    forgetFields()
    readAhead(client, 'o', 'customer', NOW)
    readAhead(client, 'o', 'customer', NOW + 9_999)
    expect(asked).toHaveLength(1)
    readAhead(client, 'o', 'customer', NOW + 10_000)
    expect(asked).toHaveLength(2)
    forgetFields()
    expect(takeAhead('o', 'customer', NOW + 10_001)).toBeNull()
  })
  test('a refusal reaches the card, and nobody else', async () => {
    const { client } = clientOf(() => Promise.reject(new Error('forbidden')))
    readAhead(client, 'o', 'customer', NOW)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await expect(takeAhead('o', 'customer', NOW + 10)!).rejects.toThrow('forbidden')
  })
  test('the routes of the map come at every address, the code of a tab only at its own', async () => {
    for (const path of ['/o/acme/map', '/o/acme/chats', '/o/acme/map/nothing']) {
      const [page, routes] = await loadAhead(path) as PromiseSettledResult<unknown>[]
      expect(page).toEqual({ status: 'fulfilled', value: undefined })
      expect(routes!.status).toBe('fulfilled')
    }
    const [page] = await loadAhead('/o/acme/map/entries/') as PromiseSettledResult<{ default: unknown }>[]
    expect(page).toMatchObject({ status: 'fulfilled' })
    expect(typeof (page as PromiseFulfilledResult<{ default: unknown }>).value.default).toBe('function')
  })
})
