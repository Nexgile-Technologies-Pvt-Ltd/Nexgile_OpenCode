import { describe, expect, test } from 'bun:test'
import { changedIn, type Checks, checksIn, type CompanyCheck, isLooser, switched, valueOf } from '../own-checks.ts'

const SERVERS: CompanyCheck[] = [
  { id: 'export-control', name: 'Export control', kind: 'http', isAsked: true, places: ['to_system'], away: 'stop' },
  { id: 'prices', name: 'Who may see prices', kind: 'opa', isAsked: false, places: [], away: 'stop' },
]
const NOW: Checks = { 'export-control': { places: ['input', 'to_system'], away: 'ask' } }

describe('the value of the setting', () => {
  test('is read as the Runtime writes it, and as somebody has written it into the file', () => {
    expect(checksIn({ 'export-control': { places: ['to_system', 'input'], away: 'ask' }, prices: { away: 'go_on' } })).toEqual({ 'export-control': { places: ['input', 'to_system'], away: 'ask' }, prices: { places: ['to_system'], away: 'go_on' } })
    expect(checksIn({ 'export-control': null, prices: {} })).toEqual({ 'export-control': { places: ['to_system'], away: 'stop' }, prices: { places: ['to_system'], away: 'stop' } })
    for (const nothing of [null, undefined, [], 'x', {}]) expect(checksIn(nothing)).toEqual({})
  })
  test('has places for a server over HTTP alone', () => {
    expect(valueOf({ ...NOW, prices: { places: ['to_system'], away: 'stop' } }, SERVERS)).toEqual({ 'export-control': { places: ['input', 'to_system'], away: 'ask' }, prices: { away: 'stop' } })
  })
})

test('a server is switched on as the file has it, or with the careful choice, and off again', () => {
  const on = switched(NOW, 'prices', true, {})
  expect(on).toEqual({ ...NOW, prices: { places: ['to_system'], away: 'stop' } })
  expect(switched(on, 'prices', false, {})).toEqual(NOW)
  expect(switched({}, 'export-control', true, NOW)).toEqual(NOW)
})

test('says when less is asked than before, because another administrator has to agree then', () => {
  const after = (one: Partial<Checks[string]>): Checks => ({ 'export-control': { ...NOW['export-control']!, ...one } })
  expect(isLooser(NOW, {})).toBe(true)
  expect(isLooser(NOW, after({ places: ['input', 'from_outside'] }))).toBe(true)
  expect(isLooser(NOW, after({ away: 'go_on' }))).toBe(true)
  expect(isLooser(NOW, after({ away: 'stop', places: ['input', 'from_outside', 'to_system'] }))).toBe(false)
  expect(isLooser({}, NOW)).toBe(false)
  expect(isLooser(NOW, NOW)).toBe(false)
})

test('names each server for which something is different, once', () => {
  expect(changedIn(NOW, NOW)).toEqual([])
  expect(changedIn(NOW, { 'export-control': { places: ['to_system', 'input'], away: 'ask' } })).toEqual([])
  expect(changedIn(NOW, { 'export-control': { ...NOW['export-control']!, away: 'stop' }, prices: { places: [], away: 'stop' } })).toEqual(['export-control', 'prices'])
  expect(changedIn(NOW, {})).toEqual(['export-control'])
})
