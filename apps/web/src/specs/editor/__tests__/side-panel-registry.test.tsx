/**
 * SPC-03 step 7: the page's extension points. Ids are unique (a second registration throws), registering returns the
 * function that removes it, a `visible` that throws hides the item and is reported, selection actions show only with
 * a selection, Suggesting waits for SPC-04's controller (one at most), and the side panel draws the registered tabs.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { DocumentToolbar, SelectionMenu } from '../DocumentActions'
import { registerSpecDocumentAction, refreshSpecSidePanels, registerSpecSidePanel, registerSuggestModeController, showSpecSidePanel, shownActions, suggestModeController, documentActions, sidePanels, isShown, useSpecSidePanelRequest, type SpecDocumentAction, type SpecDocumentContext, type SpecSidePanel } from '../registries'
import { SidePanel, outOfSight, shownPanels } from '../SidePanel'
import { render, textOf } from '../../__tests__/fixtures'

const ctx = (overrides: Partial<SpecDocumentContext> = {}): SpecDocumentContext => ({
  orgId: 'o1',
  projectId: 'p1',
  specId: 's1',
  documentId: 'd1',
  kind: 'requirements',
  editor: null,
  selection: null,
  allowed: ['document.read', 'document.edit'],
  mode: 'editing',
  ...overrides,
})

const action = (overrides: Partial<SpecDocumentAction> = {}): SpecDocumentAction => ({
  id: 'test.action',
  labelKey: 'specs.editor.mode.editing',
  placement: 'selection',
  visible: () => true,
  run: () => undefined,
  ...overrides,
})

const panel = (overrides: Partial<SpecSidePanel> = {}): SpecSidePanel => ({
  id: 'test.panel',
  titleKey: 'specs.editor.outline.title',
  component: () => createElement('p', { 'data-test-panel': '' }, 'panel body'),
  visible: () => true,
  ...overrides,
})

const cleanups: Array<() => void> = []
const keep = (remove: () => void) => {
  cleanups.push(remove)
  return remove
}
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

describe('a guest (SGN-2.2)', () => {
  test('sees only what is registered for guests, also on a shared document; a member sees the rest too', () => {
    const report = () => undefined
    const guest = ctx({ shared: true, guest: true })
    const items = [panel({ id: 'plain' }), panel({ id: 'shared', shared: true }), panel({ id: 'both', shared: true, guest: true }), panel({ id: 'hidden', shared: true, guest: true, visible: () => false })]
    const shown = (at: SpecDocumentContext) => items.filter(item => isShown(item, at, report)).map(item => item.id)
    expect([shown(guest), shown(ctx({ shared: true })), shown(ctx())]).toEqual([['both'], ['shared', 'both'], ['plain', 'shared', 'both']])
  })
})

describe('registering', () => {
  test('the same id twice throws; removing it frees the id', () => {
    const remove = registerSpecDocumentAction(action())
    expect(() => registerSpecDocumentAction(action())).toThrow('already registered')
    remove()
    keep(registerSpecDocumentAction(action()))
    expect(documentActions.list().map(a => a.id)).toEqual(['test.action'])
    keep(registerSpecSidePanel(panel()))
    expect(() => registerSpecSidePanel(panel())).toThrow('already registered')
  })

  test('ids are lower-case words with dots or hyphens, and an action needs a known placement', () => {
    expect(() => registerSpecDocumentAction(action({ id: 'Bad Id' }))).toThrow('lower-case')
    expect(() => registerSpecSidePanel(panel({ id: '' }))).toThrow('lower-case')
    expect(() => registerSpecDocumentAction(action({ id: 'sag.draft', placement: 'menu' as never }))).toThrow('placement')
    expect(documentActions.list()).toEqual([])
  })

  test('removing twice or after another registration changes nothing else', () => {
    const remove = registerSpecSidePanel(panel({ id: 'a' }))
    keep(registerSpecSidePanel(panel({ id: 'b' })))
    remove()
    remove()
    expect(sidePanels.list().map(p => p.id)).toEqual(['b'])
  })

  test('listeners hear each change (the page shows a later registration at once)', () => {
    let heard = 0
    const stop = documentActions.subscribe(() => heard++)
    const remove = registerSpecDocumentAction(action({ id: 'x' }))
    remove()
    stop()
    keep(registerSpecDocumentAction(action({ id: 'y' })))
    expect(heard).toBe(2)
  })

  test('DSI-2: a panel whose answer came later asks for every panel again: a new list with the same panels', () => {
    keep(registerSpecSidePanel(panel({ id: 'a' })))
    const before = sidePanels.list()
    let heard = 0
    const stop = sidePanels.subscribe(() => heard++)
    refreshSpecSidePanels()
    stop()
    expect(heard).toBe(1)
    expect(sidePanels.list()).not.toBe(before)
    expect(sidePanels.list()).toEqual(before)
  })
})

describe('what shows', () => {
  test('a selection action shows only with selected text and while visible says so; run gets the text', async () => {
    const got: string[] = []
    const a = action({ visible: c => c.mode === 'editing', run: c => void got.push(c.selection?.text ?? '') })
    const report = () => undefined
    expect(shownActions([a], 'selection', ctx(), report)).toEqual([])
    const selected = ctx({ selection: { from: 3, to: 8, text: 'hello' } })
    expect(shownActions([a], 'selection', selected, report)).toEqual([a])
    expect(shownActions([a], 'selection', { ...selected, mode: 'viewing' }, report)).toEqual([])
    expect(shownActions([a], 'toolbar', selected, report)).toEqual([])
    await a.run(selected)
    expect(got).toEqual(['hello'])
  })

  test('a toolbar action shows without a selection', () => {
    const t = action({ id: 't', placement: 'toolbar' })
    expect(shownActions([t], 'toolbar', ctx(), () => undefined)).toEqual([t])
  })

  test('a visible that throws hides the item and is reported with its id', () => {
    const reported: string[] = []
    const broken = action({ id: 'broken', placement: 'toolbar', visible: () => { throw new Error('boom') } })
    expect(shownActions([broken], 'toolbar', ctx(), (_e, id) => reported.push(id))).toEqual([])
    expect(reported).toEqual(['broken'])
    // a truthy value that is not true does not count
    expect(isShown(action({ visible: () => 'yes' as unknown as boolean }), ctx(), () => undefined)).toBe(false)
  })
})

describe('opening a tab from an action (SAG-01)', () => {
  test('showSpecSidePanel makes a request with a growing number, which the side panel follows', () => {
    let seen: ReturnType<typeof useSpecSidePanelRequest> = null
    const Probe = () => {
      seen = useSpecSidePanelRequest()
      return null
    }
    showSpecSidePanel('agent')
    render(createElement(Probe))
    const first = seen!
    expect(first.id).toBe('agent')
    showSpecSidePanel('suggestions')
    render(createElement(Probe))
    expect(seen!).toEqual({ id: 'suggestions', seq: first.seq + 1, isQuiet: false })
    // RVW-2: the tab opens, and the page stays at the place of the text that is shown
    showSpecSidePanel('comments', { isQuiet: true })
    render(createElement(Probe))
    expect(seen!).toEqual({ id: 'comments', seq: first.seq + 2, isQuiet: true })
    // PGE-1: a link to a comment asks for the tab, not the person
    showSpecSidePanel('comments', { isByLink: true })
    render(createElement(Probe))
    expect(seen!).toEqual({ id: 'comments', seq: first.seq + 3, isQuiet: false, isByLink: true })
  })
})

describe('Suggesting', () => {
  test('one controller at most; until then none', () => {
    expect(suggestModeController()).toBeNull()
    const controller = { enable: () => undefined, disable: () => undefined }
    const remove = keep(registerSuggestModeController(controller))
    expect(suggestModeController()).toBe(controller)
    expect(() => registerSuggestModeController({ enable: () => undefined, disable: () => undefined })).toThrow('already registered')
    remove()
    expect(suggestModeController()).toBeNull()
  })
})

describe('drawn', () => {
  test('the side panel shows registered panels as tabs, the first open; none registered draws nothing', () => {
    expect(render(createElement(SidePanel, { ctx: ctx() }))).toBe('')
    keep(registerSpecSidePanel(panel()))
    keep(registerSpecSidePanel(panel({ id: 'hidden', visible: () => false })))
    const html = render(createElement(SidePanel, { ctx: ctx() }))
    expect(html).toContain('role="tablist"')
    expect(html).toContain('data-side-panel-tab="test.panel"')
    expect(html).not.toContain('data-side-panel-tab="hidden"')
    expect(html).toContain('aria-selected="true"')
    expect(textOf(html)).toContain('panel body')
    expect(shownPanels(sidePanels.list(), ctx()).map(p => p.id)).toEqual(['test.panel'])
  })

  test('tabs go by order, then by registration; the first shown opens (SPC-08 puts Front matter first)', () => {
    keep(registerSpecSidePanel(panel({ id: 'later', titleKey: 'specs.editor.outline.title' })))
    keep(registerSpecSidePanel(panel({ id: 'first', order: 10, titleKey: 'specs.editor.sidePanel.label', visible: c => c.kind === 'steering' })))
    keep(registerSpecSidePanel(panel({ id: 'last', order: 200 })))
    keep(registerSpecSidePanel(panel({ id: 'also-later' })))
    expect(shownPanels(sidePanels.list(), ctx()).map(p => p.id)).toEqual(['later', 'also-later', 'last'])
    expect(shownPanels(sidePanels.list(), ctx({ kind: 'steering', specId: null })).map(p => p.id)).toEqual(['first', 'later', 'also-later', 'last'])
    const html = render(createElement(SidePanel, { ctx: ctx({ kind: 'steering', specId: null }) }))
    expect(html).toMatch(/data-side-panel-body="first"/)
  })

  test('the toolbar and the selection menu draw their actions with their names', () => {
    keep(registerSpecDocumentAction(action({ id: 'tool', placement: 'toolbar', labelKey: 'specs.editor.mode.viewing' })))
    keep(registerSpecDocumentAction(action({ id: 'sel', placement: 'selection', labelKey: 'specs.editor.mode.suggesting' })))
    const toolbar = render(createElement(DocumentToolbar, { ctx: ctx() }))
    expect(toolbar).toContain('role="toolbar"')
    expect(toolbar).toContain('data-document-action="tool"')
    expect(toolbar).not.toContain('data-document-action="sel"')
    expect(textOf(toolbar)).toContain('Viewing')
    expect(render(createElement(SelectionMenu, { ctx: ctx(), place: null }))).toBe('')
    const menu = render(createElement(SelectionMenu, { ctx: ctx({ selection: { from: 1, to: 2, text: 'x' } }), place: { top: 10, left: 20 } }))
    expect(menu).toContain('data-document-action="sel"')
    expect(textOf(menu)).toContain('Suggesting')
  })
})

test('a panel below or above the window is out of sight, one beside the text is not', () => {
  // a phone: the panel stands below 14,000 px of document
  expect(outOfSight({ top: 14_873, bottom: 15_600 }, 844)).toBe(true)
  // only its first line looks in from below, or only its last one from above
  expect(outOfSight({ top: 800, bottom: 1_500 }, 844)).toBe(true)
  expect(outOfSight({ top: -900, bottom: 60 }, 844)).toBe(true)
  // a wide window: beside the document
  expect(outOfSight({ top: 210, bottom: 900 }, 900)).toBe(false)
})
