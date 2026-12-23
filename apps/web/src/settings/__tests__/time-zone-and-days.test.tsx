/**
 * TRC-4: the organisation's time zone in the General settings, and the columns of SharePoint with a file's days: what each says,
 * who may change it, and what is no name of a column.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { OrgTimeZoneView, type OrgTimeZoneViewProps } from '../OrgTimeZonePanel'
import { columnsOf, hasColumns } from '../pages/ConnectionDaysDialog'

const noop = () => undefined
const view = (over: Partial<OrgTimeZoneViewProps> = {}) => render(createElement(OrgTimeZoneView, { saved: null, canEdit: true, busy: false, done: false, problem: null, mine: 'Europe/Zagreb', onSave: noop, onChange: noop, ...over }))

describe('the time zone', () => {
  test('without one a day is one of UTC, and the browser\'s is offered', () => {
    const markup = view()
    expect(markup).toMatch(/<option value="" selected="">None \(UTC\)<\/option>/)
    expect(textOf(markup)).toContain('Use Europe/Zagreb')
    expect(markup).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/)
  })
  test('the chosen one is selected, and nothing else is offered; one this browser does not list stays selectable', () => {
    const markup = view({ saved: 'Europe/Zagreb', mine: 'Asia/Tokyo' })
    expect(markup).toMatch(/<option value="Europe\/Zagreb" selected="">/)
    expect(textOf(markup)).not.toContain('Use Asia/Tokyo')
    expect(view({ saved: 'Etc/GMT+12' })).toMatch(/<option value="Etc\/GMT\+12" selected="">/)
    // the browser's name for it is not one we can store
    expect(textOf(view({ mine: 'Nowhere/Nothing' }))).not.toContain('Use Nowhere')
    for (const mine of [null, 'UTC']) expect(textOf(view({ mine }))).not.toContain('Use ')
  })
  test('who may not change it reads it', () => {
    const markup = view({ canEdit: false, saved: 'Europe/Zagreb' })
    expect(markup).not.toContain('<select')
    expect(textOf(markup)).toContain('Europe/Zagreb. A day begins at midnight in this time zone')
    expect(textOf(view({ canEdit: false }))).toContain('None (UTC).')
  })
  test('says that it is saved', () => {
    expect(textOf(view({ saved: 'Europe/Zagreb', done: true }))).toContain('The time zone is saved.')
  })
})

describe('the columns with a file\'s days', () => {
  test('one or two names; two empty fields read no days', () => {
    expect(columnsOf(' ValidFrom ', '')).toEqual({ body: { columns: { from: 'ValidFrom', to: null } } })
    expect(columnsOf('ValidFrom', 'Valid_x0020_until')).toEqual({ body: { columns: { from: 'ValidFrom', to: 'Valid_x0020_until' } } })
    expect(columnsOf(' ', '')).toEqual({ body: { columns: null } })
  })
  test('a shown name with a space, one that is too long and the same one twice are refused, at their field', () => {
    expect(columnsOf('Valid from', '')).toEqual({ fault: 'from' })
    expect(columnsOf('', "a'b")).toEqual({ fault: 'to' })
    expect(columnsOf('x'.repeat(65), 'ValidTo')).toEqual({ fault: 'from' })
    expect(columnsOf('ValidTo', 'ValidTo')).toEqual({ fault: 'same' })
  })
  test('only SharePoint has them', () => {
    expect(['sharepoint', 'confluence_cloud', 'jira_cloud', 'figma'].filter((kind) => hasColumns(kind as never))).toEqual(['sharepoint'])
  })
})
