/** The tab Entries without a browser (CMP-4): what each state of an entry shows, and to whom. In the browser: apps/web/e2e/company-map.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { COMPANY_MAP_KINDS, type CompanyMapEntry, type CompanyMapKind } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { platform } from '../../shell/platform'
import { Decisions } from '../../studio/ontology/Decisions'
import { EntryView } from '../../studio/ontology/EntryView'
import { MapWords } from '../../studio/ontology/map-text'
import { AreaFact } from '../AreaFact'
import { AsFile } from '../AsFile'
import { Row } from '../Chips'
import { EntryCard } from '../EntryCard'
import { companyMap } from '../map'
import { Problem } from '../../studio/ontology/parts'
import { COMPANY_WORDS } from '../words'
import { EntryForm } from '../write/EntryForm'
import { bodyOf, startOf } from '../write/new'
import { ChooseKind } from '../write/NewEntry'
import { ADAM, EDDIE, madeUpMap, NOW, OLIVIA, ORG, VICTOR, type CompanyServer, type Person } from './server'

setupI18n()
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
      {(who.write || who.approve) && <Decisions entry={entry} sending={null} calls={calls} client={platform} orgId={ORG} roles={[]} may={{ write: who.write, approve: who.approve }} onDecide={() => {}} onChange={() => {}} onLater={() => {}} />}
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
      expect([name, markup.includes('data-entry-plain')]).toEqual([name, true])
      expect([name, RAW.exec(text)?.[0] ?? null]).toEqual([name, null])
      // what somebody wrote is theirs
      const ours = textsIn(content).sort((a, b) => b.length - a.length).reduce((left, said) => left.replaceAll(said, ''), text)
      expect([name, OF_A_PROJECT.exec(ours)?.[0] ?? null]).toEqual([name, null])
    }
  })

  test('a name with markup in it is a text', async () => {
    const server = madeUpMap()
    server.add('number', { id: 'bad', title: '<img src=x onerror=alert(1)> [click](javascript:alert(1))', description: '<script>alert(1)</script>' })
    const markup = page(server, OLIVIA, await entryOf(server, OLIVIA, 'number', 'bad'))
    expect(markup).not.toMatch(/<img|<script|href="javascript/)
    expect(textOf(markup)).toContain('&lt;img src=x onerror=alert(1)&gt; [click](javascript:alert(1))')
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
    expect(await states(VICTOR)).toEqual([])
    Object.assign(rule, { state: 'removed', approved: null })
    expect(await states(EDDIE)).toEqual(['bring_back'])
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

  test('a new entry holds from the day of the person on', () => {
    expect(startOf('number', new Date(2027, 0, 2, 0, 5)).valid).toEqual({ from: '2027-01-02', until: null })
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
