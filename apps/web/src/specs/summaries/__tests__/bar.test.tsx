/**
 * PGE-7: what one document has in its bar in place of what every document has, what goes into the menu then, and what a new chat offers
 * beside a one-page summary. The presses need a browser.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { render } from '../../__tests__/fixtures'
import { SpecStarters } from '../../agent/chat/SpecStarters'
import { DocumentMenu, DocumentMenuContext, type OwnBar } from '../../editor/document-menu'
import { DocumentPageBar, type DocumentBar } from '../../editor/DocumentPageBar'
import { mayHaveSummary } from '..'
import { isOnePage, openOnePage } from '../open-page'

const bar: DocumentBar = { title: 'Shop on one page', fact: 'Product document, changed now', actions: [{ id: 'connections', label: 'Connections', onSelect: () => {} }, { id: 'share', label: 'Share', onSelect: () => {} }] }
const OWN: OwnBar = { id: 'one-page', state: { label: 'Draft', tone: 'wait' }, fact: 'From 9 pages, today', buttons: [{ id: 'one-page-pdf', label: 'PDF', onSelect: () => {} }, { id: 'one-page-right', label: 'This is right', primary: true, onSelect: () => {} }] }
const drawn = (own: OwnBar | null) => {
  const menu = new DocumentMenu()
  if (own) menu.ownBar.give('one-page', [own])
  return render(<DocumentMenuContext.Provider value={menu}><DocumentPageBar bar={bar} /></DocumentMenuContext.Provider>)
}
const inBar = (html: string) => ['PDF', 'This is right', 'Connections', 'Share'].filter((label) => new RegExp(`<button[^>]*data-bar-part[^>]*>(?:(?!</button>).)*${label}`).test(html))

describe('the bar of a document', () => {
  test('without anything of its own is as before', () => {
    const html = drawn(null)
    expect(inBar(html)).toEqual(['Connections', 'Share'])
    expect(html).toContain('Product document, changed now')
  })
  test('of a summary says that it is a draft and has its two buttons', () => {
    const html = drawn(OWN)
    expect(inBar(html)).toEqual(['PDF', 'This is right'])
    expect(html).toContain('From 9 pages, today')
    expect(html).toContain('Draft')
    expect(html).not.toContain('changed now')
  })
  test('with one button of its own keeps the first of the others', () => {
    expect(inBar(drawn({ ...OWN, buttons: OWN.buttons.slice(0, 1) }))).toEqual(['PDF', 'Connections'])
  })
  test('of a page that is made to be sent to somebody has Share from the start, and a reader who may not share it loses nothing', () => {
    // a draft: the PDF is in the menu
    expect(inBar(drawn({ ...OWN, ahead: 'share', yields: 'one-page-pdf' }))).toEqual(['This is right', 'Share'])
    // somebody said that it is right, or this person may not say it
    expect(inBar(drawn({ ...OWN, buttons: OWN.buttons.slice(0, 1), ahead: 'share', yields: 'one-page-pdf' }))).toEqual(['PDF', 'Share'])
    expect(inBar(drawn({ ...OWN, ahead: 'somewhere', yields: 'one-page-pdf' }))).toEqual(['PDF', 'This is right'])
    expect(inBar(drawn({ ...OWN, buttons: OWN.buttons.slice(0, 1), ahead: 'somewhere', yields: 'one-page-pdf' }))).toEqual(['PDF', 'Connections'])
  })
})

describe('where a summary can be', () => {
  const on = { specId: null, kind: 'product' } as const
  test('a spec and a product page, for who sees the whole project', () => {
    expect(mayHaveSummary(on)).toBe(true)
    expect(mayHaveSummary({ specId: 's1', kind: 'requirements' })).toBe(true)
    for (const kind of ['steering', 'system_design', 'feature', 'skill', 'knowledge'] as const) expect([kind, mayHaveSummary({ ...on, kind })]).toEqual([kind, false])
    expect([mayHaveSummary({ ...on, shared: true }), mayHaveSummary({ ...on, guest: true }), mayHaveSummary({ ...on, part: true })]).toEqual([false, false, false])
  })
})

describe('the page that is open', () => {
  const closes: Array<() => void> = []
  afterEach(() => {
    for (const close of closes.splice(0)) close()
  })
  test('is one for as long as its page is there; an older page that closes late closes nothing', () => {
    const closeFirst = openOnePage('d1')
    expect([isOnePage('d1'), isOnePage('d2')]).toEqual([true, false])
    closes.push(openOnePage('d2'))
    closeFirst()
    expect([isOnePage('d1'), isOnePage('d2')]).toEqual([false, true])
  })
  test('a new chat offers to write a specification, on the server and beside every other page', () => {
    expect(render(<SpecStarters draft="" place={null} onDraft={() => {}} />)).toContain('data-spec-starter="existing"')
  })
})
