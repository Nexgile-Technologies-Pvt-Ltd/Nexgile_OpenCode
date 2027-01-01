/** EAS-5: the address of a search, and what a line says of a result. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { en } from '../../../__tests__/fixtures'
import { addressOf, dayOf, everywherePath, fieldOf, firstOfKinds, headingsOf, keyOf, kindOf, ofTab, placeOf, queryOf, tellsOf, titleOf, withoutProjects, type SearchAddress } from '../model'
import { inFile, message, named, requirement, workItem } from './fixtures'

const t = ((key: string, values?: Record<string, unknown>) => en(key, values as never)) as unknown as TFunction

describe('the address', () => {
  const at = (over: Partial<SearchAddress>): SearchAddress => ({ words: '', project: null, tab: 'all', since: null, ...over })

  test('holds the words, the project, the tab and the time, and gives them back', () => {
    for (const address of [at({ words: 'deputy approves' }), at({ words: '"50 % off" & more?', project: 'INV', tab: 'knowledge', since: 30 }), at({ tab: 'feedback' }), at({ project: 'INV' }), at({ words: 'kind:design voucher', since: 14 })]) {
      const path = everywherePath('acme-dev', address)
      expect([path, addressOf(path.includes('?') ? path.slice(path.indexOf('?')) : '')]).toEqual([path, address])
    }
    expect(everywherePath('acme-dev', at({ words: 'deputy', project: 'INV', tab: 'work', since: 7 }))).toBe('/o/acme-dev/specs/search?q=project%3AINV%20deputy&tab=work&since=7')
    expect(everywherePath('acme-dev', at({}))).toBe('/o/acme-dev/specs/search')
  })

  test('what nobody can mean in it is left out', () => {
    expect(addressOf('?q=a&tab=nothing&since=-3')).toEqual(at({ words: 'a' }))
    expect(addressOf('?since=99999&tab=')).toEqual(at({}))
  })

  test('one project stands beside the field, several stay in it', () => {
    expect(fieldOf('project:INV voucher "a project:B"')).toEqual({ words: 'voucher "a project:B"', project: 'INV' })
    expect(fieldOf('project:INV project:SHOP voucher')).toEqual({ words: 'project:INV project:SHOP voucher', project: null })
  })

  test('a project typed in the field counts, not the one that was chosen', () => {
    expect(queryOf({ words: 'voucher project:SHOP ', project: 'INV' })).toBe('voucher project:SHOP')
    expect(queryOf({ words: ' voucher', project: 'INV' })).toBe('project:INV voucher')
    expect(withoutProjects('voucher project:SHOP old')).toBe('voucher old')
    expect(withoutProjects('voucher  old ')).toBe('voucher  old ')
  })
})

describe('what a line says', () => {
  test('the title: a page with its criterion, a file, a message, a thing by its name', () => {
    expect([requirement(), inFile(), message(), named()].map((item) => titleOf(t, item))).toEqual(['Sign in: Requirements, 2.1', 'handbook.pdf', 'Locked out for a day', named().hit.title])
  })

  test('where: the last two headings of a file, the nearest of a page, none beside a criterion', () => {
    expect(placeOf(inFile())).toBe('Page 6 › Sign in')
    expect(placeOf(requirement())).toBe('')
    expect(placeOf(requirement({ criterion: undefined }))).toBe('Acceptance Criteria')
    expect(headingsOf(requirement({ criterion: undefined }))).toEqual(['Requirement 2', 'Acceptance Criteria'])
  })

  test('how old, by the days of the person; a message with where it came from', () => {
    const now = new Date(2026, 11, 4, 0, 30).getTime()
    const on = (at: Date) => ({ changedAt: at.toISOString() })
    expect(dayOf(t, inFile({}, on(new Date(2026, 11, 4, 0, 10))), now)).toBe('changed today')
    expect(dayOf(t, inFile({}, on(new Date(2026, 11, 3, 23, 50))), now)).toBe('changed yesterday')
    expect(dayOf(t, inFile({}, on(new Date(2026, 11, 2, 23, 50))), now)).toBe('changed Dec 2, 2026')
    expect(dayOf(t, message(), now)).toBe('Your application, Aug 4, 2026')
    expect(dayOf(t, message({ sentAt: new Date(now).toISOString() }), now)).toBe('Your application, today')
  })

  test('its kind, and of what was found by its name what it is called', () => {
    expect([requirement(), inFile(), workItem()].map((item) => en(kindOf(item)))).toEqual(['Requirements', 'Knowledge', 'Work'])
    expect(kindOf(named())).toMatch(/^specs\.search\.named\.kind\./)
  })

  test('two files of one name are told apart by their folder', () => {
    const [one, other] = [inFile(), inFile({ fileId: '00000000-0000-4000-8000-0000000000f2', folderPath: ['Old', '2024'] })]
    const tells = tellsOf([one, other, requirement()], t)
    expect([tells.get(one), tells.get(other)]).toEqual(['Policies', 'Old / 2024'])
    expect(titleOf(t, other, tells.get(other))).toContain('Old / 2024')
    expect(new Set([one, other, requirement(), message(), named(), workItem()].map(keyOf)).size).toBe(6)
  })
})

test('the first of three kinds for the quick field, and a tab with what is known of it', () => {
  const items = [requirement(), requirement({ criterion: '3.1' }), inFile(), message(), workItem()]
  expect(firstOfKinds(items)).toEqual([items[0]!, items[2]!, items[3]!])
  expect(ofTab(items, 'requirements')).toEqual(items.slice(0, 2))
  expect(ofTab(items, 'all')).toEqual(items)
})
