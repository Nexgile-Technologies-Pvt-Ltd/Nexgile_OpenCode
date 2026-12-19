/**
 * TST-1.3's test counts in a requirements (or bugfix) document: which criteria the document has now and where each
 * count goes (the grammar the API reads the stored document with, and SPC-08's line placement), the plugin's widgets
 * (set, mapped through typing, replaced, cleared), a count's element (text only; a plain click stays in the app, a
 * click with a modifier is the browser's), the link to the list of a criterion's Active cases, and which events of the
 * project read the counts again. No DOM test library: the plugin runs on an `EditorState`, the element on a fake
 * document.
 */
import { describe, expect, test } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import type { DecorationSet, EditorView } from '@tiptap/pm/view'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { en } from '../../__tests__/fixtures'
import { countsById, coverage, criterionCountDom, criterionCountsKey, criterionCountsPlugin, criterionPlaces, isCriteriaDocument, setCriterionCounts, type CriteriaDocumentKind, type CriterionCountWidget } from '../criterion-counts'
import { filtersOf } from '../model'
import { criterionTestsPath, isTestCaseEvent } from '../TestCountsInDocument'

const REQUIREMENTS = [
  '# Requirements: Cart',
  '',
  '## Introduction',
  '',
  '1. Not a criterion: a list before any requirement',
  '',
  '## Requirement 1: Add to the cart',
  '',
  '**User Story:** As a shopper, I want to add an item, so that I can buy it later.',
  '',
  '### Acceptance Criteria',
  '',
  '1. WHEN the shopper presses Add THE SYSTEM SHALL put the item in the cart',
  '2. THE SYSTEM SHALL keep the cart for 30 days',
  '',
  '## Requirement 2: Pay',
  '',
  '### Acceptance Criteria',
  '',
  '1. WHEN the shopper pays THE SYSTEM SHALL charge the card once',
  '2. THE SYSTEM SHALL keep the cart for 30 days',
  '3. WHEN the payment fails THE SYSTEM SHALL say why',
  '   and keep the cart as it was',
  '',
].join('\n')

const BUGFIX = [
  '# Bugfix: Double charge',
  '',
  '## Current Behavior',
  '',
  '- C1: WHEN the shopper presses Pay twice THEN THE SYSTEM charges twice',
  '',
  '## Expected Behavior',
  '',
  '- E1: WHEN the shopper presses Pay twice THEN THE SYSTEM SHALL charge once',
  '',
  '## Unchanged Behavior',
  '',
  '- U1: WHEN the shopper presses Pay once THEN THE SYSTEM SHALL CONTINUE TO charge once',
  '',
].join('\n')

const docOf = (markdown: string, kind: CriteriaDocumentKind): ProseMirrorNode => {
  const schema = specSchema(kind)
  return schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc)
}

/** The text of the textblock that ends at `pos`. */
const lineBefore = (doc: ProseMirrorNode, pos: number) => {
  const $pos = doc.resolve(pos)
  return doc.textBetween($pos.start(), pos)
}

const NAVIGATED: string[] = []
const navigate = (href: string) => {
  NAVIGATED.push(href)
}

const stateOf = (markdown: string, kind: CriteriaDocumentKind = 'requirements') => {
  const schema = specSchema(kind)
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc), plugins: [criterionCountsPlugin(navigate)] })
}

/** A stand-in for the view: `dispatch` applies to the state it holds. */
function viewOf(state: EditorState) {
  const view = {
    state,
    dispatch(tr: Parameters<EditorView['dispatch']>[0]) {
      view.state = view.state.apply(tr)
    },
  }
  return view
}

const widgetsOf = (set: DecorationSet | undefined) =>
  (set?.find() ?? []).map((d) => ({ pos: d.from, key: (d.spec as { key: string }).key }))

const widget = (pos: number, criterionId: string, count: number): CriterionCountWidget =>
  count > 0
    ? { pos, criterionId, count, text: `${count} tests`, label: `${count} tests for criterion ${criterionId}`, href: `/o/acme/specs/NEX/tests?status=active&criterion=cart%3A${criterionId}` }
    : { pos, criterionId, count: 0, text: 'No test', label: `No test for criterion ${criterionId}`, href: null }

describe('the criteria of the document, and where their counts go', () => {
  test('a requirements document: each criterion of each requirement, in order, at the end of its own line; a list outside a requirement is not one', () => {
    const doc = docOf(REQUIREMENTS, 'requirements')
    const places = criterionPlaces(doc, 'requirements')
    expect(places.map((p) => p.id)).toEqual(['1.1', '1.2', '2.1', '2.2', '2.3'])
    expect(places.map((p) => lineBefore(doc, p.pos))).toEqual([
      'WHEN the shopper presses Add THE SYSTEM SHALL put the item in the cart',
      'THE SYSTEM SHALL keep the cart for 30 days',
      'WHEN the shopper pays THE SYSTEM SHALL charge the card once',
      'THE SYSTEM SHALL keep the cart for 30 days',
      // a criterion that wraps gets one count, after its last words
      expect.stringContaining('and keep the cart as it was') as unknown as string,
    ])
    // the two criteria with the same words (1.2 and 2.2) each get their own place
    expect(places[1]!.pos).not.toBe(places[3]!.pos)
  })

  test('a bugfix document: the current, expected and unchanged behaviours', () => {
    const doc = docOf(BUGFIX, 'bugfix')
    const places = criterionPlaces(doc, 'bugfix')
    expect(places.map((p) => p.id)).toEqual(['C1', 'E1', 'U1'])
    expect(lineBefore(doc, places[1]!.pos)).toContain('SHALL charge once')
  })

  test('a document without criteria (new, or only an introduction) has none', () => {
    expect(criterionPlaces(docOf('# Requirements: Cart\n\n## Introduction\n\nSoon.\n', 'requirements'), 'requirements')).toEqual([])
    expect(criterionPlaces(docOf('', 'requirements'), 'requirements')).toEqual([])
  })

  test('only requirements and bugfix documents have counts', () => {
    expect(['requirements', 'bugfix', 'design', 'tasks', 'product', 'skill'].filter(isCriteriaDocument)).toEqual(['requirements', 'bugfix'])
  })
})

describe('the widgets', () => {
  test('set, they sit at their places; typing before them carries them along; a new set replaces them; none clears', () => {
    const view = viewOf(stateOf(REQUIREMENTS))
    const places = criterionPlaces(view.state.doc, 'requirements')
    setCriterionCounts(view, places.map((p, i) => widget(p.pos, p.id, i === 4 ? 1 : 0)))
    let shown = widgetsOf(criterionCountsKey.getState(view.state))
    expect(shown.map((w) => w.pos)).toEqual(places.map((p) => p.pos))
    expect(shown[4]!.key).toContain('2.3:1:')

    // someone types in the title: every widget moves with its criterion
    view.dispatch(view.state.tr.insertText('My ', 3))
    shown = widgetsOf(criterionCountsKey.getState(view.state))
    expect(shown.map((w) => w.pos)).toEqual(places.map((p) => p.pos + 3))
    expect(criterionPlaces(view.state.doc, 'requirements').map((p) => p.pos)).toEqual(shown.map((w) => w.pos))

    // a selection change keeps them
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 5)))
    expect(widgetsOf(criterionCountsKey.getState(view.state))).toEqual(shown)

    // criterion 2.3's case is deprecated: its count is drawn anew
    const again = criterionPlaces(view.state.doc, 'requirements')
    setCriterionCounts(view, again.map((p) => widget(p.pos, p.id, 0)))
    expect(widgetsOf(criterionCountsKey.getState(view.state))[4]!.key).toContain('2.3:0:')

    setCriterionCounts(view, [])
    expect(widgetsOf(criterionCountsKey.getState(view.state))).toEqual([])
  })

  test('a widget whose place the document no longer has is left out, never thrown on', () => {
    const view = viewOf(stateOf(REQUIREMENTS))
    const size = view.state.doc.content.size
    setCriterionCounts(view, [widget(size + 10, '9.9', 1), widget(-1, '0.1', 1), widget(1, '1.1', 0)])
    expect(widgetsOf(criterionCountsKey.getState(view.state)).map((w) => w.pos)).toEqual([1])
  })

  test('a whole requirement deleted takes its widgets with it', () => {
    const view = viewOf(stateOf(REQUIREMENTS))
    const places = criterionPlaces(view.state.doc, 'requirements')
    setCriterionCounts(view, places.map((p) => widget(p.pos, p.id, 1)))
    const doc = view.state.doc
    let from = -1
    doc.forEach((node, offset) => {
      if (from === -1 && node.type.name === 'heading' && node.textContent.startsWith('Requirement 2')) from = offset
    })
    expect(from).toBeGreaterThan(0)
    view.dispatch(view.state.tr.delete(from, doc.content.size))
    expect(widgetsOf(criterionCountsKey.getState(view.state)).length).toBe(2)
  })
})

class FakeText {
  constructor(public data: string) {}
}
class FakeElement {
  readonly childNodes: Array<FakeElement | FakeText> = []
  readonly attributes = new Map<string, string>()
  readonly listeners = new Map<string, (event: unknown) => void>()
  className = ''
  contentEditable = 'inherit'
  href = ''
  title = ''
  constructor(readonly tagName: string) {}
  setAttribute(name: string, value: string) {
    if (/^on/i.test(name)) throw new Error(`an event handler attribute was set: ${name}`)
    this.attributes.set(name, String(value))
  }
  append(...nodes: Array<FakeElement | FakeText | string>) {
    for (const node of nodes) this.childNodes.push(typeof node === 'string' ? new FakeText(node) : node)
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, listener)
  }
  get textContent(): string {
    return this.childNodes.map((child) => (child instanceof FakeText ? child.data : child.textContent)).join('')
  }
  set textContent(text: string) {
    this.childNodes.length = 0
    this.childNodes.push(new FakeText(text))
  }
  set innerHTML(_html: string) {
    throw new Error('HTML was written with innerHTML')
  }
}
const fakeView = { dom: { ownerDocument: { createElement: (tag: string) => new FakeElement(tag), createTextNode: (data: string) => new FakeText(data) } } } as unknown as EditorView
const click = (init: Partial<{ button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => {
  const event = { defaultPrevented: false, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init, preventDefault() {
    event.defaultPrevented = true
  } }
  return event
}

describe('a count as drawn', () => {
  test('"1 test": a link to the Active cases of the criterion, named with the criterion for a screen reader; never editable', () => {
    NAVIGATED.length = 0
    const href = criterionTestsPath('acme', 'NEX', 'cart', '2.3')
    const box = criterionCountDom(fakeView, { pos: 1, criterionId: '2.3', count: 1, text: en('specs.tests.counts.tests', { count: 1 }), label: en('specs.tests.counts.label', { count: 1, id: '2.3' }), href }, navigate) as unknown as FakeElement
    expect(box.contentEditable).toBe('false')
    expect(box.attributes.get('data-criterion-tests')).toBe('2.3')
    expect(box.attributes.get('data-test-count')).toBe('1')
    const link = box.childNodes[0] as FakeElement
    expect(link.tagName).toBe('a')
    expect(link.href).toBe(href)
    // the words are drawn by the style sheet: the page's text stays the document's
    expect(box.textContent).toBe('')
    expect(link.attributes.get('data-text')).toBe('1 test')
    // the name a screen reader says holds the words shown (WCAG 2.5.3)
    expect(link.attributes.get('aria-label')).toBe('1 test for criterion 2.3: open the Active test case that checks it')
    expect(link.attributes.get('aria-label')).toContain(link.attributes.get('data-text') ?? '-')
    expect(link.title).toBe(link.attributes.get('aria-label') ?? '-')

    const plain = click()
    link.listeners.get('click')!(plain)
    expect(plain.defaultPrevented).toBe(true)
    expect(NAVIGATED).toEqual([href])
    // a new tab, a middle click: the browser's, not the app's
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      const other = click(init)
      link.listeners.get('click')!(other)
      expect(other.defaultPrevented).toBe(false)
    }
    expect(NAVIGATED).toEqual([href])
  })

  test('"2 tests" and "No test": plural words; no link where there is nothing to open, but a name all the same', () => {
    expect(en('specs.tests.counts.tests', { count: 2 })).toBe('2 tests')
    const box = criterionCountDom(fakeView, { pos: 1, criterionId: 'E1', count: 0, text: en('specs.tests.counts.none'), label: en('specs.tests.counts.noneLabel', { id: 'E1' }), href: null }, navigate) as unknown as FakeElement
    expect(box.attributes.get('data-test-count')).toBe('0')
    expect(box.childNodes.length).toBe(1)
    const none = box.childNodes[0] as FakeElement
    expect(none.tagName).toBe('span')
    expect(none.attributes.get('data-text')).toBe('No test')
    expect(none.attributes.get('role')).toBe('img')
    expect(none.attributes.get('aria-label')).toBe('No test for criterion E1: no Active test case checks it')
    expect(box.textContent).toBe('')
  })

  test('words with markup stay attribute values, never HTML', () => {
    const hostile = '<img src=x onerror=alert(1)>'
    const box = criterionCountDom(fakeView, { pos: 1, criterionId: hostile, count: 1, text: hostile, label: hostile, href: '/x' }, navigate) as unknown as FakeElement
    const link = box.childNodes[0] as FakeElement
    expect([box.attributes.get('data-criterion-tests'), link.attributes.get('data-text'), link.attributes.get('aria-label')]).toEqual([hostile, hostile, hostile])
    expect(box.childNodes.length).toBe(1)
    expect(link.childNodes.length).toBe(0)
  })
})

describe('the link and the events', () => {
  test('the list of a criterion\'s Active cases, which the list page reads back', () => {
    const href = criterionTestsPath('acme-dev', 'NEX', 'cart', '2.3')
    expect(href).toBe('/o/acme-dev/specs/NEX/tests?status=active&criterion=cart%3A2.3')
    const f = filtersOf(href.slice(href.indexOf('?')))
    expect(f.status).toBe('active')
    expect(f.criterion).toBe('cart:2.3')
    expect(filtersOf(criterionTestsPath('acme-dev', 'NEX', 'double-charge', 'E1').split('?')[1]!).criterion).toBe('double-charge:E1')
  })

  test('a change of a case or a bulk change reads the counts again; a document or work item change does not', () => {
    expect(isTestCaseEvent({ verb: 'specs.test_case.updated', objectType: 'test_case' })).toBe(true)
    expect(isTestCaseEvent({ verb: 'specs.test_case.deleted', objectType: 'test_case' })).toBe(true)
    expect(isTestCaseEvent({ verb: 'specs.test_cases.bulk_updated', objectType: 'spec_project' })).toBe(true)
    expect(isTestCaseEvent({ verb: 'specs.document.updated', objectType: 'spec_document' })).toBe(false)
    expect(isTestCaseEvent({ verb: 'specs.work_item.updated', objectType: 'work_item' })).toBe(false)
  })

  test('the summary counts each criterion once, and a criterion the answer does not list has none', () => {
    const counts = countsById([{ criterionId: '1.1', active: 2 }, { criterionId: '9.9', active: 1 }])
    expect(coverage([{ id: '1.1', pos: 1 }, { id: '1.2', pos: 2 }, { id: '1.1', pos: 3 }], counts)).toEqual({ covered: 1, total: 2 })
    expect(en('specs.tests.counts.summary', { count: 2, covered: 1 })).toBe('Tests: 1 of 2 acceptance criteria have an Active test case.')
  })
})
