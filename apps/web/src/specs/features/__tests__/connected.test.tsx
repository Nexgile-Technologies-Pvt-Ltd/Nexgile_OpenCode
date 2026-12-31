/**
 * DOC-6 in the web app, rendered with `react-dom/server` and the real English strings: the Connected tab of a feature
 * (the Checkout feature with its two specs, their designs, eight work items with status, its code links, system
 * designs both ways, test cases and themes; nothing connected; the groups a person cannot read left out; a group
 * longer than the answer lists; loading and a failed read with Retry; no address to link to), and the graph's Mermaid
 * source (its shapes, arrows, caps and labels made harmless), drawn by the preview's real renderer.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { FeatureConnected, PlatformApiError } from '@nexgile/platform-client'
import { renderRawInlineMermaidSvg } from '@nexgile/ui/markdown/mermaid-inline-svg'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ConnectedGraph, ConnectedList } from '../ConnectedPanel'
import { codePlace, connectedGraph, graphLabel, GRAPH_PER_GROUP, nothingConnected, shownGroups } from '../connected-model'

const noop = () => {}
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const PLACE = { orgSlug: 'acme-dev', projectKey: 'NEX' }

const STATUSES = ['done', 'in_progress', 'backlog', 'blocked', 'canceled', 'in_review', 'ready', 'done'] as const

function checkout(o: Partial<FeatureConnected> = {}): FeatureConnected {
  const c: FeatureConnected = {
    feature: { id: id(1), name: 'checkout', title: 'Checkout' },
    specs: [
      { id: id(10), slug: 'pay-by-card', title: 'Pay by card', type: 'feature', state: 'open', finishedAt: null, workItems: { total: 7, done: 1, canceled: 1 } },
      { id: id(11), slug: 'saved-cards', title: 'Saved cards', type: 'bugfix', state: 'finished', finishedAt: '2026-12-01T10:00:00.000Z', workItems: { total: 1, done: 1, canceled: 0 } },
    ],
    designs: [
      { documentId: id(20), specId: id(10), specSlug: 'pay-by-card', specTitle: 'Pay by card', title: 'Design' },
      { documentId: id(21), specId: id(11), specSlug: 'saved-cards', specTitle: 'Saved cards', title: 'Design' },
    ],
    systemDesigns: [
      { documentId: id(30), name: 'auth', title: 'Auth', direction: 'from' },
      { documentId: id(31), name: 'billing', title: 'Billing', direction: 'to' },
      { documentId: id(32), name: 'ledger', title: 'Ledger', direction: 'both' },
    ],
    workItems: STATUSES.map((status, i) => ({ id: id(40 + i), key: `NEX-${i + 1}`, title: `Item ${i + 1}`, status, statusName: i === 1 ? 'Coding' : null, specId: i < 7 ? id(10) : id(11) })),
    codeLinks: [
      { id: id(50), href: '../../src/cart.ts#L10-L20', targetPath: 'src/cart.ts', lineFrom: 10, lineTo: 20, status: 'ok' },
      { id: id(51), href: '../../src/pay.ts', targetPath: 'src/pay.ts', lineFrom: null, lineTo: null, status: 'missing' },
      { id: id(52), href: '../../../../etc/passwd', targetPath: null, lineFrom: null, lineTo: null, status: 'outside_repo' },
    ],
    testCases: [
      { id: id(60), number: 1, title: 'Pay with a card', status: 'active', criteria: ['1.1', '1.2'], rules: ['REQ-1'] },
      { id: id(61), number: 2, title: 'Declined card', status: 'draft', criteria: ['1.2'], rules: [] },
      { id: id(62), number: 7, title: 'Imported', status: 'draft', criteria: [], rules: ['REQ-1', 'REQ-2'] },
    ],
    themes: [
      { id: id(80), number: 1, title: 'Slow checkout', status: 'open', via: ['mention', 'spec'] },
      { id: id(81), number: 3, title: 'Vouchers', status: 'planned', via: ['work_item'] },
    ],
    counts: { specs: 2, designs: 2, systemDesigns: 3, workItems: 8, codeLinks: 3, testCases: 3, themes: 2 },
    ...o,
  }
  return FeatureConnected.parse(c)
}

const list = (c: FeatureConnected, place: typeof PLACE | null = PLACE) => render(createElement(ConnectedList, { state: { status: 'ready', connected: c }, place, onRetry: noop }))
const groupsOf = (html: string) => [...html.matchAll(/data-connected-group="([^"]+)"/g)].map((m) => m[1])

describe('the Connected tab of a feature', () => {
  test('Checkout: its two specs, their designs, its eight work items with status and its code links (AC1), with system designs, test cases and themes', () => {
    const html = list(checkout())
    const text = textOf(html)
    expect(groupsOf(html)).toEqual(['specs', 'designs', 'systemDesigns', 'workItems', 'codeLinks', 'testCases', 'themes'])
    expect(text).toContain('Specs 2 Pay by card Feature Open · 1 of 7 work items done Saved cards Bug Finished · 1 of 1 work item done')
    expect(text).toContain('Designs 2 Design of Pay by card Design of Saved cards')
    expect(text).toContain('System design documents 3 Auth It links to this feature Billing This feature links to it Ledger Linked both ways')
    // eight work items, each with its status (a project's own name when it has one)
    expect(text).toContain(
      'Work items 8 NEX-1 Item 1 Done NEX-2 Item 2 Coding NEX-3 Item 3 Backlog NEX-4 Item 4 Blocked NEX-5 Item 5 Canceled NEX-6 Item 6 In review NEX-7 Item 7 Ready NEX-8 Item 8 Done',
    )
    expect([...html.matchAll(/data-item-status="([^"]+)"/g)].map((m) => m[1])).toEqual([...STATUSES])
    expect(text).toContain('Code links 3 src/cart.ts:10-20 Found on the default branch src/pay.ts Not found on the default branch ../../../../etc/passwd Outside the repository')
    expect(text).toContain('Test cases 3 TC-1 Pay with a card Active · covers 2 criteria · checks 1 rule TC-2 Declined card Draft · covers 1 criterion TC-7 Imported Draft · checks 2 rules')
    expect(text).toContain('Feedback themes 2 THM-1 Slow checkout Open · mentioned in this feature, linked to one of its specs THM-3 Vouchers Planned · linked to one of its work items')
    // each row opens its item
    for (const href of [
      '/o/acme-dev/specs/NEX/s/pay-by-card"',
      '/o/acme-dev/specs/NEX/s/saved-cards/design"',
      '/o/acme-dev/specs/NEX/design/ledger"',
      '/o/acme-dev/specs/NEX/items/NEX-8"',
      '/o/acme-dev/specs/NEX/tests/cases/2"',
      '/o/acme-dev/specs/NEX/feedback/themes/THM-3"',
    ])
      expect(html).toContain(`href="${href}`)
    // a heading per group, each list named by it
    expect(html).toContain('<h3 id="feature-connected-workItems"')
    expect(html).toContain('aria-labelledby="feature-connected-workItems"')
  })

  test('nothing connected: how to connect something, and no groups', () => {
    const empty = checkout({ specs: [], designs: [], systemDesigns: [], workItems: [], codeLinks: [], testCases: [], themes: [], counts: { specs: 0, designs: 0, systemDesigns: 0, workItems: 0, codeLinks: 0, testCases: 0, themes: 0 } })
    const html = list(empty)
    expect(textOf(html)).toContain(en('specs.features.connected.none'))
    expect(groupsOf(html)).toEqual([])
    expect(nothingConnected(empty)).toBe(true)
  })

  test('only the groups with items are listed; test cases and themes the person may not read are left out (AC2)', () => {
    const c = checkout({ testCases: null, themes: null, designs: [], counts: { specs: 2, designs: 0, systemDesigns: 3, workItems: 8, codeLinks: 3, testCases: null, themes: null } })
    expect(shownGroups(c)).toEqual(['specs', 'designs', 'systemDesigns', 'workItems', 'codeLinks'])
    const html = list(c)
    expect(groupsOf(html)).toEqual(['specs', 'systemDesigns', 'workItems', 'codeLinks'])
    expect(textOf(html)).not.toContain('Test cases')
    expect(textOf(html)).not.toContain('Feedback themes')
    // only test cases left, and none of them readable: nothing connected
    const none = checkout({ specs: [], designs: [], systemDesigns: [], workItems: [], codeLinks: [], testCases: null, themes: [], counts: { specs: 0, designs: 0, systemDesigns: 0, workItems: 0, codeLinks: 0, testCases: null, themes: 0 } })
    expect(nothingConnected(none)).toBe(true)
  })

  test('a group longer than the answer lists says how many there are', () => {
    const codeLinks = Array.from({ length: 200 }, (_, i) => ({ id: id(1000 + i), href: `../../src/f${i}.ts`, targetPath: `src/f${i}.ts`, lineFrom: null, lineTo: null, status: 'unchecked' as const }))
    const html = list(checkout({ codeLinks, counts: { ...checkout().counts, codeLinks: 205 } }))
    expect(textOf(html)).toContain('Showing 200 of 205.')
    expect(html.match(/data-connected-more/g)?.length).toBe(1)
  })

  test('long titles, other scripts and emoji are shown whole or cut with the whole title on hover; markup in a title stays text', () => {
    const long = 'Ä'.repeat(200)
    const html = list(checkout({ specs: [{ ...checkout().specs[0]!, title: long }, { ...checkout().specs[1]!, title: '<img src=x onerror=alert(1)> 日本語 🎉 مرحبا' }] }))
    expect(html).toContain(`title="${long}"`)
    expect(html).not.toContain('<img src=x')
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)> 日本語 🎉 مرحبا')
  })

  test('no address for the project: the items are listed without links', () => {
    const html = list(checkout(), null)
    expect(html).not.toContain('href=')
    expect(textOf(html)).toContain('Pay by card')
  })

  test('loading, and a failed read with Retry', () => {
    expect(textOf(render(createElement(ConnectedList, { state: { status: 'loading' }, place: PLACE, onRetry: noop })))).toContain('Loading what is connected to this feature…')
    const failed = render(createElement(ConnectedList, { state: { status: 'error', error: new PlatformApiError({ status: 503, code: 'unavailable', message: 'down' }) }, place: PLACE, onRetry: noop }))
    expect(failed).toContain('role="alert"')
    expect(textOf(failed)).toContain('Retry')
  })

  test('the graph opens from its button (a dialog), and is offered only where something is connected', () => {
    const html = render(createElement(ConnectedList, { state: { status: 'ready', connected: checkout() }, place: PLACE, onRetry: noop, graph: (c: FeatureConnected) => createElement(ConnectedGraph, { connected: c }) }))
    expect(html).toContain('data-connected-graph="closed"')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(textOf(html)).toContain('Show as a graph')
    const empty = checkout({ specs: [], designs: [], systemDesigns: [], workItems: [], codeLinks: [], testCases: [], themes: [], counts: { specs: 0, designs: 0, systemDesigns: 0, workItems: 0, codeLinks: 0, testCases: 0, themes: 0 } })
    expect(render(createElement(ConnectedList, { state: { status: 'ready', connected: empty }, place: PLACE, onRetry: noop, graph: (c: FeatureConnected) => createElement(ConnectedGraph, { connected: c }) }))).not.toContain('data-connected-graph')
  })
})

describe('the graph', () => {
  const status = (w: FeatureConnected['workItems'][number]) => w.statusName ?? w.status
  const t = (key: string, values?: Record<string, unknown>) => en(key, values)

  test('the feature in the middle; specs with their designs and work items; arrows the way the links go', () => {
    const src = connectedGraph(checkout(), t, status)
    const lines = src.split('\n')
    expect(lines[0]).toBe('flowchart LR')
    expect(lines).toContain('  F(["Checkout"])')
    expect(lines).toContain('  S0["Pay by card"]')
    expect(lines).toContain('  F --> S0')
    expect(lines).toContain('  D1["Design of Saved cards"]')
    expect(lines).toContain('  S1 --> D1')
    expect(lines).toContain('  W1["NEX-2 Item 2 · Coding"]')
    expect(lines).toContain('  S1 --> W7')
    expect(lines).toContain('  Y0 --> F')
    expect(lines).toContain('  F --> Y1')
    expect(lines).toContain('  F <--> Y2')
    expect(lines).toContain('  C0["src/cart.ts:10-20"]')
    expect(lines).toContain('  T1 -.-> F')
    expect(lines).toContain('  H0("THM-1 Slow checkout")')
    // it parses and draws
    const svg = renderRawInlineMermaidSvg(src)
    expect(svg).toContain('<svg')
    expect(svg).toContain('Checkout')
  })

  test('DPH-7: a work item that was made from the page hangs on the feature itself', () => {
    const own = { id: id(3000), key: 'NEX-99', title: 'Take a card', status: 'backlog' as const, statusName: null, specId: null }
    const c = checkout({ workItems: [...checkout().workItems.slice(0, 1), own], counts: { ...checkout().counts, workItems: 2 } })
    const src = connectedGraph(c, t, status)
    expect(src).toContain('  F --> W1')
    expect(src).not.toContain('undefined')
    expect(list(c)).toContain('data-connected-item="NEX-99"')
  })

  test('each group shows at most twelve items, then how many more', () => {
    const workItems = Array.from({ length: 30 }, (_, i) => ({ id: id(2000 + i), key: `NEX-${i + 1}`, title: `W${i}`, status: 'backlog' as const, statusName: null, specId: id(10) }))
    const src = connectedGraph(checkout({ workItems, counts: { ...checkout().counts, workItems: 520 } }), t, status)
    expect(src.match(/^ {2}W\d+\[/gm)?.length).toBe(GRAPH_PER_GROUP)
    expect(src).toContain('  WM("508 more")')
    expect(src).toContain('  F --- WM')
    expect(renderRawInlineMermaidSvg(src)).toContain('508 more')
  })

  test('no test cases or themes when the person may not read them', () => {
    const src = connectedGraph(checkout({ testCases: null, themes: null }), t, status)
    expect(src).not.toMatch(/^ {2}[TH]\d/m)
  })

  test('labels: quotes, angle brackets and backticks made harmless, one line, at most 48 characters', () => {
    expect(graphLabel('Say "hi" <b>now</b> `x`')).toBe("Say 'hi' ‹b›now‹/b› 'x'")
    expect(graphLabel('two\nlines\t here')).toBe('two lines here')
    expect([...graphLabel('🎉'.repeat(60))].length).toBe(48)
    expect(graphLabel('a'.repeat(60)).endsWith('…')).toBe(true)
    const src = connectedGraph(checkout({ feature: { id: id(1), name: 'checkout', title: 'Check "out" <script>x</script> 日本語 🎉 مرحبا' } }), t, status)
    const svg = renderRawInlineMermaidSvg(src)
    expect(svg).not.toContain('<script')
    expect(svg).toContain('日本語 🎉 مرحبا')
  })

  test("a code link's place: path and lines, one line, or the link as written", () => {
    const base = checkout().codeLinks[0]!
    expect(codePlace(base)).toBe('src/cart.ts:10-20')
    expect(codePlace({ ...base, lineTo: null })).toBe('src/cart.ts:10')
    expect(codePlace({ ...base, lineTo: 10 })).toBe('src/cart.ts:10')
    expect(codePlace({ ...base, lineFrom: null, lineTo: null })).toBe('src/cart.ts')
    expect(codePlace({ ...base, targetPath: null })).toBe('../../src/cart.ts#L10-L20')
  })
})
