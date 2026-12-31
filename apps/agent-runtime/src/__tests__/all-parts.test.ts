/** The mode "all on" of the tests (all-parts.ts): which parts an area has in it, of settings that were read and of the text of a file. */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import { partsHere, textWithPartsHere } from './all-parts.ts'

const every = [...AREA_FEATURES]
const without = (...names: string[]): AreaFeature[] => every.filter((name) => !names.includes(name))

describe('the parts of an area in the mode "all on"', () => {
  test('are all of them, whatever the settings name', () => {
    expect(partsHere('finance', [], {}, true)).toEqual(every)
    expect(partsHere('finance', ['chat'], {}, true)).toEqual(every)
  })

  test('are those of the settings in the second area, so that each test has one beside the other, unless it wants something else there', () => {
    expect(partsHere('sales', ['chat'], {}, true)).toEqual(['chat'])
    expect(partsHere('sales', ['chat'], { finance: ['web'] }, true)).toEqual(['chat'])
    expect(partsHere('sales', ['chat'], { sales: [] }, true)).toEqual(every)
    expect(partsHere('sales', ['chat'], ['web'], true)).toEqual(['chat'])
    expect(partsHere('sales', [], { sales: ['web'] }, true)).toEqual(without('web'))
  })

  test('are those of the settings in the other mode, and where a test is about the switches', () => {
    expect(partsHere('finance', ['chat'], ['files'], false)).toEqual(['chat'])
    expect(partsHere('finance', ['chat'], 'as-written', true)).toEqual(['chat'])
    expect(partsHere('finance', ['chat'], { finance: 'as-written' }, true)).toEqual(['chat'])
    expect(partsHere('legal', ['chat'], { finance: 'as-written' }, true)).toEqual(every)
  })

  test('are without what the test names, and without what stands on it', () => {
    expect(partsHere('finance', [], ['chat'], true)).toEqual(without('chat', 'channels', 'public_agents'))
    expect(partsHere('finance', [], { finance: ['web'] }, true)).toEqual(without('web'))
    expect(partsHere('legal', [], { finance: ['web'] }, true)).toEqual(every)
  })

  test('never lose a part that the settings of the test turn on', () => {
    expect(() => partsHere('finance', ['channels'], ['chat'], true)).toThrow('turn channels on in "finance"')
  })
})

test('the text of a settings file gets the same parts, and keeps everything else', () => {
  const text = 'server:\n  port: 1 # stays\nareas:\n  finance:\n    timeZone: Europe/Berlin\n  sales:\n    features: [chat]\n    timeZone: Europe/Berlin\n'
  const all = textWithPartsHere(text, { finance: ['web'] }, true)
  expect(all).toContain('port: 1 # stays')
  expect(parse(all)).toEqual({ server: { port: 1 }, areas: { finance: { timeZone: 'Europe/Berlin', features: without('web') }, sales: { timeZone: 'Europe/Berlin', features: ['chat'] } } })
  expect(textWithPartsHere(text, {}, false)).toBe(text)
  expect(textWithPartsHere('areas: {}\n', {}, true)).toBe('areas: {}\n')
})
