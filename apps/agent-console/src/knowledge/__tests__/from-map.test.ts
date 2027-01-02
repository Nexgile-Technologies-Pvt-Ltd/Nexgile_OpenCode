import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type MapThing, recordText, standOf, thingTitle, whyNot } from '../from-map.ts'

const en = textsOf('en')
const PROBLEMS: Array<NonNullable<MapThing['problem']>> = ['off', 'stopped', 'no_person', 'no_thing', 'no_rights', 'no_access', 'no_connection', 'not_connected', 'no_package', 'away', 'too_much']

describe('a thing of the map in a base', () => {
  test('stands still, is being compared, or is compared, and a problem counts first', () => {
    expect(standOf(en, { problem: null, isComparing: false })).toEqual({ tone: 'good', text: 'Compared' })
    expect(standOf(en, { problem: null, isComparing: true })).toEqual({ tone: 'info', text: 'Is being compared' })
    expect(standOf(en, { problem: 'away', isComparing: true })).toEqual({ tone: 'bad', text: 'Stands still' })
  })
  test('each problem has its own words, and where other rights help it says whose', () => {
    expect(whyNot(en, { problem: null }, { set: true })).toBeNull()
    const [mine, theirs] = [true, false].map((set) => PROBLEMS.map((problem) => whyNot(en, { problem }, { set })!)) as [string[], string[]]
    expect(new Set(mine).size).toBe(PROBLEMS.length)
    expect(PROBLEMS.filter((_, at) => mine[at] !== theirs[at])).toEqual(['no_person', 'no_rights', 'not_connected'])
    expect(whyNot(en, { problem: 'no_person' }, { set: true })).toBe('The person whose rights the list has left this area. Compare again, and the list has your rights from then on.')
  })
  test('is called as the map calls it, and by its technical name when the map has it no more', () => {
    expect([thingTitle({ title: 'Customer', thing: 'customer' }), thingTitle({ title: null, thing: 'customer' })]).toEqual(['Customer', 'customer'])
  })
})

test('a record is its number and its name, and without the number that agents may not show its name alone', () => {
  expect(recordText(en, { key: 'C-0701', name: 'Zwilling Technik GmbH', town: null })).toBe('C-0701 · Zwilling Technik GmbH')
  // two of one name are told apart by where they are
  expect(recordText(en, { key: 'C-0701', name: 'Zwilling Technik GmbH', town: 'Hamburg' })).toBe('C-0701 · Zwilling Technik GmbH, Hamburg')
  expect(recordText(en, { key: null, name: 'Zwilling Technik GmbH', town: '' })).toBe('Zwilling Technik GmbH')
  expect(recordText(en, { key: 'C-0701', name: ' ', town: null })).toBe('C-0701')
  expect(recordText(en, { key: null, name: null, town: null })).toBe('One without a name')
  // signs that turn the direction of a text cannot hide what stands there
  expect(recordText(en, { key: 'C-1', name: 'A\u202Etxt', town: null })).not.toContain('\u202E')
})
