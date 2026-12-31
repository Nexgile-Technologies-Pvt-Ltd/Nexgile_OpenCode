import { describe, expect, test } from 'bun:test'
import { changedIn, type Checks, checksIn, CLOUDS, type CompanyCheck, isCloud, isLooser, partOf, switched, valueOf } from '../own-checks.ts'

const HTTP: CompanyCheck = { id: 'export-control', name: 'Export control', kind: 'http', isAsked: true, isForbidden: false, finds: [], places: ['to_system'], away: 'stop', found: null, ms: null }
const OPA: CompanyCheck = { id: 'prices', name: 'Who may see prices', kind: 'opa', isAsked: false, isForbidden: false, finds: [], places: [], away: 'stop', found: null, ms: null }
const AZURE: CompanyCheck = { id: 'content-safety', name: 'Content Safety', kind: 'azure-content-safety', isAsked: false, isForbidden: false, finds: [], places: [], away: 'stop', found: 'ask', ms: null }
const SERVERS = [HTTP, OPA, AZURE]
const NOW: Checks = { 'export-control': { places: ['input', 'to_system'], away: 'ask', found: 'ask' } }

describe('the value of the setting', () => {
  test('is read as the Runtime writes it, and as somebody has written it into the file', () => {
    expect(checksIn({ 'export-control': { places: ['to_system', 'input'], away: 'ask' }, 'content-safety': { places: ['input'], away: 'go_on', found: 'note' } })).toEqual({
      'export-control': { places: ['input', 'to_system'], away: 'ask', found: 'ask' }, 'content-safety': { places: ['input'], away: 'go_on', found: 'note' },
    })
    const usual: Checks[string] = { places: ['to_system'], away: 'stop', found: 'ask' }
    expect(checksIn({ 'export-control': null, prices: {} })).toEqual({ 'export-control': usual, prices: usual })
    for (const nothing of [null, undefined, [], 'x', {}]) expect(checksIn(nothing)).toEqual({})
  })
  test('has places for all but an OPA server, and what follows for the service of a cloud alone', () => {
    const usual: Checks[string] = { places: ['to_system'], away: 'stop', found: 'refuse' }
    expect(valueOf({ ...NOW, prices: usual, 'content-safety': usual, gone: usual }, SERVERS)).toEqual({
      'export-control': { places: ['input', 'to_system'], away: 'ask' }, prices: { away: 'stop' }, 'content-safety': { places: ['to_system'], away: 'stop', found: 'refuse' }, gone: { places: ['to_system'], away: 'stop' },
    })
  })
})

test('a server is switched on as the file has it, or with the careful choice, and off again', () => {
  const on = switched(NOW, OPA, true, {})
  expect(on).toEqual({ ...NOW, prices: { places: ['to_system'], away: 'stop', found: 'ask' } })
  expect(switched(on, OPA, false, {})).toEqual(NOW)
  expect(switched({}, HTTP, true, NOW)).toEqual(NOW)
  // not what a model reads: it reads the same text many times, and each time costs
  expect(switched({}, AZURE, true, {})).toEqual({ 'content-safety': { places: ['input', 'from_outside', 'to_system'], away: 'stop', found: 'ask' } })
})

test('each card has the servers that are its own', () => {
  expect(CLOUDS.every((kind) => isCloud({ kind }))).toBe(true)
  expect([HTTP, OPA].some(isCloud)).toBe(false)
  expect(partOf({ ...NOW, prices: NOW['export-control']! }, (id) => id === 'prices')).toEqual({ prices: NOW['export-control']! })
})

test('says when less is asked than before, because another administrator has to agree then', () => {
  const after = (one: Partial<Checks[string]>): Checks => ({ 'export-control': { ...NOW['export-control']!, ...one } })
  expect(isLooser(NOW, {})).toBe(true)
  expect(isLooser(NOW, after({ places: ['input', 'from_outside'] }))).toBe(true)
  expect(isLooser(NOW, after({ away: 'go_on' }))).toBe(true)
  expect(isLooser(NOW, after({ away: 'stop', places: ['input', 'from_outside', 'to_system'] }))).toBe(false)
  expect(isLooser(NOW, after({ found: 'note' }))).toBe(true)
  expect(isLooser(NOW, after({ found: 'refuse' }))).toBe(false)
  expect(isLooser({}, NOW)).toBe(false)
  expect(isLooser(NOW, NOW)).toBe(false)
})

test('names each server for which something is different, once', () => {
  expect(changedIn(NOW, NOW)).toEqual([])
  expect(changedIn(NOW, { 'export-control': { places: ['to_system', 'input'], away: 'ask', found: 'ask' } })).toEqual([])
  expect(changedIn(NOW, { 'export-control': { ...NOW['export-control']!, found: 'note' } })).toEqual(['export-control'])
  expect(changedIn(NOW, { 'export-control': { ...NOW['export-control']!, away: 'stop' }, prices: { places: [], away: 'stop', found: 'ask' } })).toEqual(['export-control', 'prices'])
  expect(changedIn(NOW, {})).toEqual(['export-control'])
})
