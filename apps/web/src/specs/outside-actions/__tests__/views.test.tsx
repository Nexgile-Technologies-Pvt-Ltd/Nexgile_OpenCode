/**
 * NXT-1 in the web app, rendered with `react-dom/server` and the real English strings: the list by system, one entry whole, exactly what is
 * written there, and the switches of the organisation. The requests, the question before a yes and the ticks run in the browser
 * (`e2e/specs/specs-outside-actions.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { OUTSIDE_ACTION_KINDS, type OutsideAction, type OutsideActionKinds, type OutsideList } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { OutsideKindsView } from '../../../settings/OutsideActionsPanel'
import { en, render, textOf } from '../../__tests__/fixtures'
import { EntryCard } from '../EntryCard'
import { firstTicks, NO_TICKS, ticksOf, type Draft } from '../model'
import { ListView } from '../OutsideListPage'
import { Exactly } from '../parts'
import { answer, changed, comment, entry, EVIL, ID, JIRA, list, page, PLACE, still } from './cases'

// dates and numbers are written with the texts of the app
setupI18n()

const noop = () => {}
const said = (key: string, values?: Record<string, unknown>) => en(`specs.outsideActions.${key}`, values)
const ORG = { orgId: ID(1), slug: 'acme', role: 'editor' } as unknown as CurrentOrg
const all$ = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1])
/** What stands between two markers of one row. */
const rowOf = (html: string, name: string) => textOf(html.split(`data-outside-row="${name}"`)[1]?.split('</dd>')[0] ?? '')

const shown = (of: OutsideList, { entryId = null, mayAllow = false, ticked = ticksOf(of.entries, NO_TICKS) }: { entryId?: string | null; mayAllow?: boolean; ticked?: ReadonlySet<string> } = {}) =>
  render(<ListView org={ORG} list={of} open={still()} at={PLACE} entryId={entryId} ticked={ticked} mayAllow={mayAllow} onEntry={noop} onTick={noop} onAccount={noop} />)
const card = (e: OutsideAction, { draft = null, of = list([e]), open = still() }: { draft?: Draft | null; of?: OutsideList; open?: ReturnType<typeof still> } = {}) =>
  render(<EntryCard entry={e} list={of} at={PLACE} open={open} draft={draft} headingId="h" onDraft={noop} />)

describe('the list', () => {
  test('by system, with the number of each; what is done here comes last', () => {
    const html = shown(list([answer(7), entry(1), changed(2), page(3)]))
    expect(all$(html, 'data-outside-system')).toEqual(['Jira', 'Confluence', ''])
    expect([...html.matchAll(/<h2 id="[^"]*-[^"]*"[^>]*>(.*?)<\/h2>/g)].map((m) => textOf(m[1]!)).slice(0, 3)).toEqual(['Jira 2', 'Confluence 1', `${said('here')} 1`])
  })

  test('a box for each one that can be done, ticked as the page ticks it; none for what cannot be done or is done', () => {
    const entries = [entry(1), entry(2, { askedThere: true }), entry(3, { state: 'done', allowed: ['back'] }), entry(4, { hindrance: 'no_account', allowed: ['change', 'leave_out'] })]
    const html = shown(list(entries))
    expect(all$(html, 'data-outside-tick')).toEqual([ID(1), ID(2)])
    expect(html.match(/<input type="checkbox"[^>]*checked=""/g)).toHaveLength(1)
    // each box is named by the line that it stands before
    const names = all$(html, 'aria-labelledby').filter((id) => id!.endsWith('-name'))
    for (const id of names) expect(html).toContain(`id="${id}"`)
    expect(names).toHaveLength(2)
  })

  test('who only reads has no box and no notice about what they could connect', () => {
    const reads = [entry(1, { allowed: [], hindrance: 'no_account' }), page(2, { allowed: [], hindrance: 'no_account' })]
    const html = shown(list(reads, { canLook: false }))
    expect(html).not.toContain('type="checkbox"')
    expect(html).not.toContain('data-outside-hindered')
    expect(html).not.toContain('data-outside-act')
  })

  test('what keeps some from being done is said once, with a button for it, and the settings for who may change them', () => {
    const allowed: OutsideAction['allowed'] = ['change', 'leave_out']
    const entries = [entry(1, { hindrance: 'no_account', allowed }), changed(2, { hindrance: 'no_account', allowed }), comment(3, { hindrance: 'kind_not_allowed', allowed })]
    const html = shown(list(entries))
    expect(all$(html, 'data-outside-hindered')).toEqual(['no_account', 'kind_not_allowed'])
    expect(all$(html, 'data-outside-connect')).toEqual([JIRA])
    expect(html).not.toContain('/settings/connections#outside-actions')
    expect(shown(list(entries), { mayAllow: true })).toContain('/o/acme/settings/connections#outside-actions')
  })

  test('the first one is open beside the list, or the one of the address', () => {
    const entries = [entry(1), page(2)]
    expect(all$(shown(list(entries)), 'data-outside-card')).toEqual([ID(1)])
    const second = shown(list(entries), { entryId: ID(2) })
    expect(all$(second, 'data-outside-card')).toEqual([ID(2)])
    expect(second.split('aria-current="true"')).toHaveLength(2)
    expect(all$(shown(list(entries), { entryId: ID(99) }), 'data-outside-card')).toEqual([ID(1)])
  })

  test('texts of other systems are only text', () => {
    const html = shown(list([entry(1, { content: { ...entry(1).content, title: EVIL, text: EVIL }, short: EVIL, why: EVIL, account: EVIL, source: { ...entry(1).source, name: EVIL, quote: EVIL } })]))
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  test('1,000 entries', () => {
    const many = Array.from({ length: 1_000 }, (_, i) => entry(i + 1))
    const html = shown(list(many), { ticked: new Set(firstTicks(many)) })
    expect(all$(html, 'data-outside-entry')).toHaveLength(1_000)
    expect(html.match(/checked=""/g)).toHaveLength(50)
  })
})

describe('exactly what is written there', () => {
  test('a new ticket: its title and its text, letter for letter', () => {
    const e = entry(1, { content: { ...entry(1).content, title: '  Zwei Räume & <b>', text: 'one\n\n- two\n' } })
    const html = render(<Exactly entry={e} />)
    expect(html).toContain('data-outside-title="">  Zwei Räume &amp; &lt;b&gt;</p>')
    expect(html).toContain('data-outside-text="">one\n\n- two\n</p>')
  })

  test('a change: what stands there now is folded away in the card, and open in the question before a yes', () => {
    const e = changed(12, { content: { ...changed(12).content, title: 'Refunds, 30 days', status: { id: '3', name: 'Done' } }, there: { ...changed(12).there!, title: 'Refunds', status: { id: '1', name: 'Open' } } })
    const folded = render(<Exactly entry={e} />)
    const whole = render(<Exactly entry={e} isWhole />)
    expect(folded).toContain('<details')
    expect(whole).not.toContain('<details')
    for (const html of [folded, whole]) for (const words of ['Refunds are possible for 14 days.', 'Refunds are possible for 30 days.', 'Refunds, 30 days', said('card.statusFromTo', { was: 'Open', now: 'Done' })]) expect(textOf(html)).toContain(words)
  })

  test('a page: the words that go, or those behind which the new ones stand', () => {
    const instead = render(<Exactly entry={page(1)} isWhole />)
    expect(textOf(instead)).toContain(said('card.instead'))
    expect(instead).toMatch(/data-outside-there="passage">Up to 14 days\.</)
    const behind = render(<Exactly entry={page(1, { content: { ...page(1).content, was: null, after: 'The rules' } })} isWhole />)
    expect(textOf(behind)).toContain(said('card.behind'))
    expect(behind).toMatch(/data-outside-there="passage">The rules</)
  })
})

describe('one entry', () => {
  test('where, as whom, on what it rests, what happens when nobody does it, and whether there is a way back', () => {
    const html = card(entry(1))
    expect(rowOf(html, 'where')).toContain('Shop, Task')
    expect(rowOf(html, 'as')).toContain('Eddie Editor')
    expect(rowOf(html, 'source')).toContain('1:32')
    expect(rowOf(html, 'source')).toContain('Somebody makes a report of all refunds.')
    expect(rowOf(html, 'nothing')).toContain('Finance goes on counting by hand.')
    expect(rowOf(html, 'back')).toContain(said('back.create'))
    expect(all$(html, 'data-outside-act')).toEqual(['leave_out'])
    expect(html).toContain('data-outside-edit')
  })

  test('without an account it says so; an answer to feedback needs none', () => {
    expect(rowOf(card(entry(1, { account: null, hindrance: 'no_account' })), 'as')).toContain(said('card.noAccount'))
    expect(card(answer(7))).not.toContain('data-outside-row="as"')
  })

  test('a link out of here opens in a tab of its own, one of here does not', () => {
    const html = card(changed(12))
    expect(html).toMatch(/<a href="https:\/\/shop\.atlassian\.test\/browse\/SHOP-12" target="_blank" rel="noopener noreferrer"/)
    expect(html).not.toMatch(/<a href="\/o\/[^>]*target=/)
  })

  test('afterwards: what became of it, the words of the other system, and only the buttons that work', () => {
    const failed = card(entry(1, { state: 'failed', reason: 'refused_there', words: "Field 'due date' is required.", allowed: ['again', 'leave_out'] }))
    expect(failed).toContain('data-outside-outcome="bad"')
    expect(textOf(failed)).toContain(said('card.said', { system: 'Jira', words: "Field 'due date' is required." }))
    expect(all$(failed, 'data-outside-act')).toEqual(['leave_out', 'again'])
    const done = card(changed(2, { state: 'done', allowed: ['back'], doneAt: '2026-12-23T10:00:00.000Z', approvedBy: { id: ID(1), name: 'Eddie Editor' }, result: { key: 'SHOP-2', url: null, isAsSeen: true } }))
    expect(all$(done, 'data-outside-act')).toEqual(['back'])
    expect(done).not.toContain('data-outside-edit')
    // what is over is not told as something that is still to come
    for (const words of ['card.asDone', 'card.thereBefore'] as const) expect(textOf(done)).toContain(said(words))
    for (const words of ['card.asWritten', 'card.thereNow', 'card.ifNothing'] as const) expect(textOf(done)).not.toContain(said(words))
    expect(textOf(card(page(3, { state: 'done', allowed: ['back'] })))).toContain(said('card.insteadDone'))
    const unsure = textOf(card(entry(1, { state: 'unsure', reason: 'not_reached', allowed: ['again'] })))
    expect(unsure).toContain(said('act.againUnsure'))
    expect(unsure).toContain(said('card.againUnsure', { system: 'Jira' }))
  })

  test('the form has the fields of its kind, with the project and the type of a new ticket; what was typed stands in it', () => {
    const html = card(entry(1), { draft: { title: 'typed', text: 'typed too', trackerId: ID(700), typeId: '10002' } })
    expect(all$(html, ' name')).toEqual(['title', 'text'])
    expect(html).toContain('value="typed"')
    expect(html).toContain('>typed too</textarea>')
    expect(html).toMatch(/<option value="10002" selected="">Story<\/option>/)
    const only = card(comment(2), { draft: { title: '', text: '', trackerId: null, typeId: null } })
    expect(all$(only, ' name')).toEqual(['text'])
    expect(only).toContain('aria-invalid="true"')
    expect(textOf(only)).toContain(said('edit.empty'))
    expect(only).not.toContain('<select')
  })

  test('while a press is on its way no button can be pressed', () => {
    const html = card(entry(1), { open: still({ busy: { action: 'leave_out', entryId: ID(1) } as never }) })
    for (const button of html.match(/<button[^>]*>/g) ?? []) expect(button).toContain('disabled=""')
  })
})

describe('what the organisation allows', () => {
  const value = (on: readonly string[], canChange = true): OutsideActionKinds =>
    ({ kinds: OUTSIDE_ACTION_KINDS.map((kind) => ({ kind, isAllowed: on.includes(kind), allowedBy: on.includes(kind) ? { id: ID(1), name: 'Olivia Owner' } : null, allowedAt: on.includes(kind) ? '2026-12-23T09:00:00.000Z' : null })), canChange }) as OutsideActionKinds

  test('one switch for each kind; who allowed it stands there', () => {
    const html = render(<OutsideKindsView value={value(['ticket_create'])} busy={null} problem={null} onChange={noop} />)
    expect(all$(html, 'data-outside-kind')).toEqual([...OUTSIDE_ACTION_KINDS])
    expect(html).toContain('data-outside-kinds="1"')
    expect(textOf(html)).toContain('Olivia Owner')
    for (const id of all$(html, ' for')) expect(html).toContain(`id="${id}"`)
  })

  test('who may not change them sees them, and why they cannot', () => {
    const html = render(<OutsideKindsView value={value([], false)} busy={null} problem={null} onChange={noop} />)
    expect(textOf(html)).toContain(said('kinds.readOnly'))
    expect(html.match(/<input[^>]*disabled=""/g)).toHaveLength(OUTSIDE_ACTION_KINDS.length)
  })
})
