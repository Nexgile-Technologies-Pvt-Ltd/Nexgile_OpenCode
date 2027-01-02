/** The pages of the review of the map (ONT-6) without a browser: what each state of an entry shows, and to whom. In the browser: apps/web/e2e/studio/map.e2e.ts. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readPackage } from '@nexgile/agent-spec/files'
import { partsOf } from '@nexgile/agent-spec/signs'
import { STUDIO_MAP_LEFT_OUT, STUDIO_MAP_LIMITS, STUDIO_MAP_REFUSALS, STUDIO_MAP_STATES, type StudioMapChecked, type StudioMapEntry, type StudioMapItem } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { platform } from '../../../shell/platform'
import { ChangeForm } from '../ChangeForm'
import { changeWords } from '../change-words'
import { Decisions } from '../Decisions'
import { daysProblem, missingIn } from '../DraftsStanding'
import { CHECK_WORDS } from '../entry-words'
import { EntryView, type EntryViewProps } from '../EntryView'
import { InFile, Uses } from '../InPackage'
import { projectMap } from '../map-calls'
import { Checked } from '../FilePage'
import { readMapFile, RESULTS_FORMAT } from '../map-file'
import { MapList, mayGoTogether, type MapListProps } from '../MapList'
import { NOBODY, ownerOf } from '../OwnerChoice'
import { keyText, NO_FILTERS } from '../place'
import { AT, DIGEST, entry, EXAMPLES, item, list } from './made-up'

setupI18n()
// the page shows an entry that differs from what counts when these are there (change-words.ts)
beforeAll(() => changeWords.ask())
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

const NO_CALLS = projectMap({ call: () => new Promise<never>(() => {}) }, { orgId: 'o', projectId: 'p' })
const view = (one: StudioMapEntry, over: Partial<EntryViewProps> = {}) => html(<EntryView calls={NO_CALLS} entry={one} was={null} refused={null} busy={false} mayDecide uses={<Uses model={REFUND} entry={one} />} keptIn={<InFile entry={one} />} hrefOf={(key) => `/map/${keyText(key)}`} onDecide={() => {}} onSeen={() => {}} {...over} />)
const decisions = (one: StudioMapEntry) => html(<Decisions formOf={null} entry={one} sending={null} calls={projectMap(platform, { orgId: IDS.acme, projectId: IDS.created })} client={platform} orgId={IDS.acme} roles={[]} onDecide={() => {}} onChange={() => {}} onLater={() => {}} />)
const buttonsOf = (markup: string) => [...markup.matchAll(/data-(?:decide|open)="([^"]+)"|data-(later)=""/g)].map(([, name, late]) => name ?? late)

describe('what was decided about an entry', () => {
  const decided = (id: string, note = '') => ({ id, decision: 'give' as const, person: OLIVIA, at: AT, note, digest: null, version: 2 })
  test('the last decision first, and the way to older ones when there are some (#1663)', () => {
    expect(view(entry())).not.toContain('data-decision')
    const page = view(entry({ history: [decided(IDS.beta, 'Later <b>'), decided(IDS.acme, 'Before')] }))
    expect(page.match(/data-decision/g)).toHaveLength(2)
    expect(textOf(page)).toMatch(/Later &lt;b&gt;.*Before/)
    expect(page).not.toContain('data-more-history')
    expect(view(entry({ history: [decided(IDS.beta)], olderHistory: true }))).toMatch(/<button[^>]*data-more-history[^>]*>Show older decisions</)
  })
})

describe('an entry', () => {
  test('every example is shown whole, with how a program does it folded in', () => {
    for (const { from, kind, content } of EXAMPLES) {
      const markup = view(entry({ kind, id: String(content.id), title: String(content.title), content }))
      expect(textOf(markup), from).not.toMatch(RAW)
      // a variant says all of its table in one field, "own" (variants.test.tsx); that it is a copy of the company map has a part of its own (`company-map/FromMap.tsx`)
      for (const field of kind === 'variant' ? ['values', 'own', 'owner'] : Object.keys(content)) if (!['id', 'title', 'company_map'].includes(field)) expect(markup, `${from} ${field}`).toContain(`data-entry-field="${field}"`)
    }
    const action = EXAMPLES.find(({ from }) => from === 'refund/book-refund.yaml')!
    const markup = view(entry({ kind: 'action', content: action.content }))
    const folded = markup.slice(markup.indexOf('<details'), markup.indexOf('</details>'))
    expect(folded).toContain('data-entry-field="call"')
    expect(folded).not.toContain('data-entry-field="limit"')
  })

  test('a sign that nobody sees is written out in every field, before anybody approves it (#1625)', () => {
    const hide = (value: unknown): unknown =>
      typeof value === 'string' ? value.replace(/(?<=^.)|$/su, '\u200b')
        : Array.isArray(value) ? value.map(hide)
        : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, hide(one)]))
        : value
    for (const { from, kind, content } of EXAMPLES) {
      const hidden = hide(content) as typeof content
      const one = entry({ kind, id: String(content.id), title: String(hidden.title), content: hidden, open: [{ kind: 'question', text: 'Wh\u202ey?', reason: 'So\u200b.', risk: 'high' }] as StudioMapEntry['open'] })
      const said = textOf(view(one, { was: { ...one, content } }))
      expect({ from, unseen: partsOf(said).filter(({ isUnseen }) => isUnseen) }).toEqual({ from, unseen: [] })
      expect(said).toContain('Wh[U+202E]y?')
      expect(said).toContain('So[U+200B].')
      expect(said.split('[U+200B]').length, from).toBeGreaterThan(5)
    }
  })

  test('what each check said stands there with the time and in words, and a check of a newer program with its name', () => {
    expect(textOf(view(entry()))).toContain('No automatic check has looked at this.')
    const results = [...Object.keys(CHECK_WORDS), 'constructor'].map((name) => ({ name, outcome: 'passed' as const, note: null }))
    const said = textOf(view(entry({ checks: { at: AT, results } })))
    expect(said).toContain('Checked on ')
    expect(said).toContain('Passed: constructor ')
    expect(said).not.toMatch(RAW)
    expect(said).not.toMatch(/Passed: (how many|other rules) Passed/)
    const failed = view(entry({ checks: { at: AT, results: [{ name: 'key', outcome: 'failed', note: '"id" is not different in each row: 2 of 300 rows share theirs.' }, { name: 'age', outcome: 'not_run', note: null }] } }))
    expect(textOf(failed)).toContain('Failed: the key is different for each record "id" is not different in each row: 2 of 300 rows share theirs. Not run: the age of the newest record ')
    // what speaks against an entry is read before what it says, and what speaks for it after that
    const isBefore = (markup: string) => markup.indexOf('data-entry-part="checks"') < markup.indexOf('data-entry-part="says"')
    expect([isBefore(failed), isBefore(view(entry({ checks: { at: AT, results } }))), isBefore(view(entry()))]).toEqual([true, false, false])
    expect(failed.split('data-entry-part="checks"').length).toBe(2)
  })

  test('the words for the checks are those of every check that there is', () => {
    const docs = readFileSync(join(import.meta.dirname, '../../../../../../docs/agents/map-checks.md'), 'utf8')
    const table = docs.slice(docs.indexOf('## What is asked'), docs.indexOf('A check that passes can still'))
    const names = [...table.matchAll(/^\|[^|]*\| `([a-z ]+)` \|/gm)].map(([, name]) => name!)
    expect(names.length).toBeGreaterThan(14)
    // one check can have a row for each thing that it asks
    // and those of the company map (apps/platform-api/src/company-map/checks.ts)
    expect(Object.keys(CHECK_WORDS).toSorted()).toEqual([...new Set(names), 'source', 'complete', 'names', 'tables', 'days', 'one name', 'joins', 'leads'].toSorted())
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

  test('the words of the procedure stand beside what the agent makes of them, and each kind says what that is', () => {
    const origin = { kind: 'document', ref: 'Handbook.pdf', place: 'page 4', quote: 'Two people decide.', access: 'open' as const, file: null, readAt: null, foundBy: null }
    const markup = view(entry({ origins: [origin] }))
    const pair = markup.slice(markup.indexOf('class="rule-pair"'))
    expect(pair.indexOf('data-entry-part="source"')).toBeLessThan(pair.indexOf('data-entry-part="says"'))
    expect(textOf(pair)).toContain('Your procedure says Handbook.pdf, page 4 Two people decide.')
    // what no document says has no procedure
    const service = textOf(view(entry({ origins: [{ ...origin, kind: 'service', ref: 'shop' }] })))
    expect(service).toContain('Where it comes from the service shop, page 4')
    expect(service).not.toContain('Your procedure says')
    const says = Object.fromEntries((['object', 'link', 'read', 'rule', 'action'] as const).map((kind) => [kind, textOf(view(entry({ kind }))).match(/The agent (?:will|may) [a-z ]+?(?= [A-Z])/)?.[0]]))
    expect(says).toEqual({ object: 'The agent will know this', link: 'The agent will know this', read: 'The agent may look this up', rule: 'The agent will decide like this', action: 'The agent will do this' })
  })

  test('a question and a guess lead to the field that they are about, for who decides; a warning is only read', () => {
    const point = (kind: 'question' | 'guess' | 'warning', field?: string) => ({ kind, code: kind, risk: 'high' as const, text: 'How much in a day?', ...(field && { field }) })
    const one = entry({ open: [point('question', 'limit.max'), point('guess'), point('warning', 'limit')] })
    const asked = view(one, { onAnswer: () => {} })
    expect([...asked.matchAll(/data-answer-point="([^"]*)"[^>]*>([^<]+)</g)].map(([, field, words]) => [field, words])).toEqual([['limit.max', 'Answer it'], ['', 'Change it']])
    expect(view(one)).not.toContain('data-answer-point')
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

  test('approved words in a file that does not say so: what happened, and both ways out of it', () => {
    const one = entry({ approved: { by: OLIVIA, others: [], at: AT, tested: true, note: null, changes: [] }, rejectMeans: 'back' })
    expect(textOf(view(one))).toContain('These words are approved, but the file does not say so any more')
    expect(buttonsOf(decisions(one))).toEqual(['approve', 'change', 'reject', 'give', 'stop', 'note', 'later'])
    // an approved entry and an outdated one say the same words as their approval too, and have sentences of their own
    for (const state of ['approved', 'outdated'] as const) expect(textOf(view({ ...one, state }))).not.toContain('the file does not say so')
  })

  test('several people who approved it, by their names, also when one of them has left', () => {
    const mia = { id: IDS.user, name: 'Mia' }
    const approved = { by: OLIVIA, others: [mia, { id: IDS.acme, name: null }], at: AT, tested: true, note: null, changes: [] }
    expect(textOf(view(entry({ state: 'approved', approved })))).toContain('Before that, it was approved by: Mia, Somebody who is not here any more.')
    expect(textOf(view(entry({ state: 'approved', approved: { ...approved, others: [] } })))).not.toContain('Before that')
  })

  test('why it cannot be approved, for somebody who decides; one sentence for somebody who does not', () => {
    const blocked = entry({ owner: 'person:mia@acme.test', ownerPerson: { id: IDS.user, name: 'Mia' }, blocks: ['other_owner', 'not_complete'], problems: [{ path: ['table', 'rows'], message: 'There is no row.' }] })
    const markup = view(blocked)
    expect(markup).toContain('data-entry-blocks="other_owner not_complete"')
    expect(textOf(markup)).toContain('It belongs to Mia. Only they can approve it')
    expect(textOf(markup)).toContain('The table that decides, rows: There is no row.')
    const reader = view(entry({ blocks: ['no_right', 'no_owner'], owner: null }), { mayDecide: false })
    expect(reader).not.toContain('data-entry-blocks')
    expect(textOf(reader)).toContain('Only owners, admins and Studio approvers can approve entries.')
    expect(reader).not.toMatch(/data-(decide|open)=/)
  })

  test('a person who is responsible has their name in what an entry says, and nobody reads an id', () => {
    const owner = `person:${IDS.user}`
    const base = entry()
    const said = textOf(view(entry({ owner, ownerPerson: { id: IDS.user, name: 'Mia' }, content: { ...base.content, owner } })))
    expect(said).toContain('Who is responsible Mia')
    expect(said).not.toContain(IDS.user)
    // somebody whose name this page does not know
    expect(textOf(view(entry({ owner, ownerPerson: null, content: { ...base.content, owner } })))).toContain('Who is responsible a person who works here')
  })

  test('the approved version and what is different since, and what a program found, with what to do about it', () => {
    const base = entry()
    const one = entry({
      state: 'draft', approved: { by: OLIVIA, others: [], at: AT, tested: true, note: null, changes: [{ path: ['title'], before: 'Before', after: base.title }] }, rejectMeans: 'back',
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
    const approved = { by: OLIVIA, others: [], at: AT, tested: true, note: null, changes: [] }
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
      // a variant has neither a description nor days of its own
      expect(fields.length, from).toBeGreaterThan(kind === 'variant' ? 1 : 3)
      expect(new Set(fields).size, from).toBe(fields.length)
      for (const id of fields) expect(markup, `${from} ${id}`).toContain(`for="${id}"`)
      expect(fields.join('')).not.toMatch(/\s/)
      expect(textOf(markup), from).not.toMatch(RAW)
    }
  })
})
describe('a change that somebody wrote before', () => {
  const RULE = EXAMPLES.find(({ from }) => from === 'refund/refund-allowed.yaml')!
  const one = entry({ kind: RULE.kind, content: RULE.content })
  const form = (more: Partial<ComponentProps<typeof ChangeForm>>) => html(<ChangeForm entry={one} busy={false} onSave={() => {}} onCancel={() => {}} {...more} />)
  const title = { path: ['title'], place: '', value: 'My title' }

  test('stands in the form again', () => {
    const markup = form({ first: { whole: null, values: [title], text: null } })
    expect(markup).toContain('value="My title"')
    expect(markup).not.toContain('data-written-before')
    expect(form({ first: { whole: null, values: [], text: 'title: Mine' } })).toContain('title: Mine</textarea>')
  })
  test('on an entry that somebody else changed says so, and names what has no place any more', () => {
    const gone = { path: ['table', 'rows', 7, 'then'], place: 'rows, paid, then', value: 'yes' }
    const said = textOf(form({ isOlder: true, first: { whole: null, values: [title, gone], text: null } }))
    expect(said).toContain('You wrote this before the entry was changed. Read the entry again before you go on. This part')
    expect(said).toContain('was left out: The table that decides, rows, paid, then.')
    expect(said).not.toMatch(RAW)
    // as text it takes the place of the whole entry
    expect(textOf(form({ isOlder: true, first: { whole: null, values: [], text: 'title: Mine' } }))).toContain('takes the place of that change')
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

  test('an entry that has the approval of whoever looks says that somebody else is next, and no other one does', () => {
    const { entries: _entries, next: _next, ...about } = list(MIXED)
    const page = listed(MIXED, {}, { about: { ...about, approvedByYou: { total: 1, keys: [{ kind: 'action', id: 'pay' }] } } })
    expect([...page.matchAll(/data-with-others/g)]).toHaveLength(1)
    const row = page.slice(page.indexOf('data-map-row="action/pay"'), page.indexOf('data-map-row="rule/limit"'))
    expect(textOf(row)).toContain('Has your approval, waits for that of somebody else')
    expect(listed(MIXED)).not.toContain('data-with-others')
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

describe('a file for the map', () => {
  const draft = { kind: 'object', content: { id: 'invoice', title: 'Invoice', source: { kind: 'database', ref: 'shop' } }, open: [], sources: [], writtenBy: { kind: 'program', name: 'from-sql' } }
  const file = (entries: unknown, more: object = {}) => JSON.stringify({ ...more, entries })
  const draftsOf = (text: string) => {
    const found = readMapFile(text)
    return found?.kind === 'drafts' ? found.body : null
  }
  test('with drafts gives what the service takes, with the program that found them', () => {
    expect(draftsOf(file([draft], { madeAt: AT, objects: 5 }))).toEqual({ from: 'from-sql', entries: [{ kind: 'object', content: draft.content as never, open: [] }] })
    expect(draftsOf(file([draft, { ...draft, writtenBy: { kind: 'program', name: 'from-openapi' } }]))?.from).toBe('draft-map')
    expect(draftsOf(file([{ ...draft, writtenBy: { kind: 'person', name: 'Mia' }, open: undefined }]))?.from).toBe('draft-map')
  })
  test('says how many of them name nobody and no day', () => {
    const { owner, valid } = { owner: 'role:shop-lead', valid: { from: '2027-01-01', until: null } }
    const with_ = (more: object) => ({ ...draft, content: { ...draft.content, ...more } })
    expect(missingIn(draftsOf(file([draft, with_({ owner }), with_({ valid }), with_({ owner, valid }), with_({ owner })]))!)).toEqual({ owner: 2, days: 3, clock: 0 })
    expect(missingIn(draftsOf(file([with_({ owner, valid })]))!)).toEqual({ owner: 0, days: 0, clock: 0 })
    // a table that agents may ask and that holds a time: by which clock does its day begin?
    const time = { fields: { placed_at: { type: 'string', format: 'date-time' } } }
    const asked = (more: object = {}) => ({ questions: { connection: 'warehouse', rows: [], ...more } })
    expect(missingIn(draftsOf(file([with_({ owner, valid, ...time, ...asked() }), with_({ owner, valid, ...time, ...asked({ time_zone: 'UTC' }) }), with_({ owner, valid, ...time }), with_({ owner, valid, ...asked() })]))!)).toEqual({ owner: 0, days: 0, clock: 1 })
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
  const checked = { kind: 'object', id: 'invoice', digest: DIGEST('a'), results: [{ name: 'key', outcome: 'failed', note: '2 of 300 rows share theirs.' }] }
  const results = (more: object = {}, entries: unknown = [checked]) => JSON.stringify({ format: 'nexgile.map-checks/1', from: 'map-check', at: AT, entries, ...more })
  test('with the results of checks gives what the service takes', () => {
    expect(readMapFile(results())).toEqual({ kind: 'checks', body: { from: 'map-check', at: AT, entries: [checked as never] } })
  })
  test('with results of another format, or with something that is no result, is not read as far as it goes', () => {
    for (const text of [results({ format: 'nexgile.map-checks/2' }), results({ format: 5 }), results({}, []), results({}, [{ ...checked, digest: 'x' }]), results({}, [checked, checked]), results({}, [{ ...checked, state: 'approved' }]), results({ at: 'today' })]) expect(readMapFile(text), text).toBeNull()
  })
  test('the browser knows the format that the command writes', () => {
    expect(readFileSync(join(import.meta.dirname, '../../../../../../packages/agent-ontology/src/checks/results-file.ts'), 'utf8')).toContain(`RESULTS_FORMAT = '${RESULTS_FORMAT}'`)
  })
  test('any other file is none, and breaks nothing', () => {
    for (const text of ['', 'x', '{', 'null', '[]', '5', '{}', file(null), file({}), file([]), file([null]), file(['x']), file([{ kind: 'dream', content: {} }]), file([{ kind: 'object', content: 5 }]), file([{ ...draft, writtenBy: { kind: 'program', name: 'Not a name!' } }]), '\u0000PNG']) expect(draftsOf(text), text).toBeNull()
  })

  test('what was taken is said in numbers, and each result that was not with its reason', () => {
    const say = (said: Partial<StudioMapChecked>) => textOf(html(<Checked said={{ passed: 0, failed: 0, notKnown: 0, leftOut: 0, notTaken: [], ...said }} />))
    expect(say({ passed: 1_212, failed: 1, notKnown: 2 })).toBe(' The results stand beside their entries. 1,212 entries passed every check 1 entry failed a check. Open it to see why 2 entries could not be checked completely ')
    const left = say({ leftOut: 53, notTaken: STUDIO_MAP_LEFT_OUT.map((why) => ({ kind: 'read', id: `list-${why}`, why })) })
    expect(left).toStartWith(' No result was taken in. ')
    for (const why of STUDIO_MAP_LEFT_OUT) expect(left).toContain(`${i18n.t(`studio.map.results.leftOut.${why}`)} Lookup list-${why} `)
    expect(left).toContain('50 more were not taken in.')
    expect(left).not.toMatch(RAW)
  })
})

test('a refusal of one of several entries is said beside it, for every reason', () => {
  for (const reason of STUDIO_MAP_REFUSALS) expect(textOf(html(i18n.t(`studio.map.refused.${reason}`, { name: 'Mia', decision: 'approved', time: 'now', max: 5 }))), reason).not.toMatch(RAW)
})
