/** The pages of the review of the map (ONT-6) without a browser: what each state of an entry shows, and to whom. In the browser: apps/web/e2e/studio/map.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readPackage } from '@nexgile/agent-spec/files'
import { STUDIO_MAP_LIMITS, STUDIO_MAP_REFUSALS, STUDIO_MAP_STATES, type StudioMapEntry, type StudioMapItem } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { platform } from '../../../shell/platform'
import { ChangeForm } from '../ChangeForm'
import { Decisions } from '../Decisions'
import { daysProblem, draftsOf, missingIn } from '../DraftsPage'
import { EntryView, type EntryViewProps } from '../EntryView'
import { MapList, mayGoTogether, type MapListProps } from '../MapList'
import { NOBODY, ownerOf } from '../OwnerChoice'
import { keyText, NO_FILTERS } from '../place'
import { AT, DIGEST, entry, EXAMPLES, item, list } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const RAW = /studio\.(changes|words|map)|\{\{|\}\}|undefined|\[object|NaN/
const OLIVIA = { id: IDS.user, name: 'Olivia' }

const REFUND = (() => {
  const folder = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1/refund')
  return readPackage(new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => {
    const path = join(one.parentPath, one.name)
    return [relative(folder, path).split(sep).join('/'), new Uint8Array(readFileSync(path))]
  }))).package.model
})()

const view = (one: StudioMapEntry, over: Partial<EntryViewProps> = {}) => html(<EntryView entry={one} was={null} refused={null} busy={false} mayDecide model={REFUND} hrefOf={(key) => `/map/${keyText(key)}`} onDecide={() => {}} onSeen={() => {}} {...over} />)
const decisions = (one: StudioMapEntry) => html(<Decisions entry={one} sending={null} client={platform} orgId={IDS.acme} roles={[]} onDecide={() => {}} onChange={() => {}} onLater={() => {}} />)
const buttonsOf = (markup: string) => [...markup.matchAll(/data-(?:decide|open)="([^"]+)"|data-(later)=""/g)].map(([, name, late]) => name ?? late)

describe('an entry', () => {
  test('every example is shown whole, with how a program does it folded in', () => {
    for (const { from, kind, content } of EXAMPLES) {
      const markup = view(entry({ kind, id: String(content.id), title: String(content.title), content }))
      expect(textOf(markup), from).not.toMatch(RAW)
      for (const field of Object.keys(content)) if (field !== 'id' && field !== 'title') expect(markup, `${from} ${field}`).toContain(`data-entry-field="${field}"`)
    }
    const action = EXAMPLES.find(({ from }) => from === 'refund/book-refund.yaml')!
    const markup = view(entry({ kind: 'action', content: action.content }))
    const folded = markup.slice(markup.indexOf('<details'), markup.indexOf('</details>'))
    expect(folded).toContain('data-entry-field="call"')
    expect(folded).not.toContain('data-entry-field="limit"')
  })

  test('a rule with a table leads to its table, and nothing else does', () => {
    expect(view(entry({ kind: 'rule' }), { tableHref: '/tables?rule=x' })).toContain('href="/tables?rule=x"')
    expect(view(entry({ kind: 'rule' }))).not.toContain('data-entry-table')
  })

  test('its words from the source are shown, and never when the source may not be read', () => {
    const origin = { kind: 'document', ref: 'Handbook.pdf', place: 'page 4', quote: 'Above 500 euros two people decide.', access: 'open' as const, file: null, readAt: AT, foundBy: { method: 'model', share: null, model: 'made-up' } }
    const open = textOf(view(entry({ origins: [origin] })))
    expect(open).toContain('Above 500 euros two people decide.')
    expect(open).toContain('A model read it (made-up). Read on Dec 20, 2026.')
    // the service sends no quote then; were there one, the page would still not show it
    const closed = view(entry({ origins: [{ ...origin, access: 'closed' }] }))
    expect(closed).not.toContain('Above 500 euros')
    expect(closed).toContain('data-source-closed')
    // not kept: the words that were written down with the entry are all there is
    expect(textOf(view(entry({ origins: [{ ...origin, access: 'not_kept' }] })))).toContain('Above 500 euros')
    for (const method of ['key', 'match', 'description', 'model', 'person']) for (const share of [null, 0.976]) expect(textOf(view(entry({ origins: [{ ...origin, foundBy: { method, share, model: null } }] }))), method).not.toMatch(RAW)
  })

  test('who uses it, and that nothing does', () => {
    expect(view(entry({ inPackage: true }))).toMatch(/data-entry-uses="[1-9]/)
    expect(textOf(view(entry({ inPackage: true })))).toContain('Workflow Refund a customer')
    expect(view(entry({ inPackage: false }))).toContain('data-entry-uses="0"')
  })

  test('what somebody changed meanwhile stands above everything else, with a button to say "seen"', () => {
    const was = entry({ revision: 1 })
    const now = entry({ revision: 2, content: { ...was.content, title: 'Other words' }, title: 'Other words' })
    const changed = view(now, { was })
    expect(changed).toContain('data-entry-news="changed"')
    expect(changed.indexOf('data-map-changes="1"')).toBeLessThan(changed.indexOf('data-entry-part="says"'))
    expect(changed).toContain('data-entry-seen')
    expect(textOf(view({ ...now, content: was.content, state: 'approved' }, { was }))).toContain('It is now: Approved.')
    expect(view(now)).not.toContain('data-entry-news')
  })

  test('why it cannot be approved, for somebody who decides; one sentence for somebody who does not', () => {
    const blocked = entry({ owner: 'person:mia@acme.test', ownerPerson: { id: IDS.user, name: 'Mia' }, blocks: ['other_owner', 'not_complete'], problems: [{ path: ['table', 'rows'], message: 'There is no row.' }] })
    const markup = view(blocked)
    expect(markup).toContain('data-entry-blocks="other_owner not_complete"')
    expect(textOf(markup)).toContain('It belongs to Mia. Only they can approve it')
    expect(textOf(markup)).toContain('The table that decides, rows: There is no row.')
    const reader = view(entry({ blocks: ['no_right', 'no_owner'], owner: null }), { mayDecide: false })
    expect(reader).not.toContain('data-entry-blocks')
    expect(textOf(reader)).toContain('Only owners and admins can approve entries.')
    expect(reader).not.toMatch(/data-(decide|open)=/)
  })

  test('the approved version and what is different since, and what a program found, with what to do about it', () => {
    const base = entry()
    const one = entry({
      state: 'draft', approved: { by: OLIVIA, at: AT, tested: true, note: null, changes: [{ path: ['title'], before: 'Before', after: base.title }] }, rejectMeans: 'back',
      proposals: [{ digest: DIGEST('b'), at: AT, changes: [{ path: ['title'], before: base.title, after: 'Found words' }], open: [{ kind: 'guess', code: 'x', field: 'title', risk: 'low', text: 'I guessed the title.' }] }],
      approvals: { needed: 2, given: [{ person: OLIVIA, at: AT }] },
    })
    const markup = view(one)
    const text = textOf(markup)
    for (const words of ['Olivia approved it on Dec 20, 2026', 'Before', 'Found words', 'I guessed the title.', '1 of 2 people approved it: Olivia.']) expect(text).toContain(words)
    expect(markup).toMatch(/data-decide="take"/)
    expect(markup).toMatch(/data-decide="turn_down"/)
    expect(view(one, { mayDecide: false })).not.toMatch(/data-decide/)
  })
})

describe('the decisions', () => {
  test('of each state: only what can be done then', () => {
    const approved = { by: OLIVIA, at: AT, tested: true, note: null, changes: [] }
    const seen = Object.fromEntries(STUDIO_MAP_STATES.map((state) => [state, buttonsOf(decisions(entry({ state, approved: state === 'draft' || state === 'tested' ? null : approved, blocks: state === 'approved' ? ['nothing_to_approve'] : [] })))]))
    expect(seen).toEqual({
      draft: ['approve', 'change', 'reject', 'give', 'note', 'later'],
      tested: ['approve', 'change', 'reject', 'give', 'note', 'later'],
      approved: ['change', 'reject', 'give', 'stop'],
      outdated: ['approve', 'change', 'reject', 'give', 'note', 'later'],
      removed: ['bring_back'],
    })
  })
  test('no approval while something is in the way, and which of several approvals this one is', () => {
    expect(buttonsOf(decisions(entry({ blocks: ['no_owner'] })))).toEqual(['change', 'reject', 'give', 'later'])
    expect(buttonsOf(decisions(entry({ digest: null })))).toEqual(['change', 'reject', 'give', 'later'])
    expect(textOf(decisions(entry({ approvals: { needed: 2, given: [{ person: OLIVIA, at: AT }] } })))).toContain('Approve (2 of 2)')
    // a rejected change goes back to what was approved, and says so on its button
    expect(textOf(decisions(entry({ rejectMeans: 'back' })))).toContain('Reject the change')
    expect(textOf(decisions(entry({ state: 'approved' })))).toContain('Take out')
  })
  test('the form has a field for every single value, and each has a label', () => {
    for (const { from, kind, content } of EXAMPLES) {
      const markup = html(<ChangeForm entry={entry({ kind, content })} busy={false} onSave={() => {}} onCancel={() => {}} />)
      const fields = [...markup.matchAll(/<(?:input|textarea|select) id="([^"]+)"/g)].map(([, id]) => id)
      expect(fields.length, from).toBeGreaterThan(3)
      expect(new Set(fields).size, from).toBe(fields.length)
      for (const id of fields) expect(markup, `${from} ${id}`).toContain(`for="${id}"`)
      expect(fields.join('')).not.toMatch(/\s/)
      expect(textOf(markup), from).not.toMatch(RAW)
    }
  })
})

describe('the list', () => {
  const MIXED: StudioMapItem[] = [item('pay', { kind: 'action', alone: 'action', risk: 'high' }), item('limit', { alone: 'money', risk: 'high' }), item('guess', { kind: 'link', alone: 'guess' }), item('plain', { kind: 'link' }), item('other', { kind: 'read' }), item('done', { state: 'approved' }), item('odd', { digest: null }), item('no-title', { title: ' ', owner: null, sources: [] })]
  const listed = (entries: readonly StudioMapItem[], over: Partial<MapListProps> = {}, snapshot: Partial<MapListProps['snapshot']> = {}) => {
    const { entries: _entries, next, ...about } = list(entries)
    return html(<MapList snapshot={{ about, entries, next, filters: NO_FILTERS, error: null, reading: false, ...snapshot }} open={null} hrefOf={(key) => `/map/${keyText(key)}`} onOpen={() => {}} onFilters={() => {}} onMore={() => {}} onRetry={() => {}} chosen={new Map()} onChoose={() => {}} onLookAtChosen={() => {}} {...over} />)
  }

  test('only what one click may approve can be chosen, and by nobody who may not approve', () => {
    expect(MIXED.filter(mayGoTogether).map(({ id }) => id)).toEqual(['plain', 'other', 'no-title'])
    expect([...listed(MIXED).matchAll(/type="checkbox"/g)].length).toBe(3)
    expect(listed(MIXED)).toContain('data-choose-all')
    const reader = listed(MIXED, { onChoose: null })
    expect(reader).not.toContain('type="checkbox"')
    expect(reader).not.toContain('data-choose-all')
    expect(textOf(reader)).not.toMatch(RAW)
    // one entry has its own button on its own page
    expect(listed([item('plain', { kind: 'link' })])).not.toContain('data-choose-all')
  })

  test('50 are chosen: no other one can be, and each of them can still be taken out', () => {
    const many = Array.from({ length: 60 }, (_, index) => item(`l-${index}`, { kind: 'link' }))
    const chosen = new Map(many.slice(0, STUDIO_MAP_LIMITS.together).map((one) => [keyText(one), one]))
    const boxes = [...listed(many, { chosen }).matchAll(/<input type="checkbox"[^>]*>/g)].map(([box]) => box)
    expect([boxes.length, boxes.filter((box) => box.includes('disabled')).length, boxes.filter((box) => box.includes('checked')).length]).toEqual([60, 10, 50])
    expect(textOf(listed(many))).toContain('Choose 50 that can be approved together')
  })

  test('an empty list says why it is empty', () => {
    expect(textOf(listed([]))).toContain('This project has no business map yet.')
    const { entries: _entries, next: _next, ...about } = list([item('a', { state: 'approved' })], { total: 0 })
    expect(textOf(listed([], {}, { about }))).toContain('Nothing waits for a decision.')
    expect(textOf(listed([], {}, { about, filters: { ...NO_FILTERS, search: 'x' } }))).toContain('No entry fits these filters.')
    expect(textOf(listed([], {}, { about, filters: { ...NO_FILTERS, risk: 'high' } }))).toContain('No entry fits these filters.')
    expect(textOf(listed([], {}, { about: null, reading: true }))).toContain('Loading')
  })
})

describe('a file with drafts', () => {
  const draft = { kind: 'object', content: { id: 'invoice', title: 'Invoice', source: { kind: 'database', ref: 'shop' } }, open: [], sources: [], writtenBy: { kind: 'program', name: 'from-sql' } }
  const file = (entries: unknown, more: object = {}) => JSON.stringify({ ...more, entries })
  test('gives what the service takes, with the program that found them', () => {
    expect(draftsOf(file([draft], { madeAt: AT, objects: 5 }))).toEqual({ from: 'from-sql', entries: [{ kind: 'object', content: draft.content as never, open: [] }] })
    expect(draftsOf(file([draft, { ...draft, writtenBy: { kind: 'program', name: 'from-openapi' } }]))?.from).toBe('draft-map')
    expect(draftsOf(file([{ ...draft, writtenBy: { kind: 'person', name: 'Mia' }, open: undefined }]))?.from).toBe('draft-map')
  })
  test('says how many of them name nobody and no day', () => {
    const { owner, valid } = { owner: 'role:shop-lead', valid: { from: '2027-01-01', until: null } }
    const with_ = (more: object) => ({ ...draft, content: { ...draft.content, ...more } })
    expect(missingIn(draftsOf(file([draft, with_({ owner }), with_({ valid }), with_({ owner, valid }), with_({ owner })]))!)).toEqual({ owner: 2, days: 3 })
    expect(missingIn(draftsOf(file([with_({ owner, valid })]))!)).toEqual({ owner: 0, days: 0 })
  })
  test('the owner and the days that a person says: nothing at all is right, and half of it is not', () => {
    const role = (name: string) => ownerOf({ ...NOBODY, role: name })
    expect(['finance-lead', ' role:finance-lead ', 'a1'].map(role)).toEqual([{ owner: 'role:finance-lead' }, { owner: 'role:finance-lead' }, { owner: 'role:a1' }])
    expect([role(''), role('  '), role('role:'), ownerOf({ ...NOBODY, to: 'person' }), ownerOf({ to: 'person', role: 'finance-lead', person: '' })]).toEqual(Array.from({ length: 5 }, () => 'missing' as const))
    expect(['Finance', 'finance lead', '-a', 'a--b', 'person:mia@acme.test'].map(role)).toEqual(Array.from({ length: 5 }, () => 'wrong' as const))
    expect(ownerOf({ to: 'person', role: 'Wrong Role', person: 'mia@acme.test' })).toEqual({ owner: 'person:mia@acme.test' })
    const days = (from: string, until: string) => daysProblem({ from, until })?.split('.').at(-1) ?? null
    expect([days('', ''), days('2027-01-01', ''), days('2027-01-01', '2027-01-01'), days('', '2027-01-01'), days('2027-01-02', '2027-01-01')]).toEqual([null, null, null, 'firstMissing', 'lastBeforeFirst'])
  })
  test('any other file is none, and breaks nothing', () => {
    for (const text of ['', 'x', '{', 'null', '[]', '5', '{}', file(null), file({}), file([]), file([null]), file(['x']), file([{ kind: 'dream', content: {} }]), file([{ kind: 'object', content: 5 }]), file([{ ...draft, writtenBy: { kind: 'program', name: 'Not a name!' } }]), '\u0000PNG']) expect(draftsOf(text), text).toBeNull()
  })
})

test('a refusal of one of several entries is said beside it, for every reason', () => {
  for (const reason of STUDIO_MAP_REFUSALS) expect(textOf(html(i18n.t(`studio.map.refused.${reason}`, { name: 'Mia', decision: 'approved', time: 'now', max: 5 }))), reason).not.toMatch(RAW)
})
