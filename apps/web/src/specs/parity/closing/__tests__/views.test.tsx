/** RPL-9: what the page for closing an old system shows: the points for editors and readers, the proposal, the later dates, and the project that was switched off. */
import { describe, expect, test } from 'bun:test'
import { createElement, type ComponentProps } from 'react'
import { NO_CLOSING_DETAILS, type ClosingDate, type ClosingPoint } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { SwitchedOffBadge, SwitchedOffLine, SwitchedOffNote } from '../../../components/SwitchedOff'
import { ClosedNote, DateList, PointList, Progress, Proposal } from '../parts'
import { AT, date, EVIL, feed, ID, ME, OTHER, point, proof } from './fixtures'

const nothing = () => {}
const count = (html: string, attribute: string) => [...html.matchAll(new RegExp(`${attribute}(?=[="\\s>])`, 'g'))].length
const points = (list: ClosingPoint[], over: Partial<ComponentProps<typeof PointList>> = {}) =>
  render(createElement(PointList, { points: list, mayEdit: true, closed: false, busy: false, me: ID.me, orgSlug: 'acme', projectKey: 'SHOP', onEdit: nothing, onProve: nothing, onConfirm: nothing, onDelete: nothing, ...over }))
const dates = (list: ClosingDate[], over: Partial<ComponentProps<typeof DateList>> = {}) =>
  render(createElement(DateList, { dates: list, points: [point()], mayKeep: true, mayAdd: true, alone: false, busy: false, me: ID.me, onAdd: nothing, onDone: nothing, onEdit: nothing, onDelete: nothing, onConfirm: nothing, ...over }))

describe('the points', () => {
  test('say what is known, what nobody knows, who looks after them and where they were found', () => {
    const source = { documentId: ID.document, projectKey: 'OLD', title: 'Archive rules', kind: 'steering', specSlug: null, name: 'archive', quote: 'Invoices are kept ten years.' }
    const html = points([point({ note: 'Two\nlines', unknown: 'Who pays for the archive.', owner: OTHER, item: { id: ID.item, key: 'SHOP-12', title: 'Close Old shop: Invoices', type: 'task', status: 'todo', assignee: null } as never, sources: [source, { ...source, kind: 'requirements', specSlug: 'invoices', name: null }, { ...source, name: null }] })])
    const text = textOf(html)
    for (const words of ['Kept for', '10 years', 'Archive shelf 4', 'Not known yet: Who pays for the archive.', 'Looked after by Olivia Owner', 'SHOP-12', 'Invoices are kept ten years.', 'No proof yet']) expect(text).toContain(words)
    // what nobody filled in is not shown as an empty line
    expect(text).not.toContain('Who can read it')
    expect(html).toContain('href="/o/acme/specs/OLD/s/invoices/requirements"')
    expect(count(html, 'data-closing-source')).toBe(3)
  })
  test('text of people is text', () => {
    const html = points([point({ name: EVIL, note: EVIL, unknown: EVIL, details: { ...NO_CLOSING_DETAILS, why: EVIL }, proof: proof({ text: EVIL }) })])
    expect(html).not.toContain('<img')
  })
  test('a reader reads them, and changes nothing', () => {
    const html = points([point(), feed({ proof: proof(), done: true })], { mayEdit: false })
    expect(html).not.toContain('<button')
    expect(textOf(html)).toContain('Read 20 invoices from the archive.')
  })
  test('the second person is asked, never the one who gave the proof', () => {
    const waits = points([point({ proof: proof({ by: OTHER }) })])
    expect(waits).toContain('data-closing-confirm')
    expect(waits).toContain('aria-label="I checked it: Invoices"')
    expect(textOf(waits)).toContain('Waits for a second person')
    expect(points([point({ proof: proof({ by: ME }) })])).not.toContain('data-closing-confirm')
    const done = points([point({ proof: proof({ by: ME }), second: { by: OTHER, at: AT }, done: true })])
    expect(done).not.toContain('data-closing-confirm')
    expect(textOf(done)).toContain('Checked by Olivia Owner')
  })
  test('a link opens in a tab of its own, a file by its name, and one that never came is said', () => {
    const link = points([feed({ proof: proof({ kind: 'link', text: 'https://wiki.example.test/off' }), done: true })])
    expect(link).toContain('<a href="https://wiki.example.test/off" target="_blank" rel="noopener noreferrer nofollow"')
    const file = { id: ID.file, name: 'record.pdf', sizeBytes: 2_048, contentType: 'application/pdf', url: '/api/v1/file' } as never
    expect(textOf(points([feed({ proof: proof({ kind: 'file', file }), done: true })]))).toContain('record.pdf')
    expect(textOf(points([feed({ proof: proof({ kind: 'file' }) })]))).toContain('The file is missing')
  })
  test('once the system is closed only a missing proof can still come', () => {
    const html = points([point(), feed({ proof: proof(), done: true })], { closed: true })
    expect(count(html, 'data-closing-prove')).toBe(1)
    for (const none of ['data-closing-edit', 'data-closing-delete']) expect(html).not.toContain(none)
  })
  test('somebody whose account is gone is someone', () => {
    expect(textOf(points([point({ proof: proof({ by: { userId: null, name: null } }) })]))).toContain('someone,')
  })
})

describe('how far it is', () => {
  test('counts what is done; an empty list has no bar', () => {
    expect(textOf(render(createElement(Progress, { points: [point(), feed({ done: true })] })))).toContain('1 of 2 points are done')
    expect(render(createElement(Progress, { points: [] }))).toContain('width:0%')
  })
  test('a closed system says since when, by whom, why, and what is still open', () => {
    const closed = { on: '2026-12-20', reason: `Nobody at the warehouse answers ${EVIL}`, by: OTHER, at: AT }
    const html = render(createElement(ClosedNote, { closed, name: 'Old shop', open: 1, readOnly: true }))
    const text = textOf(html)
    for (const words of ['Old shop was switched off on', 'Closed by Olivia Owner', 'can only be read', 'Closed with open points: Nobody at the warehouse', '1 point still has no proof']) expect(text).toContain(words)
    expect(html).not.toContain('<img')
    const calm = render(createElement(ClosedNote, { closed: { ...closed, reason: null }, name: 'Old shop', open: 0, readOnly: false }))
    for (const none of ['data-closing-reason', 'data-closing-left', 'can only be read']) expect(calm).not.toContain(none)
  })
})

describe('what the agent proposes', () => {
  const proposal = { id: ID.proposal, at: AT, points: [{ kind: 'job' as const, name: 'Nightly export', note: 'Runs at 2:00', sources: [] }, { kind: 'data_keep' as const, name: 'Invoices of ten years', fills: ID.data, keepYears: 10, sources: [{ documentId: ID.document, projectKey: 'OLD', title: 'Archive rules', kind: 'steering', specSlug: null, name: null, quote: EVIL }] }] }
  const html = (mayEdit: boolean, proof: ClosingPoint['proof'] = null) => render(createElement(Proposal, { proposal, points: [point({ proof })], mayEdit, busy: false, orgSlug: 'acme', onAccept: nothing, onRefuse: nothing }))
  test('each point can be left out, and says what it adds to', () => {
    expect(textOf(html(true))).toContain('The agent proposes 2 points')
    expect(textOf(html(true))).toContain('Adds to “Invoices”')
    // one that is proved stays as it is
    expect(textOf(html(true, { kind: 'text', text: 'Seen', file: null, by: ME, at: AT }))).not.toContain('Adds to')
    expect(html(true)).toContain('aria-label="Take Nightly export"')
    expect(html(true)).toContain('data-closing-accept="2"')
    expect(html(true)).not.toContain('<img')
  })
  test('a reader reads it, and answers nothing', () => {
    for (const none of ['type="checkbox"', '<button']) expect(html(false)).not.toContain(none)
    expect(textOf(html(false))).toContain('Nightly export')
  })
})

describe('the later dates', () => {
  const check = { id: ID.check, dueOn: '2026-12-20', worked: false, note: 'The tape cannot be read.', by: OTHER, at: AT, second: null }
  test('say what, when, how often and whom they ask, with what was written down', () => {
    const text = textOf(dates([date({ due: true, checks: [check] })]))
    for (const words of ['Read a sample from the archive: Invoices', 'Due', 'every year', 'asks: Owners and admins', 'for Invoices', 'What was written down (1 time)', 'It did not work', 'The tape cannot be read.']) expect(text).toContain(words)
    expect(textOf(dates([date({ everyYears: 3 })]))).toContain('every 3 years')
    // in a personal space every role is the same person
    expect(textOf(dates([date()], { alone: true }))).not.toContain('asks:')
    expect(textOf(dates([date({ everyYears: null })]))).not.toContain('every')
  })
  test('one with something written down is not deleted, and one that is done stays', () => {
    expect(dates([date()])).toContain('data-closing-date-delete')
    expect(dates([date({ checks: [check] })])).not.toContain('data-closing-date-delete')
    const done = dates([date({ doneOn: '2026-12-20', checks: [{ ...check, worked: true }] })])
    for (const none of ['data-closing-date-done', 'data-closing-date-edit', 'data-closing-date-confirm']) expect(done).not.toContain(none)
  })
  test('data that was deleted waits for somebody else', () => {
    const waits = (by: typeof ME) => dates([date({ kind: 'delete', everyYears: null, doneOn: '2026-12-20', waitsForSecond: true, checks: [{ ...check, worked: true, by }] })])
    expect(waits(OTHER)).toContain('data-closing-date-confirm')
    expect(waits(ME)).not.toContain('data-closing-date-confirm')
    expect(textOf(waits(ME))).toContain('Waits for a second person')
  })
  test('a reader reads them; a point that was deleted is not named', () => {
    expect(dates([date()], { mayKeep: false, mayAdd: false })).not.toContain('<button')
    expect(textOf(dates([date({ pointId: null })]))).not.toContain('for Invoices')
    expect(textOf(dates([]))).toContain('There are no later dates.')
  })
})

describe('the project of a system that was switched off', () => {
  test.each([SwitchedOffNote, SwitchedOffLine])('%p says the day and what replaced it, with the way there', (Note) => {
    const html = render(createElement(Note, { orgSlug: 'acme', switchedOff: { on: '2026-12-20', replacedBy: { key: 'SHOP', name: `New ${EVIL}`, planId: ID.plan } } }))
    expect(textOf(html)).toMatch(/Switched off on .*2026.*; replaced by New/)
    expect(html).toContain('href="/o/acme/specs/SHOP"')
    expect(html).toContain(`href="/o/acme/specs/SHOP/parity?plan=${ID.plan}&amp;view=closing"`)
    expect(html).not.toContain('<img')
  })
  test.each([SwitchedOffNote, SwitchedOffLine])('%p leads nobody to a list of what was done that they cannot open (#2550)', (Note) => {
    const html = render(createElement(Note, { orgSlug: 'acme', switchedOff: { on: '2026-12-20', replacedBy: { key: 'SHOP', name: 'New shop' } } }))
    expect(html).toContain('href="/o/acme/specs/SHOP"')
    expect(html).not.toContain('/parity')
  })
  test.each([SwitchedOffNote, SwitchedOffLine])('%p does not name what replaced it for who may not see it', (Note) => {
    const html = render(createElement(Note, { orgSlug: 'acme', switchedOff: { on: '2026-12-20', replacedBy: null } }))
    expect(html).not.toContain('<a ')
    expect(textOf(html)).toContain('This project can only be read, searched and exported.')
    expect(textOf(render(createElement(SwitchedOffBadge, { switchedOff: { on: '2026-12-20' } })))).toContain('Switched off on')
  })
})
