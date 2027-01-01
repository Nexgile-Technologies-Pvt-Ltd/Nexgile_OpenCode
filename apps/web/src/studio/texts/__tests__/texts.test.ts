import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode, type StudioUnit } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { matchStudioRoute, studioNewTextPath, studioTextPath, studioTextsPath } from '../../paths'
import { EMPTY, isSame, missingIn } from '../fields'
import { readersOf } from '../readers'
import { firstCalls, fitsHere, isTaken, newReaders, startOf, whatNext, type Reader } from '../taking'
import { textProblem } from '../text-words'

const text = { version: 3 }
const agent = (id: string, title: string, skills?: string) => `id: ${id}\ntitle: ${title}\nrole: Works.\ninstructions: Do it.\nmodel: main\nmode: read\n${skills ? `skills: [${skills}]\n` : ''}tools: []\noutput: { type: object, properties: { a: { type: string } } }\nbudget: { money: { amount: "0.05", currency: EUR } }\nmax_model_calls: 3\n`
const filesOf = (files: Record<string, string>): PackageFiles => new Map(Object.entries(files).map(([path, content]) => [path, new TextEncoder().encode(content)]))

describe('what a person can do with a shared text in a project', () => {
  test('takes it, or its newer version, without choosing an agent', () => {
    expect(whatNext({ text, has: null, isNameTaken: false }, 0, undefined)).toEqual({ question: null, button: 'studio.texts.choose.button', can: true })
    expect(whatNext({ text, has: { version: 1, changed: true }, isNameTaken: false }, 0, undefined)).toEqual({ question: null, button: 'studio.texts.choose.newer', can: true })
  })

  test('a press without an answer is done when the project has the newest version, every chosen agent reads it, and it has no words of its own after "replace"', () => {
    const newest = { version: 3 }
    expect(isTaken({ text: newest, has: null }, 0, 'ask')).toBe(false)
    expect(isTaken({ text: newest, has: { version: 2, changed: true } }, 0, 'keep')).toBe(false)
    expect(isTaken({ text: newest, has: { version: 3, changed: true } }, 0, 'keep')).toBe(true)
    expect(isTaken({ text: newest, has: { version: 3, changed: true } }, 0, 'replace')).toBe(false)
    expect(isTaken({ text: newest, has: { version: 3, changed: false } }, 0, 'replace')).toBe(true)
    expect(isTaken({ text: newest, has: { version: 3, changed: false } }, 1, 'ask')).toBe(false)
  })
  test('with the newest version, the button only lets more agents read it', () => {
    expect(whatNext({ text, has: { version: 3, changed: false }, isNameTaken: false }, 0, undefined)).toEqual({ question: null, button: 'studio.texts.choose.save', can: false })
    expect(whatNext({ text, has: { version: 3, changed: true }, isNameTaken: false }, 1, undefined)).toEqual({ question: 'own', button: 'studio.texts.choose.save', can: true })
  })
  test('asks before it takes words away', () => {
    expect(whatNext({ text, has: null, isNameTaken: true }, 1, undefined).question).toBe('skill')
    expect(whatNext({ text, has: null, isNameTaken: false }, 1, 'name_taken').question).toBe('skill')
    expect(whatNext({ text, has: { version: 1, changed: true }, isNameTaken: false }, 0, 'same_place_changed')).toEqual({ question: 'both', button: null, can: false })
  })
})

describe('the agents that can read it', () => {
  test('by title, with who reads it already, and without a file that nobody can read', () => {
    const files = filesOf({ 'agent-package.yaml': 'format: nexgile.agents/v1\nname: shop\nversion: "0.1.0"\ntitle: Shop\ndescription: A shop.\nowner: role:lead\n', 'agents/b.yaml': agent('b', 'Zoe'), 'agents/a.yaml': agent('a', 'Adam', 'tone'), 'agents/c.yaml': 'id: [' })
    expect(readersOf(files, 'tone')).toEqual([{ id: 'a', title: 'Adam', reads: 'when_needed', callsTools: true }, { id: 'b', title: 'Zoe', reads: null, callsTools: true }])
    expect(readersOf(filesOf({}), 'tone')).toEqual([])
  })
  test('the only agent is chosen at first, and nobody else is', () => {
    const [one, other]: Reader[] = [{ id: 'a', title: 'A', reads: null, callsTools: true }, { id: 'b', title: 'B', reads: null, callsTools: true }]
    expect([...startOf([one!], false)]).toEqual([['a', 'when_needed']])
    expect([...startOf([one!], false, 'always')]).toEqual([['a', 'always']])
    expect([...startOf([one!, other!], false)]).toEqual([])
    expect([...startOf([one!], true)]).toEqual([])
    expect([...startOf([{ ...one!, reads: 'when_needed' }], false)]).toEqual([])
  })
  test('an agent that always reads it stays as it is, and one that opens it can read it always (LIB-3)', () => {
    const files = filesOf({ 'agent-package.yaml': 'format: nexgile.agents/v1\nname: shop\nversion: "0.1.0"\ntitle: Shop\ndescription: A shop.\nowner: role:lead\n', 'agents/a.yaml': `${agent('a', 'Adam')}always_read: [tone]\n`, 'agents/b.yaml': agent('b', 'Bea', 'tone'), 'agents/c.yaml': agent('c', 'Cem') })
    const readers = readersOf(files, 'tone')
    expect(readers.map(({ id, reads }) => [id, reads])).toEqual([['a', 'always'], ['b', 'when_needed'], ['c', null]])
    expect(newReaders(readers, new Map())).toEqual({ agents: [], always: [] })
    expect(newReaders(readers, new Map([['a', 'when_needed'], ['b', 'when_needed'], ['c', 'when_needed'], ['gone', 'always']]))).toEqual({ agents: ['c'], always: [] })
    expect(newReaders(readers, new Map([['a', 'always'], ['b', 'always'], ['c', 'always']]))).toEqual({ agents: [], always: ['b', 'c'] })
  })
  test('one that may call no tool is named when it has to open the text or a file of it', () => {
    const files = filesOf({ 'agent-package.yaml': 'format: nexgile.agents/v1\nname: shop\nversion: "0.1.0"\ntitle: Shop\ndescription: A shop.\nowner: role:lead\n', 'agents/a.yaml': `${agent('a', 'Adam')}max_tool_calls: 0\n`, 'agents/b.yaml': `${agent('b', 'Bea')}max_tool_calls: 1\n` })
    const readers = readersOf(files, 'tone')
    expect(readers.map(({ callsTools }) => callsTools)).toEqual([false, true])
    const named = (way: 'always' | 'when_needed', hasFiles: boolean) => firstCalls(readers, new Map([['a', way], ['b', way]]), hasFiles).map(({ id }) => id)
    expect([named('when_needed', false), named('when_needed', true), named('always', false), named('always', true)]).toEqual([['a'], ['a'], [], ['a']])
    expect(firstCalls(readers, new Map(), true)).toEqual([])
  })
  test('a text of a unit fits the projects there and below', () => {
    const unit = (id: string, parentId: string | null) => ({ id, parentId, name: id }) as unknown as StudioUnit
    const units = [unit('eu', null), unit('de', 'eu'), unit('us', null)]
    const of = (id: string) => ({ unit: { id } }) as Parameters<typeof fitsHere>[0]
    expect([null, 'eu', 'de', 'us'].map((place) => fitsHere(of('eu'), units, place))).toEqual([false, true, true, false])
    expect([null, 'us'].map((place) => fitsHere({}, units, place))).toEqual([true, true])
  })
})

test('spaces around the words and a note are no change', () => {
  const fields = { title: 'A', description: 'B', body: 'C', note: '' }
  expect(isSame(fields, { ...fields, title: ' A ', body: 'C\n', note: 'new' })).toBe(true)
  expect(isSame(fields, { ...fields, body: 'c' })).toBe(false)
  expect(missingIn({ ...EMPTY, description: ' \n' })).toEqual(['title', 'description', 'body'])
  expect(missingIn(fields)).toEqual([])
})

describe('why something was refused', () => {
  const refused = (status: number, code: PlatformErrorCode, details: object = {}) => textProblem(null, new PlatformApiError({ status, code, message: 'English for developers', details }))
  test('by the reason, with the name, the file, the line or the limit', () => {
    expect(refused(409, 'conflict', { reason: 'name_taken', name: 'tone' })).toMatchObject({ key: 'studio.texts.refused.nameTaken', values: { name: 'tone' }, isRefusal: true })
    expect(refused(409, 'conflict', { reason: 'broken_agent', file: 'agents/a.yaml' })).toMatchObject({ key: 'studio.texts.refused.brokenAgent', values: { file: 'agents/a.yaml' } })
    expect(refused(400, 'validation_failed', { reason: 'secret', field: 'body', line: 1200 })).toMatchObject({ key: 'studio.texts.refused.secretInLine', values: { line: '1,200' } })
    expect(refused(400, 'validation_failed', { reason: 'secret', field: 'title', line: 1 })).toMatchObject({ key: 'studio.texts.refused.secret' })
    expect(refused(422, 'limit_reached', { limit: 'studio_texts', max: 100 })).toMatchObject({ key: 'studio.texts.refused.tooMany', values: { max: '100' } })
    expect(refused(404, 'not_found')).toMatchObject({ key: 'studio.texts.refused.gone', isRefusal: true })
    expect(refused(400, 'validation_failed', { reason: 'which_unit', field: 'unitId', units: [] })).toEqual({ key: 'studio.unit.refused.which', isRefusal: true })
  })
  test('and what can happen everywhere has the words that it has everywhere', () => {
    expect(refused(403, 'forbidden')).toEqual({ key: 'studio.errors.notAllowed' })
    expect(refused(0, 'network')).toEqual({ key: 'cloud.common.offline' })
  })
})

test('the addresses', () => {
  const id = '01a2b336-7bb1-76a8-b5a0-0ad7af9be8f6'
  const rest = (path: string) => path.replace('/o/acme/studio/', '')
  expect(matchStudioRoute(rest(studioTextsPath('acme')))).toEqual({ page: 'texts' })
  expect(matchStudioRoute(rest(studioNewTextPath('acme')))).toEqual({ page: 'newText' })
  expect(matchStudioRoute(rest(studioTextPath('acme', id.toUpperCase())))).toEqual({ page: 'text', textId: id })
  for (const wrong of ['texts/x', `texts/${id}/more`, 'texts/new/more', 'Texts']) expect(matchStudioRoute(wrong)).toEqual({ page: 'notFound' })
})
