/** RPL-7: what the page of the places shows: the matrix for readers and editors, a step that is over, the changes, the list, and a feature for one place. */
import { describe, expect, test } from 'bun:test'
import { createElement, Fragment, type ComponentProps } from 'react'
import type { Place } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { uid } from '../../parity/__tests__/fixtures'
import { FeaturePlacesLine, ShownForPlace } from '../FeaturePlacesFact'
import { Matrix } from '../Matrix'
import { groupsOf, matrixOf, placeName } from '../model'
import { Changes, OpenStep, PlaceList } from '../PlacesPage'
import { PlaceChecks, PlaceOptions } from '../parts'
import { change, ofFeature, P, places, PLACES } from './fixtures'

const nothing = () => {}
const EVIL = '<img src=x onerror=alert(1)>'
const day = (d: string) => `[${d}]`
const t = (key: string, values?: Record<string, unknown>) => (key === 'specs.places.numbered' ? `Place ${String(values?.number)}` : key)

const grid = (over: Partial<ComponentProps<typeof Matrix>> = {}, data = places()) => {
  const matrix = matrixOf(data)
  return render(createElement(Matrix, { matrix, groups: groupsOf(matrix.columns), totals: { features: 4, places: 5 }, mayEdit: true, at: { row: 0, column: 0 }, block: null, nameOf: (c) => placeName(c.place, c.n + 1, t), hrefOf: (n) => `/f/${n}`, day, onMove: nothing, onChoose: nothing, onOpen: nothing, initialRect: { width: 1200, height: 600 }, ...over }))
}

describe('the matrix', () => {
  test('is a grid with the names, the groups, and in each cell its state in words', () => {
    const html = grid()
    expect(html).toContain('role="grid"')
    expect(html).toContain('aria-rowcount="6"')
    expect(html).toContain('aria-colcount="6"')
    for (const words of ['Wave 1', 'France', 'Perú', 'Checkout', 'Live in 2 of 5', '2 of 4 live']) expect(textOf(html)).toContain(words)
    expect(html).toContain('aria-label="Checkout, Germany: Live since [2026-12-01]"')
    expect(html).toContain('aria-label="Checkout, France: Not yet"')
    expect([...html.matchAll(/role="gridcell"/g)]).toHaveLength(20)
    // one stop for the Tab key
    expect([...html.matchAll(/tabindex="0"/gi)]).toHaveLength(1)
  })
  test('a reader finds no button in it and nothing to choose; an editor sees what is chosen', () => {
    const his = grid({ mayEdit: false })
    expect(his).not.toContain('<button')
    expect(his).not.toContain('aria-selected')
    const mine = grid({ block: { from: { row: 0, column: 1 }, to: { row: 1, column: 2 } } })
    expect([...mine.matchAll(/aria-selected="true"/g)]).toHaveLength(4)
    expect(mine).toContain('aria-multiselectable="true"')
  })
  test('1,000 features in 300 places put only what is in view into the page, and always the cell with the Tab stop', () => {
    const many: Place[] = Array.from({ length: 300 }, (_, n) => ({ id: uid(1000 + n), name: `Site ${n}`, group: null }))
    const features = Array.from({ length: 1_000 }, (_, n) => ({ id: uid(2000 + n), name: `f-${n}`, title: `Feature ${n}`, level: 1, states: [] }))
    const html = grid({ at: { row: 950, column: 250 } }, places({ places: many, features }))
    expect([...html.matchAll(/role="gridcell"/g)].length).toBeLessThan(900)
    expect(html).toContain('data-at="950:250"')
    expect(html).toContain('aria-rowcount="1001"')
  })
  test('names are text, whatever is in them', () => {
    const html = grid({}, places({ places: PLACES.map((p) => ({ ...p, name: EVIL + p.id, group: p.group && EVIL })), features: [{ id: uid(1), name: 'x', title: EVIL, level: 1, states: [] }] }))
    expect(html).not.toContain('<img')
  })
})

describe('beside the matrix', () => {
  const step = { planId: uid(1), stepId: uid(31), name: 'Orders', doneOn: '2026-12-20', places: [P.france, P.germany], features: 3, live: 4, pilot: 1, off: 0 }
  test('a step that is over says what it would change, and only an editor answers', () => {
    const html = render(createElement(OpenStep, { step, names: ['France', 'Germany'], mayEdit: true, busy: false, day, onAnswer: nothing }))
    expect(textOf(html)).toContain('The transition step “Orders” is over since [2026-12-20] 3 features in France and Germany: 4 states become Live and 1 state becomes Pilot.')
    expect(html).toContain('aria-label="Set the states of the step Orders"')
    expect(textOf(render(createElement(OpenStep, { step, names: Array.from({ length: 12 }, (_, n) => `Site ${n}`), mayEdit: true, busy: false, day, onAnswer: nothing })))).toContain('Site 9, and 2 more:')
    expect(render(createElement(OpenStep, { step, names: [], mayEdit: false, busy: false, day, onAnswer: nothing }))).not.toContain('<button')
  })
  test('the latest changes: who, what, from which step; no undo for one that was taken back', () => {
    const changes = [change(0), change(1, { state: null, since: null, step: 'Orders', by: null }), change(2, { undone: { at: '2026-12-21T10:00:00.000Z', by: { id: uid(8), name: 'Adam Admin' } } })]
    const html = render(createElement(Changes, { changes, mayEdit: true, busy: false, onUndo: nothing }))
    const text = textOf(html)
    expect(text).toMatch(/Live since .*2026.*: 2 features in 3 places/)
    for (const words of ['Eddie Editor', 'From the transition step “Orders”: 2 features in 3 places', 'Former member', 'Taken back by Adam Admin']) expect(text).toContain(words)
    expect([...html.matchAll(/data-places-undo=""/g)]).toHaveLength(2)
    expect(render(createElement(Changes, { changes, mayEdit: false, busy: false, onUndo: nothing }))).not.toContain('<button')
  })
  test('the list of the places; for a reader without boxes and buttons', () => {
    const data = places()
    const { columns } = matrixOf(data)
    const mine = render(createElement(PlaceList, { data, columns, onDialog: nothing }))
    expect([...mine.matchAll(/type="checkbox"/g)]).toHaveLength(6)
    expect(mine).toContain('aria-label="Rename Perú"')
    const his = render(createElement(PlaceList, { data: { ...data, mayEdit: false }, columns, onDialog: nothing }))
    expect(his).not.toMatch(/<button|<input/)
    expect(textOf(his)).toContain('Perú No group 1')
  })
})

describe('a feature for one place', () => {
  const view = (chosen: string | null, over = {}) => {
    const props = { orgSlug: 'acme-dev', projectKey: 'NEW', answer: ofFeature(over), chosen }
    return render(createElement(Fragment, null, createElement(FeaturePlacesLine, { ...props, onChoose: nothing }), createElement(ShownForPlace, props)))
  }
  test('the line, and with a place chosen what counts there, with a way to the old feature for who may read it', () => {
    const none = view(null)
    expect(textOf(none)).toContain('Live in 1 of 5 countries')
    expect(none).toContain('href="/o/acme-dev/specs/NEW/places"')
    expect(none).not.toContain('data-feature-shown-for')
    const france = view(P.france)
    expect(textOf(france)).toContain('This feature is not live in France yet. What counts there is the old system: Till (Kassa 3) Invoice (Kassa 3)')
    expect([...france.matchAll(/data-feature-old=""/g)]).toHaveLength(2)
    expect([...france.matchAll(/href="\/o\/acme-dev\/specs\/OLD\/features\/till"/g)]).toHaveLength(1)
    const germany = view(P.germany)
    expect(textOf(germany)).toMatch(/This feature is live in Germany since .*2026.*: what is written here counts there\./)
    expect(germany).not.toContain('data-feature-old')
    expect(textOf(view(P.belgium))).toContain('some people use it, others the old system. In the old system:')
    expect(textOf(view(P.france, { old: [] }))).toContain('No feature of an old system is paired with it.')
  })
  test('without the names there are numbers, and a deleted place is no choice', () => {
    const hidden = { named: false, places: ofFeature().places.map((p) => ({ ...p, name: null, group: null })) }
    expect(textOf(view(P.france, hidden))).toContain('This feature is not live in Place 1 yet.')
    expect(view(uid(999))).not.toContain('data-feature-shown-for')
  })
  test('the places to choose are under their groups', () => {
    const html = render(createElement('select', {}, createElement(PlaceOptions, { places: PLACES })))
    expect([...html.matchAll(/<optgroup label="([^"]+)"/g)].map((m) => m[1])).toEqual(['Wave 1', 'Wave 2', 'No group'])
    expect(render(createElement('select', {}, createElement(PlaceOptions, { places: PLACES.map((p) => ({ ...p, group: null })) })))).not.toContain('<optgroup')
    const checks = render(createElement(PlaceChecks, { legend: 'Only for', hint: 'x', places: PLACES, chosen: new Set([P.france, P.germany]), busy: false, onChange: nothing }))
    // the group whose places are all chosen is ticked too
    expect([...checks.matchAll(/type="checkbox"[^>]*checked=""/g)]).toHaveLength(3)
  })
})
