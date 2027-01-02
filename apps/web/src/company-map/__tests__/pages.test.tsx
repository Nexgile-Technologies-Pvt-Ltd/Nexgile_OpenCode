/** The tab Entries without a browser (CMP-4): what each state of an entry shows, and to whom. In the browser: apps/web/e2e/company-map.e2e.ts. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { COMPANY_MAP_DECISIONS, COMPANY_MAP_KINDS, COMPANY_MAP_OWNER_GONE, type CompanyMapEntry, type CompanyMapKind } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { platform } from '../../shell/platform'
import { changeWords } from '../../studio/ontology/change-words'
import { Decisions } from '../../studio/ontology/Decisions'
import type { MapItem } from '../../studio/ontology/map-entry'
import { MapFiltersBar, mayGoTogether } from '../../studio/ontology/MapList'
import { MapStore } from '../../studio/ontology/map-store'
import { EntryView } from '../../studio/ontology/EntryView'
import { MapWords } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { AreaFact } from '../AreaFact'
import { AsFile } from '../AsFile'
import { FileText } from '../FileText'
import { ruleCode } from '../rule-code'
import { Row } from '../Chips'
import { EntryCard, wroteLast } from '../EntryCard'
import { FiltersBar } from '../FiltersBar'
import { companyMap } from '../map'
import { ALL, type CompanyFilters } from '../place'
import { problemWords } from '../problem-words'
import { COMPANY_WORDS } from '../words'
import { EntryForm } from '../write/EntryForm'
import { bodyOf, fromTable, startOf, withSource } from '../write/new'
import { ChooseKind } from '../write/NewEntry'
import { ADAM, EDDIE, madeUpMap, NOW, OLIVIA, ORG, VICTOR, type CompanyServer, type Person } from './server'

setupI18n()
// the page shows an entry when these are there (entry-code.ts)
beforeAll(() => Promise.all([changeWords.ask(), ruleCode.ask()]))
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /(?:companyMap|studio)\.[a-z]+\.?[a-zA-Z]*|\{\{|\}\}|undefined|\[object|NaN/
const textsIn = (value: unknown): string[] => (typeof value === 'string' ? (value.length > 3 ? [value] : []) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [])
/** Words that only a project and its package have. */
const OF_A_PROJECT = /\b(?:package|project|repository|ontology|drift)\b/i

const entryOf = async (server: CompanyServer, who: Person, kind: CompanyMapKind, id: string) => (await server.answer(who, 'companyMap.get', { params: { orgId: ORG, kind, entryId: id } })) as CompanyMapEntry
const callsOf = (server: CompanyServer, who: Person) => companyMap(server.clientOf(who), ORG)
function page(server: CompanyServer, who: Person, entry: CompanyMapEntry) {
  const calls = callsOf(server, who)
  return html(
    <EntryView
      calls={calls} entry={entry} was={null} refused={null} busy={false} mayDecide={who.approve || who.write} hrefOf={({ kind, id }) => `/map/${kind}/${id}`} uses={<p>Nobody</p>} keptIn={<AsFile entry={entry} />} onDecide={() => {}} onSeen={() => {}}
      card={(ref) => <EntryCard entry={entry} calls={calls} heading={ref} hrefOf={({ kind, id }) => `/map/${kind}/${id}`} area={<AreaFact area={entry.area} areas={[]} busy={false} onSay={who.write ? () => {} : null} />} />}
    >
      {(who.write || who.approve) && <Decisions entry={entry} sending={null} calls={calls} client={platform} orgId={ORG} roles={[]} formOf={null} may={{ write: who.write, approve: who.approve }} onDecide={() => {}} onChange={() => {}} onLater={() => {}} />}
    </EntryView>,
  )
}
const buttonsOf = (markup: string) => [...markup.matchAll(/data-(?:decide|open)="([^"]+)"/g)].map(([, name]) => name)

describe('an entry of the company map', () => {
  test('every example is said in plain words, with its name, and no word of a project', async () => {
    const server = madeUpMap()
    for (const { kind, content } of server.rows.values()) {
      const markup = page(server, OLIVIA, await entryOf(server, OLIVIA, kind, content.id))
      const text = textOf(markup)
      const name = `${kind}/${content.id}`
      expect([name, text.includes(String(content.title))]).toEqual([name, true])
      // a word that stands for nothing else, and is neither the business year nor the working days, says what it means, and not the same once more as a sentence
      const isOnlyAWord = kind === 'word' && content.stands_for === undefined && content.business_year === undefined && content.working_days === undefined
      expect([name, markup.includes('data-entry-plain'), markup.includes('data-entry-description')]).toEqual([name, !isOnlyAWord, content.description !== undefined])
      expect([name, RAW.exec(text)?.[0] ?? null]).toEqual([name, null])
      // who is responsible by the words of the role, also in the list of its fields
      expect([name, /(?<!with )the role [a-z]/.exec(text)?.[0] ?? null]).toEqual([name, null])
      // what somebody wrote is theirs
      const ours = textsIn(content).sort((a, b) => b.length - a.length).reduce((left, said) => left.replaceAll(said, ''), text)
      expect([name, OF_A_PROJECT.exec(ours)?.[0] ?? null]).toEqual([name, null])
    }
  })

  test('every example can be read as a file, and it is written only when somebody opens it', async () => {
    const server = madeUpMap()
    for (const { kind, content } of server.rows.values()) {
      const entry = await entryOf(server, OLIVIA, kind, content.id)
      expect(page(server, OLIVIA, entry)).toMatch(/<details[^>]*data-entry-file=""[^>]*><summary[^>]*>[^<]+<\/summary><\/details>/)
      expect(textOf(html(<FileText entry={entry} />))).toContain(`id: ${content.id}`)
    }
  })

  test('an entry that files outside of the map say too tells so, and one that went out of them waits for somebody', async () => {
    const server = madeUpMap()
    const { kind, content } = [...server.rows.values()][0]!
    const entry = await entryOf(server, OLIVIA, kind, content.id)
    expect(page(server, OLIVIA, entry)).not.toMatch(/data-entry-(?:in-code|leaving)/)
    expect(textOf(page(server, OLIVIA, { ...entry, inCode: NOW }))).toContain('Your company also keeps this entry in files outside of this page.')
    const leave = { by: null, byCode: true, at: NOW, note: '' }
    const gone = textOf(page(server, OLIVIA, { ...entry, leave }))
    expect(gone).toContain('this entry is not in them any more. It counts as before until somebody decides.')
    expect(gone).not.toContain('also keeps this entry')
    // somebody who left, and no program
    expect(textOf(page(server, OLIVIA, { ...entry, leave: { ...leave, byCode: false } }))).not.toContain('files outside')
  })

  test('a name with markup in it is a text', async () => {
    const server = madeUpMap()
    server.add('number', { id: 'bad', title: '<img src=x onerror=alert(1)> [click](javascript:alert(1))', description: '<script>alert(1)</script>' })
    const markup = page(server, OLIVIA, await entryOf(server, OLIVIA, 'number', 'bad'))
    expect(markup).not.toMatch(/<img|<script|href="javascript/)
    expect(textOf(markup)).toContain('&lt;img src=x onerror=alert(1)&gt; [click](javascript:alert(1))')
  })

  test('an approved number whose table nobody approved says that no answer comes out of it', async () => {
    const server = madeUpMap()
    const number = [...server.rows.values()].find(({ kind, state, content }) => kind === 'number' && state === 'approved' && typeof content.object === 'string')!
    const object = server.row('object', String(number.content.object))
    const says = async () => /data-entry-waits-for="">([^<]+)/.exec(page(server, OLIVIA, await entryOf(server, OLIVIA, 'number', number.content.id)))?.[1] ?? null
    Object.assign(object, { state: 'approved', approved: { by: ADAM.id, at: NOW, content: object.content, note: null } })
    expect(await says()).toBeNull()
    // a change that waits takes nothing away
    Object.assign(object, { state: 'draft' })
    expect(await says()).toBeNull()
    Object.assign(object, { approved: null })
    expect(await says()).toBe(`It gives no answer yet: “${String(object.content.title)}” is not approved.`)
    // a number that is a draft itself says what it waits for with its state
    Object.assign(number, { state: 'draft', approved: null })
    expect(await says()).toBeNull()
  })

  test('the decisions are those that this person has, in each state', async () => {
    const server = madeUpMap()
    const rule = server.row('rule', 'refund-allowed')
    const states = async (who: Person) => buttonsOf(page(server, who, await entryOf(server, who, 'rule', 'refund-allowed')))
    Object.assign(rule, { state: 'draft', approved: null })
    expect(await states(ADAM)).toEqual(expect.arrayContaining(['approve', 'reject', 'change', 'give']))
    expect(await states(EDDIE)).not.toContain('approve')
    expect(await states(EDDIE)).not.toContain('reject')
    expect(await states(EDDIE)).toEqual(expect.arrayContaining(['change', 'take_out']))
    Object.assign(rule, { state: 'approved', approved: { by: ADAM.id, at: NOW, content: rule.content, note: null } })
    expect(await states(ADAM)).toEqual(expect.arrayContaining(['stop', 'change', 'take_out']))
    expect(await states(ADAM)).not.toContain('approve')
    expect(await states(EDDIE)).not.toContain('stop')
    // whoever writes and does not decide can only propose that it goes
    expect([await states(EDDIE), await states(ADAM)].map((all) => [all.includes('take_out'), all.includes('want_out'), all.includes('keep')])).toEqual([[false, true, false], [true, false, false]])
    rule.leaving = { by: EDDIE.id, at: NOW, note: 'Nobody <b>asks</b> this.' }
    expect([await states(EDDIE), await states(ADAM)].map((all) => [all.includes('take_out'), all.includes('want_out'), all.includes('keep')])).toEqual([[false, false, true], [true, false, true]])
    const said = page(server, ADAM, await entryOf(server, ADAM, 'rule', 'refund-allowed'))
    expect(/data-entry-leaving="">([^<]+)/.exec(said)?.[1]).toMatch(/^Eddie Editor wants this entry out of the map, .+ It counts as before until somebody decides\.$/)
    expect(said).toContain('Nobody &lt;b&gt;asks&lt;/b&gt; this.')
    expect(page(server, VICTOR, await entryOf(server, VICTOR, 'rule', 'refund-allowed'))).not.toContain('data-entry-leaving')
    // there is nothing written to reject
    expect(await states(ADAM)).not.toContain('reject')
    rule.leaving = undefined
    expect(await states(VICTOR)).toEqual([])
    Object.assign(rule, { state: 'removed', approved: null })
    expect(await states(EDDIE)).toEqual(['bring_back'])
  })

  test('that they wrote it is said to whoever could approve it otherwise', async () => {
    const server = madeUpMap()
    const rule = server.row('rule', 'refund-allowed')
    const said = async (who: Person) => { Object.assign(rule, { state: 'draft', approved: null, writers: [who.id] }); return /data-entry-blocks="([^"]*)"/.exec(page(server, who, await entryOf(server, who, 'rule', 'refund-allowed')))?.[1] ?? null }
    expect([await said(ADAM), await said(EDDIE)]).toEqual(['you_wrote', null])
  })

  test('somebody who reads sees what counts, and nothing of the change that waits', async () => {
    const server = madeUpMap()
    const rule = server.row('rule', 'refund-allowed')
    Object.assign(rule, { state: 'draft', approved: { by: ADAM.id, at: NOW, content: rule.content, note: null }, content: { ...rule.content, title: 'The secret new name' } })
    const text = textOf(page(server, VICTOR, await entryOf(server, VICTOR, 'rule', 'refund-allowed')))
    expect(text).not.toContain('The secret new name')
    expect(textOf(page(server, EDDIE, await entryOf(server, EDDIE, 'rule', 'refund-allowed')))).toContain('The secret new name')
  })
})

describe('whose words they are', () => {
  /** The newest first, each as `decision:person:text`. What stands there now is the text "a". */
  const last = (...history: string[]) => { const found = wroteLast(history.map((one) => { const [decision = '', person, digest = null] = one.split(':'); return { decision, person, digest } }), 'a'); return found && `${found.decision}:${found.person}` }
  test('of whoever wrote last, and not of whoever wrote a change that was rejected', () => {
    expect(last('approve:adam', 'change:eddie', 'write:mia')).toBe('change:eddie')
    expect(last('reject:adam', 'change:eddie', 'approve:adam', 'write:mia')).toBe('write:mia')
    expect(last('reject:adam', 'change:eddie', 'change:mia', 'reject:adam', 'change:eddie', 'approve:adam', 'write:mia')).toBe('write:mia')
    expect(last('give:adam', 'take:eddie', 'write:mia')).toBe('take:eddie')
    expect(last('reject:adam', 'change:eddie', 'approve:adam')).toBeUndefined()
  })
  test('after going back they are from whoever wrote them then, and not from whoever wrote what was taken back', () => {
    const first = ['approve:adam:a', 'change:olivia', 'write:mia']
    expect(last('back:adam:b', 'approve:adam:b', 'change:eddie:a', ...first)).toBe('change:olivia')
    // over two versions, and back once more
    expect(last('back:adam:c', 'approve:adam:c', 'change:mia:b', 'approve:adam:b', 'change:eddie:a', ...first)).toBe('change:olivia')
    expect(last('back:adam:b', 'back:adam:a', 'back:adam:b', 'approve:adam:b', 'change:eddie:a', ...first)).toBe('change:olivia')
    // somebody wrote a change after it, which waits, or was rejected
    expect(last('change:eddie:a', 'back:adam:b', 'approve:adam:b', 'change:eddie:a', ...first)).toBe('change:eddie')
    expect(last('reject:adam:c', 'change:eddie:a', 'back:adam:b', 'approve:adam:b', 'change:eddie:a', ...first)).toBe('change:olivia')
    // too long ago to be on the page, or kept from this person
    expect(last('back:adam:b', 'approve:adam:b', 'change:eddie:a')).toBeUndefined()
  })
  test('a draft that was rejected and brought back is still from whoever wrote it', () => {
    expect(last('bring_back:adam', 'reject:adam', 'write:eddie')).toBe('write:eddie')
    expect(last('bring_back:adam', 'reject:adam', 'change:eddie', 'bring_back:adam', 'take_out:adam', 'approve:adam', 'write:mia')).toBe('change:eddie')
  })
})

// "It is the same" beside a column with a new name was "studio.map.history.again" in the history of the entry (found by hand in the walk of #2426)
test('each decision about an entry has its words: in its history, and beside what somebody else was faster with', () => {
  const words = (key: string) => {
    const own = COMPANY_WORDS[key] ?? key
    return i18n.t(typeof own === 'string' ? own : own({}), { name: 'Adam', time: 'today' })
  }
  for (const decision of COMPANY_MAP_DECISIONS) for (const part of ['history', 'did']) expect([decision, part, words(`studio.map.${part}.${decision}`)]).toEqual([decision, part, expect.not.stringMatching(RAW)])
})

describe('what is not right yet', () => {
  const says = (kind: CompanyMapKind, content: object, path: string[], message: string) => textOf(html(problemWords(i18n.t, kind, content as Readonly<Record<string, unknown>>, { path, message }))).trim()
  test('an entry that is not there is named, in the words of the page', () => {
    expect(says('number', { object: 'parcel' }, ['object'], 'The map has no business object "parcel".')).toBe('Whose rows it counts: “parcel” is not in the map, or somebody took it out.')
    expect(says('thing', { in: { crm: { object: 'account' } } }, ['in', 'crm', 'object'], 'The map has no object "account", or it was taken out.')).toBe('Where it lies, crm, What it is there: “account” is not in the map, or somebody took it out.')
    expect(says('number', {}, ['object'], 'The map has no business object "".')).toBe('Whose rows it counts: still missing')
    expect(says('action', { check: {} }, ['check', 'read'], 'Required.')).toBe('How the result is checked, Looked at with: still missing')
  })
  test('a mistake in a formula names its place in it, and what has none says nothing of one', () => {
    const number = { formula: 'sum(total) + * 2' }
    const at = (place?: number) => textOf(html(problemWords(i18n.t, 'number', number, { path: ['formula'], message: '"*" is not expected here.', at: place }))).trim()
    expect(at(14)).toBe('How it is worked out: "*" is not expected here. Look at place 14.')
    expect(at()).toBe('How it is worked out: "*" is not expected here.')
  })
  test('a value of a rule is found by the number of its case and by what people call the field', () => {
    const field = (title: string) => ({ type: 'object', properties: { x: { type: 'integer', title } } })
    const rule = { input: field('Amount of the order'), output: field('Discount'), table: { rows: [{ when: { x: 1 } }, { when: { x: 'many' }, then: { x: 'much' } }], otherwise: { x: 'much' } } }
    expect(says('rule', rule, ['table', 'rows', '1', 'when', 'x'], 'Write a whole number.')).toBe('Case 2, Amount of the order: Write a whole number.')
    expect(says('rule', rule, ['table', 'rows', '1', 'then', 'x'], 'Write a whole number.')).toBe('Case 2, Discount: Write a whole number.')
    expect(says('rule', rule, ['table', 'otherwise', 'x'], 'Write a whole number.')).toBe('In all other cases, Discount: Write a whole number.')
  })
})

const REFUND_ITEM: MapItem = { kind: 'rule', id: 'refund', title: 'Refunds', state: 'approved', risk: 'low', alone: null, owner: null, sources: ['database crm'], area: null, revision: 1, digest: 'sha256:x', updatedAt: NOW }

describe('the list', () => {
  test('a row says the name, the kind and the state, each in words', async () => {
    const server = madeUpMap()
    const { entries } = (await server.answer(OLIVIA, 'companyMap.list', { params: { orgId: ORG }, query: { limit: 100 } })) as { entries: CompanyMapEntry[] }
    for (const item of entries) {
      const text = textOf(html(<Row item={item} isWithOthers={false} />))
      expect(text).toContain(item.title)
      expect(text).not.toMatch(RAW)
    }
  })

  test('one that counts and has a change beside it, or that somebody wants out, says so, and is not among those to approve or reject together', () => {
    const item = { ...REFUND_ITEM, state: 'approved' as const, counts: true }
    const says = (more: Partial<MapItem>) => textOf(html(<Row item={{ ...item, ...more }} isWithOthers={false} />)).trim()
    expect([says({}), says({ proposed: true }), says({ leaving: true }), says({ leaving: true, proposed: true }), says({ proposed: true, state: 'draft' })].map((text) => /(?:· (a change waits|somebody wants it out).*)?(Approved|To decide|Wanted out)$/.exec(text)?.slice(1))).toEqual([
      [undefined, 'Approved'], ['a change waits', 'To decide'], ['somebody wants it out', 'Wanted out'], ['somebody wants it out', 'Wanted out'], ['a change waits', 'To decide'],
    ] as never)
    expect([{}, { proposed: true }, { leaving: true }, { state: 'draft' as const }].map((more) => mayGoTogether({ ...item, ...more }))).toEqual([false, false, false, true])
  })
})

describe('the forms', () => {
  const form = (server: CompanyServer, kind: CompanyMapKind, id: string | null, content: Record<string, unknown>, mayApprove = false) => {
    const calls = callsOf(server, OLIVIA)
    return html(<EntryForm kind={kind} id={id} was={content} first={null} names={[]} sources={['crm']} source="crm" onSource={null} busy={false} calls={calls} tryIt={calls.tryIt} mayApprove={mayApprove} onWrite={() => {}} onSave={() => {}} onCancel={() => {}} problem={null} />)
  }
  test('each kind can be chosen, with a sentence that says what it is', () => {
    const markup = html(<ChooseKind hrefOf={(kind) => `/new/${kind}`} />)
    for (const kind of COMPANY_MAP_KINDS) expect(markup).toContain(`/new/${kind}`)
    expect(textOf(markup)).not.toMatch(RAW)
  })

  test('every example can be changed in the form, and every kind can begin', () => {
    const server = madeUpMap()
    for (const { kind, content } of server.rows.values()) {
      const markup = form(server, kind, content.id, content)
      expect([kind, content.id, RAW.exec(textOf(markup))?.[0] ?? null]).toEqual([kind, content.id, null])
      expect(markup).toContain(`value="${String(content.title).replaceAll('&', '&amp;').replaceAll("'", '&#x27;')}"`)
    }
    for (const kind of COMPANY_MAP_KINDS) expect([kind, RAW.exec(textOf(form(server, kind, null, {})))?.[0] ?? null]).toEqual([kind, null])
  })

  test('what a word says of days is asked once, in words, and does not stand below as fields of the format too', () => {
    const word = { title: 'Our days', description: 'How we count them.' }
    const said = (more: object): string => form(madeUpMap(), 'word', null, { ...word, ...more })
    for (const [more, part] of [[{ working_days: { week: ['mon', 'tue'], holidays: 'de-be', days_off: ['2026-12-24'] } }, 'working_days'], [{ business_year: { begins_in: 10, called_after: 'end' } }, 'business_year']] as const) {
      expect([part, said(more).includes(`data-change-group="${part}"`)]).toEqual([part, true])
      expect([part, textOf(said(more)).split(i18n.t(`studio.form.label.${part}`)).length - 1]).toEqual([part, 0])
    }
  })

  test('what is written by hand can be approved by somebody else, as it is sent', async () => {
    const server = madeUpMap()
    const examples = new Map([...server.rows.values()].map(({ kind, content }) => [kind, content]))
    for (const kind of COMPANY_MAP_KINDS) {
      const { id, owner: _owner, source: _source, valid: _valid, ...content } = examples.get(kind) ?? { id: kind }
      const body = bodyOf(kind, { ...startOf(kind), ...content, title: `New ${id}` }, { owner: 'role:sales', area: ' ', source: kind === 'object' ? ' crm ' : 'nothing' }, { id: EDDIE.id, displayName: 'Eddie Editor' })
      expect('area' in body).toBe(false)
      const { entry } = await callsOf(server, EDDIE).create(body, `new-${kind}`)
      const seen = await entryOf(server, OLIVIA, kind, entry.id)
      expect([kind, seen.blocks, seen.problems]).toEqual([kind, [], []])
      expect([kind, seen.sources]).toEqual([kind, [kind === 'object' ? 'database crm' : 'person Eddie Editor']])
    }
  })

  test('no form asks where an entry comes from, and none loses it: as a text, as a form, and with another table', () => {
    const source = { kind: 'database', ref: 'erp', place: 'dbo.VBAK' }
    const was = { title: 'Order', table: 'dbo.VBAK', source }
    expect(withSource('object', was, { title: 'Order', table: 'dbo.VBAK' }).source).toEqual(source)
    expect(withSource('object', was, { title: 'Order', table: ' dbo.VBAP ' }).source).toEqual({ ...source, place: 'dbo.VBAP' })
    // the table is not chosen yet, the text says another source, and an entry that somebody wrote who knows it
    expect(withSource('object', was, { title: 'Order' }).source).toEqual(source)
    const said = { title: 'Order', source: { kind: 'person', ref: 'Eddie' } }
    expect(withSource('object', was, said)).toBe(said)
    expect(withSource('object', { ...was, source: said.source }, { title: 'Order', table: 'dbo.VBAP' }).source).toEqual(said.source)
    expect(withSource('word', { title: 'Turnover' }, { title: 'Sales' })).toEqual({ title: 'Sales' })
    expect([fromTable('object', { table: ' t.orders ' }, ' shop '), fromTable('object', {}, 'shop'), fromTable('object', { table: 't' }, ' '), fromTable('number', { table: 't' }, 'shop')])
      .toEqual([{ kind: 'database', ref: 'shop', place: 't.orders' }, { kind: 'database', ref: 'shop' }, null, null])
  })

  test('the form has the fields of this map: nothing of the copy in a project, and a table of rates only for a number over a thing', () => {
    const server = madeUpMap()
    const number = { id: 'turnover', title: 'Turnover', description: 'What was sold.', formula: 'sum(net)', company_map: { version: 3 } }
    const of = (content: Record<string, unknown>) => form(server, 'number', 'turnover', { ...number, ...content })
    const [overObject, overThing, withRates] = [of({ object: 'order' }), of({ thing: 'customer' }), of({ object: 'order', rates: { object: 'rate' } })]
    for (const markup of [overObject, overThing, withRates]) expect(textOf(markup)).not.toMatch(/company.?map/i)
    const RATES = /exchange rate|rates/i
    expect([overObject, overThing, withRates].map((markup) => RATES.test(textOf(markup)))).toEqual([false, true, true])
  })

  test('a new entry counts at once wherever the person is: it holds from the earlier of their day and the day in UTC', () => {
    const was = process.env.TZ
    try {
      for (const [zone, at, from] of [['Australia/Sydney', '2027-01-01T20:00:00Z', '2027-01-01'], ['America/Los_Angeles', '2027-01-02T03:00:00Z', '2027-01-01'], ['Europe/Berlin', '2027-01-02T09:00:00Z', '2027-01-02']] as const) {
        process.env.TZ = zone
        expect([zone, startOf('number', new Date(at)).valid]).toEqual([zone, { from, until: null }])
      }
    } finally {
      if (was === undefined) delete process.env.TZ
      else process.env.TZ = was
    }
  })

  test('only somebody who is alone in the organisation can save and approve at once', () => {
    const server = madeUpMap()
    const has = (mayApprove: boolean) => form(server, 'rule', null, {}, mayApprove).includes('data-write-save="approve"')
    expect([has(true), has(false)]).toEqual([true, false])
  })
})

test('whoever writes one entry more than the map can have reads that it is full, and what to do', () => {
  const full = { status: 409, code: 'limit_reached', message: '', details: { limit: 'company_map_entries', max: 20_000 } }
  expect(textOf(html(<Problem error={full} />))).toContain('The map is full. First take out some entries that nobody needs.')
})

test('the filter calls people by their name, and nobody who is here "no longer here"; from an old link nobody reads an id', async () => {
  const list = new MapStore<CompanyFilters>(callsOf(madeUpMap(), ADAM), 0, ALL)
  await list.read(ALL)
  const { about, ...rest } = list.getSnapshot()
  const [anna, ben] = ['person:01990000-0000-7000-8000-00000000000a', 'person:01990000-0000-7000-8000-00000000000b'] as const
  const owners = [{ value: anna, count: 3, name: 'Anna Example' }, { value: COMPANY_MAP_OWNER_GONE, count: 2 }, { value: null, count: 1 }]
  const filter = (owner: string | null) => textOf(html(<FiltersBar snapshot={{ ...rest, filters: { ...ALL, owner }, about: { ...about!, facets: { ...about!.facets, owners } } }} onFilters={() => {}} />))
  const gone = (text: string) => text.split('Somebody who is no longer here').length - 1
  expect(filter(null)).toContain('Anna Example (3)')
  expect(filter(null)).toContain('Somebody who is no longer here (2)')
  expect([gone(filter(null)), gone(filter(anna)), gone(filter(ben))]).toEqual([1, 1, 2])
  expect(filter(ben)).not.toContain(ben)
})

test('"Everything" counts what its list shows: what somebody took out has a line of its own', async () => {
  const list = new MapStore<CompanyFilters>(callsOf(madeUpMap(), ADAM), 0, ALL)
  await list.read(ALL)
  const { about, ...rest } = list.getSnapshot()
  const snapshot = { ...rest, about: { ...about!, states: { ...about!.states, removed: 3 } } }
  const studio = { ...snapshot, filters: { search: '', state: 'all' as const, kind: null, source: null, owner: null, risk: null } }
  for (const text of [textOf(html(<FiltersBar snapshot={snapshot} onFilters={() => {}} />)), textOf(html(<MapFiltersBar snapshot={studio} onFilters={() => {}} />))]) {
    expect(text).toContain(`Everything (${about!.total})`)
    expect(text).toContain('Taken out (3)')
  }
})
