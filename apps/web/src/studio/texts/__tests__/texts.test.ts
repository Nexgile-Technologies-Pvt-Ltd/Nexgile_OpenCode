import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { matchStudioRoute, studioNewTextPath, studioTextPath, studioTextsPath } from '../../paths'
import { EMPTY, isSame, missingIn } from '../fields'
import { readersOf, startOf, whatNext, type Reader } from '../taking'
import { textProblem } from '../text-words'

const text = { version: 3 }
const agent = (id: string, title: string, skills?: string) => `id: ${id}\ntitle: ${title}\nrole: Works.\ninstructions: Do it.\nmodel: main\nmode: read\n${skills ? `skills: [${skills}]\n` : ''}tools: []\noutput: { type: object, properties: { a: { type: string } } }\nbudget: { money: { amount: "0.05", currency: EUR } }\nmax_model_calls: 3\n`
const filesOf = (files: Record<string, string>): PackageFiles => new Map(Object.entries(files).map(([path, content]) => [path, new TextEncoder().encode(content)]))

describe('what a person can do with a shared text in a project', () => {
  test('takes it, or its newer version, without choosing an agent', () => {
    expect(whatNext({ text, has: null, isNameTaken: false }, 0, undefined)).toEqual({ question: null, button: 'studio.texts.choose.button', can: true })
    expect(whatNext({ text, has: { version: 1, changed: true }, isNameTaken: false }, 0, undefined)).toEqual({ question: null, button: 'studio.texts.choose.newer', can: true })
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
    expect(readersOf(files, 'tone')).toEqual([{ id: 'a', title: 'Adam', reads: true }, { id: 'b', title: 'Zoe', reads: false }])
    expect(readersOf(filesOf({}), 'tone')).toEqual([])
  })
  test('the only agent is chosen at first, and nobody else is', () => {
    const [one, other]: Reader[] = [{ id: 'a', title: 'A', reads: false }, { id: 'b', title: 'B', reads: false }]
    expect([...startOf([one!], false)]).toEqual(['a'])
    expect([...startOf([one!, other!], false)]).toEqual([])
    expect([...startOf([one!], true)]).toEqual([])
    expect([...startOf([{ ...one!, reads: true }], false)]).toEqual([])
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
