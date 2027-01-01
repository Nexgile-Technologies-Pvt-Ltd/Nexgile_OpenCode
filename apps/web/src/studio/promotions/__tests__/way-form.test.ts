/** The form of a way (BLD-9): what a new one begins with, what is wrong with what is typed, and what is sent. */
import { describe, expect, test } from 'bun:test'
import { StudioWay, StudioWayWrite } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { faultsOf, formOf, isWayForm, leastOf, moved, newStep, writeOf, type WayForm } from '../way-form'

setupI18n()
const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const fresh = (): WayForm => formOf(i18n.t, null, true)
const at = (form: WayForm, place: number, part: Partial<WayForm['steps'][number]>): WayForm => ({ ...form, steps: form.steps.map((step, one) => (one === place ? { ...step, ...part } : step)) })

describe('a new way', () => {
  test('begins as development, test and live, and can be sent as it is', () => {
    const form = fresh()
    expect(form.steps.map(({ name, branch, branchName }) => [name, branch, branchName])).toEqual([['Development', 'others', ''], ['Test', 'main', ''], ['Live', 'named', 'release']])
    expect(faultsOf(form).size).toBe(0)
    expect(StudioWayWrite.parse(writeOf(form)).steps.map(({ needs }) => [needs.tests, needs.second])).toEqual([[false, false], [true, true], [true, true]])
    expect(formOf(i18n.t, null, false).isDefault).toBe(false)
  })

  test('what is kept in the tab is a form or nothing', () => {
    expect(isWayForm(JSON.parse(JSON.stringify(fresh())))).toBe(true)
    for (const kept of [null, 'x', {}, { name: 'a', isDefault: true, steps: [{}] }, { steps: [] }]) expect(isWayForm(kept)).toBe(false)
  })
})

test('one that is there goes into the form and out of it again without a change', () => {
  const way = StudioWay.parse({
    id: id(1), name: 'Finance', isDefault: true, version: 4, projects: 2, unseen: 1, changed: { at: '2026-12-30T10:00:00.000Z', by: { id: id(9), name: 'Olivia Owner' } },
    steps: [
      { id: id(2), name: 'Build', branch: { kind: 'others' }, needs: { tests: false, second: false, title: null, judge: null, people: [], gone: 0 }, places: [{ runtimeId: id(5), area: 'finance test', name: 'Berlin', isThere: true, isTest: true }] },
      { id: id(3), name: 'Live', branch: { kind: 'named', name: 'release/live' }, needs: { tests: true, second: false, title: 'Head of finance', judge: 4.25, people: [{ id: id(9), name: 'Olivia Owner' }], gone: 1 }, places: [] },
    ],
  })
  expect(writeOf(formOf(i18n.t, way, false))).toEqual({
    name: 'Finance', isDefault: true,
    steps: [
      { id: id(2), name: 'Build', branch: { kind: 'others' }, needs: { tests: false, second: false, title: null, judge: null, people: [] }, places: [{ runtimeId: id(5), area: 'finance test' }] },
      { id: id(3), name: 'Live', branch: { kind: 'named', name: 'release/live' }, needs: { tests: true, second: false, title: 'Head of finance', judge: 4.25, people: [id(9)] }, places: [] },
    ],
  })
})

describe('what is wrong', () => {
  const faults = (form: WayForm) => Object.fromEntries(faultsOf(form))
  test.each<[string, WayForm, Record<string, string>]>([
    ['no name', { ...fresh(), name: '  ' }, { name: 'studio.ways.fault.name' }],
    ['a step without a name', at(fresh(), 1, { name: '' }), { 'b.name': 'studio.ways.fault.name' }],
    ['two steps with one name, in other letters', at(fresh(), 2, { name: ' TEST ' }), { 'c.name': 'studio.ways.fault.sameName' }],
    ['two main branches', at(fresh(), 2, { branch: 'main' }), { 'c.branch': 'studio.ways.fault.sameBranch' }],
    ['two steps with one branch', at(at(fresh(), 1, { branch: 'named', branchName: 'Release' }), 2, {}), { 'c.branch': 'studio.ways.fault.sameBranch' }],
    ['no name of a branch', at(fresh(), 2, { branchName: '' }), { 'c.branch': 'studio.ways.fault.branch' }],
    ['a name that Git does not take', at(fresh(), 2, { branchName: 'a..b' }), { 'c.branch': 'studio.ways.fault.branch' }],
    ['no number', at(fresh(), 1, { judge: 'four' }), { 'b.judge': 'studio.ways.fault.judge' }],
    ['a title without a person', at(fresh(), 2, { title: 'Head of finance' }), { 'c.title': 'studio.ways.fault.title' }],
  ])('%s', (_, form, expected) => { expect(faults(form)).toEqual(expected) })

  test('the first step asks for nothing, whatever stands in its fields', () => {
    const form = at(fresh(), 0, { judge: 'x', title: 'y', tests: true })
    expect(faultsOf(form).size).toBe(0)
    expect(writeOf(form).steps[0]!.needs).toEqual({ tests: false, second: false, title: null, judge: null, people: [] })
  })
})

test('a number is read as people write it', () => {
  expect(['', ' 4,25 ', '4.2', '0', '100', '100.5', '-1', '1e1', '4.2345', '٤'].map(leastOf)).toEqual([null, 4.25, 4.2, 0, 100, undefined, undefined, undefined, undefined, undefined])
})

test('steps move, and the first one stays the first', () => {
  const form = { ...fresh(), steps: [...fresh().steps, newStep('d')] }
  const keys = (next: WayForm) => next.steps.map(({ key }) => key).join('')
  expect([keys(moved(form, 3, 1)), keys(moved(form, 1, 2)), keys(moved(form, 1, 0)), keys(moved(form, 0, 2)), keys(moved(form, 3, 4))]).toEqual(['adbc', 'acbd', 'abcd', 'abcd', 'abcd'])
})
