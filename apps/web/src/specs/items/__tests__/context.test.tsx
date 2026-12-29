/**
 * WI-3: a work item's Context: its words and addresses (`items/context-model.ts`), the section
 * (`items/ItemContext.tsx`) and the picker (`items/ContextPicker.tsx`) rendered with `react-dom/server` and the real
 * English strings, its history lines, and the views' "Linked" and "Linked to" filters in the address and the bar.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, type WorkItemContextLink, type WorkItemContextTarget } from '@nexgile/platform-client'
import { i18n, render, textOf } from '../../__tests__/fixtures'
import { ContextPickerView } from '../ContextPicker'
import { CONTEXT_MAX, contextHref, contextProblem, documentWords, groupContext, pickerKinds, targetWords } from '../context-model'
import { ItemContextView, type ItemContextViewProps } from '../ItemContext'
import { historyWords } from '../model'
import { FiltersBar, LINKED_TO_KINDS } from '../../views/FiltersBar'
import { EMPTY_VIEW_STATE, listQuery, readViewSearch, viewSearch } from '../../views/model/query-url'

const t = (key: string, values?: Record<string, unknown>) => i18n.t(key, values ?? {}) as string
const noop = () => undefined
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = ID(99)

function link(n: number, extra: Partial<WorkItemContextLink> = {}): WorkItemContextLink {
  return {
    id: ID(100 + n),
    kind: 'document',
    targetId: ID(n),
    title: 'Requirements',
    key: null,
    status: null,
    organisation: false,
    document: { kind: 'requirements', specId: ID(500), specSlug: 'checkout', specTitle: 'Checkout', name: null },
    heading: null,
    createdBy: ME,
    createdAt: '2026-12-19T10:00:00.000Z',
    ...extra,
  }
}

const HEADED = link(1, { heading: { slug: 'requirement-1-pay-by-card', text: 'Requirement 1: Pay by card', missing: false } })
const GONE_HEADING = link(2, { heading: { slug: 'old-part', text: 'Old part', missing: true } })
const STEERING = link(3, { title: 'API rules', document: { kind: 'steering', specId: null, specSlug: null, specTitle: null, name: 'api-rules' } })
const SYSTEM = link(4, { title: 'Payments', document: { kind: 'system_design', specId: null, specSlug: null, specTitle: null, name: 'payments' } })
const FILE = link(5, { kind: 'knowledge_file', title: 'card-rules.md', status: 'ready', organisation: true, document: null })
const FEEDBACK = link(6, { kind: 'feedback_item', title: 'Checkout is slow', key: 'FB-3', status: 'new', document: null })
const THEME = link(7, { kind: 'theme', title: 'Faster checkout', key: 'THM-1', status: 'open', document: null })

describe('the words and addresses of a Context', () => {
  test('groups follow documents, knowledge files, feedback and themes, each in the order the server gave', () => {
    const groups = groupContext([THEME, FEEDBACK, FILE, HEADED, STEERING])
    expect(groups.map((g) => g.kind)).toEqual(['document', 'knowledge_file', 'feedback_item', 'theme'])
    expect(groups[0]!.links.map((l) => l.id)).toEqual([HEADED.id, STEERING.id])
    expect(groupContext([])).toEqual([])
  })

  test("each kind leads to its page; a heading's link opens the document at it, a missing heading at its top", () => {
    expect(contextHref('acme', 'NEX', HEADED)).toBe('/o/acme/specs/NEX/s/checkout/requirements#requirement-1-pay-by-card')
    expect(contextHref('acme', 'NEX', GONE_HEADING)).toBe('/o/acme/specs/NEX/s/checkout/requirements')
    expect(contextHref('acme', 'NEX', STEERING)).toBe('/o/acme/specs/NEX/product/api-rules')
    expect(contextHref('acme', 'NEX', SYSTEM)).toBe('/o/acme/specs/NEX/design/payments')
    // #1118: the file's own page, not the list of a thousand files in which the person has to find it again
    expect(contextHref('acme', 'NEX', FILE)).toBe(`/o/acme/specs/NEX/knowledge/${FILE.targetId}`)
    expect(contextHref('acme', 'NEX', FEEDBACK)).toBe('/o/acme/specs/NEX/feedback/FB-3')
    expect(contextHref('acme', 'NEX', THEME)).toBe('/o/acme/specs/NEX/feedback/themes/THM-1')
    // nothing to name: no link
    expect(contextHref('acme', 'NEX', { ...FEEDBACK, key: null })).toBeNull()
    expect(contextHref('acme', 'NEX', { ...STEERING, document: { ...STEERING.document!, name: null } })).toBeNull()
    // a slug of another script is written for the address
    expect(contextHref('acme', 'NEX', link(8, { heading: { slug: 'требования', text: 'Требования', missing: false } }))).toBe('/o/acme/specs/NEX/s/checkout/requirements#%D1%82%D1%80%D0%B5%D0%B1%D0%BE%D0%B2%D0%B0%D0%BD%D0%B8%D1%8F')
  })

  test("a spec's document is named by its spec and kind, a project document by its title and kind", () => {
    expect(documentWords(HEADED.document!, HEADED.title, t)).toBe('Checkout: Requirements')
    expect(documentWords(STEERING.document!, STEERING.title, t)).toBe('API rules (Steering)')
    expect(documentWords({ kind: 'product', specId: null, specSlug: null, specTitle: null, name: 'product' }, 'Product', t)).toBe('Product')
    const target: WorkItemContextTarget = { kind: 'feedback_item', id: ID(6), title: 'Checkout is slow', key: 'FB-3', status: 'new', organisation: false, document: null, specType: null }
    expect(targetWords(target, t)).toBe('FB-3 Checkout is slow')
    expect(targetWords({ ...target, kind: 'spec', key: null, title: 'Checkout', specType: 'feature' }, t)).toBe('Checkout')
  })

  test('the refusals each have their sentence', () => {
    expect(contextProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x' }))).toEqual({ key: 'specs.workItems.context.errors.limit', values: { max: CONTEXT_MAX } })
    expect(contextProblem(new PlatformApiError({ status: 403, code: 'feature_disabled', message: 'x' })).key).toBe('specs.workItems.context.errors.knowledgeOff')
    expect(contextProblem(new PlatformApiError({ status: 400, code: 'validation_failed', message: 'x' })).key).toBe('specs.workItems.context.errors.invalid')
    expect(contextProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'x' }))).toMatchObject({ key: 'specs.workItems.context.errors.gone', gone: true })
    expect(contextProblem(new PlatformApiError({ status: 403, code: 'forbidden', message: 'x' })).key).not.toBe('specs.workItems.context.errors.gone')
    expect(pickerKinds(true)).toEqual(['document', 'knowledge_file', 'feedback_item', 'theme'])
    expect(pickerKinds(false)).toEqual(['document', 'feedback_item', 'theme'])
    // #1112: nobody is offered feedback who may not read it
    expect(pickerKinds(true, false)).toEqual(['document', 'knowledge_file'])
    expect(LINKED_TO_KINDS[0]).toBe('spec')
  })

  test('the history names the link added or removed', () => {
    const person = () => null
    expect(historyWords({ field: 'context', old: null, new: { kind: 'document', title: 'Checkout: Requirements › Login' } }, t, person)).toEqual({ key: 'specs.workItems.history.added', values: { field: 'Context', value: 'Checkout: Requirements › Login' } })
    expect(historyWords({ field: 'context', old: { kind: 'feedback_item', title: 'Checkout is slow', key: 'FB-3' }, new: null }, t, person)).toEqual({ key: 'specs.workItems.history.removed', values: { field: 'Context', value: 'FB-3 Checkout is slow' } })
  })
})

function section(extra: Partial<ItemContextViewProps> = {}): string {
  return render(
    createElement(ItemContextView, {
      orgSlug: 'acme',
      projectKey: 'NEX',
      context: { links: [HEADED, GONE_HEADING, STEERING, FILE, FEEDBACK, THEME], notShared: [], total: 6 },
      loadFailed: false,
      canWrite: true,
      busy: false,
      problem: null,
      picker: createElement('div', { 'data-test-picker': '' }),
      adding: false,
      pending: null,
      onReload: noop,
      onOpenAdd: noop,
      onCancelAdd: noop,
      onAddDocument: noop,
      onRetryHeadings: noop,
      onUnlink: noop,
      ...extra,
    }),
  )
}

describe('the Context section', () => {
  test('IMP-7: above the links stands what looks wrong in its code and may be relied on, for everyone who reads the item', () => {
    const oddities = [{ number: 12, key: 'OP-12', title: 'The order export has the customer number after the total.', verdict: 'keep' as const, project: null }]
    for (const canWrite of [true, false]) {
      const html = section({ oddities, canWrite })
      expect(textOf(html)).toContain('Looks wrong in its code, and somebody may rely on it OP-12 The order export has the customer number after the total. Kept on purpose')
      expect(html).toContain('href="/o/acme/specs/NEX/open-points/OP-12"')
      expect(html.indexOf('data-item-oddities')).toBeLessThan(html.indexOf('card-rules.md'))
    }
    expect(section()).not.toContain('data-item-oddities')
    expect(section({ oddities: [] })).not.toContain('data-item-oddities')
  })

  test('lists each link under its kind with its heading, and Unlink and Add for people who may change the item', () => {
    const html = section()
    const text = textOf(html)
    expect(text).toContain('Context 6 of 50')
    expect(text).toContain('Documents Checkout: Requirements › Requirement 1: Pay by card')
    expect(text).toContain('› Old part (no longer in the document)')
    expect(text).toContain('API rules (Steering)')
    expect(text).toContain('Knowledge files card-rules.md organisation file')
    expect(text).toContain('Feedback FB-3 Checkout is slow')
    expect(text).toContain('Themes THM-1 Faster checkout')
    expect(html).toContain('href="/o/acme/specs/NEX/s/checkout/requirements#requirement-1-pay-by-card"')
    expect(html.match(/data-context-unlink=""/g)?.length).toBe(6)
    expect(html).toContain('aria-label="Unlink Checkout: Requirements › Requirement 1: Pay by card"')
    expect(html).toContain('data-context-add=""')
    expect(html).not.toContain('data-test-picker')
  })

  test('a Viewer sees the links without Unlink, Add or the count', () => {
    const html = section({ canWrite: false })
    expect(html).not.toContain('data-context-unlink')
    expect(html).not.toContain('data-context-add')
    expect(html).not.toContain('data-context-count')
    expect(textOf(html)).toContain('Checkout: Requirements')
  })

  test('loading, a failed load with Retry, and an empty Context', () => {
    expect(textOf(section({ context: null }))).toContain('Loading context…')
    const failed = textOf(section({ loadFailed: true }))
    expect(failed).toContain('The context could not be loaded.')
    expect(failed).toContain('Retry')
    const empty = section({ context: { links: [], notShared: [], total: 0 } })
    expect(empty).toContain('data-context-empty=""')
    expect(textOf(empty)).toContain('0 of 50')
  })

  test('a full Context disables Add and says why; a refusal is an alert', () => {
    const html = section({ context: { links: [HEADED], notShared: [], total: CONTEXT_MAX }, problem: { key: 'specs.workItems.context.errors.limit', values: { max: CONTEXT_MAX } } })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-context-add=""/)
    expect(textOf(html)).toContain('The context is full (50 links).')
    expect(html).toContain('role="alert"')
    expect(textOf(html)).toContain("An item's context holds at most 50 links. Unlink one first.")
  })

  test('adding shows the picker; a picked document asks for one of its headings or all of it', () => {
    expect(section({ adding: true })).toContain('data-test-picker')
    const target: WorkItemContextTarget = { kind: 'document', id: ID(1), title: 'Requirements', key: null, status: null, organisation: false, document: HEADED.document, specType: null }
    const loading = section({ adding: true, pending: { target, headings: null, failed: false } })
    expect(textOf(loading)).toContain('Loading headings…')
    expect(loading).toMatch(/<button[^>]*disabled=""[^>]*data-context-confirm=""/)
    const ready = section({ adding: true, pending: { target, headings: [{ slug: 'login', text: 'Login', level: 1 }, { slug: 'requirement-1-pay-by-card', text: 'Requirement 1: Pay by card', level: 2 }], failed: false } })
    expect(textOf(ready)).toContain('Link Checkout: Requirements: all of it, or one heading.')
    expect(ready).toContain('<option value="" selected="">The whole document</option>')
    expect(ready).toContain('<option value="requirement-1-pay-by-card">\u00a0\u00a0Requirement 1: Pay by card</option>')
    expect(ready).not.toContain('data-test-picker')
    expect(textOf(section({ adding: true, pending: { target, headings: null, failed: true } }))).toContain("The document's headings could not be loaded. Retry")
  })
})

describe('the picker', () => {
  const view = (extra: Partial<Parameters<typeof ContextPickerView>[0]> = {}) =>
    render(
      createElement(ContextPickerView, {
        kinds: ['document', 'feedback_item'],
        kind: 'feedback_item',
        q: 'slow',
        results: [
          { kind: 'feedback_item', id: ID(6), title: 'Checkout is slow', key: 'FB-3', status: 'new', organisation: false, document: null, specType: null },
          { kind: 'feedback_item', id: ID(9), title: 'Slow search', key: 'FB-9', status: 'new', organisation: false, document: null, specType: null },
        ],
        failed: false,
        taken: new Set([ID(9)]),
        label: 'Add context',
        onKind: noop,
        onQ: noop,
        onPick: noop,
        onRetry: noop,
        ...extra,
      }),
    )

  test('labelled kind and search, results as buttons, one already linked disabled', () => {
    const html = view()
    expect(html).toContain('<legend class="sr-only">Add context</legend>')
    expect(textOf(html)).toContain('Kind Documents Feedback Find')
    expect(html).toMatch(/<option value="feedback_item" selected="">Feedback<\/option>/)
    expect(textOf(html)).toContain('FB-3 Checkout is slow')
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-context-result="00000000-0000-4000-8000-000000000009"/)
    expect(html).not.toMatch(/<button[^>]*disabled=[^>]*data-context-result="00000000-0000-4000-8000-000000000006"/)
    // one that is linked already keeps its focus: a browser takes it away from a button with `disabled`
    expect(html).not.toContain(' disabled=""')
    expect(textOf(html)).toContain('Slow search already linked')
  })

  test('loading, nothing found and a failure with Retry', () => {
    expect(textOf(view({ results: null }))).toContain('Loading…')
    expect(view({ results: [] })).toContain('data-context-none=""')
    expect(textOf(view({ failed: true }))).toContain('Nothing could be loaded. Retry')
  })
})

describe('the views filter by the Context', () => {
  test('`linked` and `linkedTo` round-trip in the address and reach the list query; a wrong kind is refused', () => {
    const state = { ...EMPTY_VIEW_STATE, filters: { linked: ['document' as const, 'theme' as const], linkedTo: [ID(500), ID(6)] } }
    const search = viewSearch(state)
    expect(search).toBe(`?linked=document,theme&linkedTo=${ID(500)},${ID(6)}`)
    expect(readViewSearch(search)).toEqual({ state, refused: [] })
    expect(listQuery(state, [], 50)).toMatchObject({ linked: ['document', 'theme'], linkedTo: [ID(500), ID(6)] })
    const bad = readViewSearch(`?linked=pull_request&linkedTo=not-an-id&status=ready`)
    expect(bad.state.filters).toEqual({ status: ['ready'] })
    expect(bad.refused).toEqual(['linked', 'linkedTo'])
  })

  test('the bar offers "Linked" everywhere and "Linked to" in a project only', () => {
    const props = { state: { ...EMPTY_VIEW_STATE, filters: { linked: ['feedback_item' as const] } }, onChange: noop, people: [], phases: [], columns: [], choices: [], onToggleColumn: noop }
    const source = { search: async () => [], resolve: async () => [] }
    const project = render(createElement(FiltersBar, { ...props, myWork: false, contextTargets: source }))
    expect(project).toContain('data-filter="linked"')
    expect(textOf(project)).toContain('Linked: Feedback')
    expect(project).toContain('data-filter="linkedTo"')
    expect(textOf(project)).toContain('Linked to: Any')
    const mine = render(createElement(FiltersBar, { ...props, myWork: true }))
    expect(mine).toContain('data-filter="linked"')
    expect(mine).not.toContain('data-filter="linkedTo"')
  })

  test('a filter by a phase or a status that is gone says so, never by its id, and can be unticked', () => {
    const props = { onChange: noop, people: [], phases: [{ id: ID(1), name: 'Build' }] as never, columns: [], choices: [], onToggleColumn: noop, myWork: false }
    const bar = (filters: object) => render(createElement(FiltersBar, { ...props, state: { ...EMPTY_VIEW_STATE, filters } }))
    const phase = bar({ phase: [ID(2)] })
    expect(textOf(phase)).toContain('Phase: No longer there')
    expect(textOf(phase)).not.toContain(ID(2))
    expect(phase).toMatch(new RegExp(`<input[^>]*data-filter-value="${ID(2)}"[^>]*checked=""`))
    expect(textOf(bar({ phase: [ID(1)] }))).not.toContain('No longer there')
    // the project went back to the built-in statuses: the view's own status is still shown
    expect(textOf(bar({ statusId: [ID(3)] }))).toContain('Status: No longer there')
    expect(textOf(bar({}))).toContain('Status: Any')
  })
})
