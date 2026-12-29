/** OLD-7: what the form asks for, the words of a publishing, and whether a file is one of them. */
import { describe, expect, test } from 'bun:test'
import { OLD_SYSTEM_FORMS, OldSystemNowBody, PublishOldSystemBody } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID } from '../../__tests__/fixtures'
import { areasFound, areasInAll, changesIn, changesWords, fileOf, figureLine, filePath, FIRST_FORM, formFault, formOf, isWorking, nowBody, publishBody, publishProblem, toggled, withPublication } from '../model'
import { CLAIMS, file, holds, PREMIUMS, publication, PUBLICATION, SYSTEM, uid, view } from './world'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)

describe('the form', () => {
  test('begins with everything, in every form, and can be sent as it is', () => {
    expect(formFault(FIRST_FORM)).toBeNull()
    expect(PublishOldSystemBody.parse(publishBody(FIRST_FORM))).toEqual({ rules: 'all', areas: null, forms: [...OLD_SYSTEM_FORMS] })
    expect(OldSystemNowBody.parse(nowBody(FIRST_FORM))).toEqual({ rules: 'all', areas: null })
  })
  test('needs an area and a form', () => {
    expect(formFault({ ...FIRST_FORM, areas: [] })).toBe('areas')
    expect(nowBody({ ...FIRST_FORM, areas: [] })).toBeNull()
    expect(formFault({ ...FIRST_FORM, forms: [] })).toBe('forms')
    expect(formFault({ ...FIRST_FORM, areas: [CLAIMS.id], forms: ['pdf'] })).toBeNull()
  })
  test('keeps the order in which things are offered, whatever is ticked first', () => {
    const later = toggled(OLD_SYSTEM_FORMS, toggled(OLD_SYSTEM_FORMS, [], 'json'), 'pages')
    expect(later).toEqual(['pages', 'json'])
    expect(toggled(OLD_SYSTEM_FORMS, later, 'pages')).toEqual(['json'])
  })
  test('does not ask for an area that is gone meanwhile', () => {
    expect(formOf({ ...FIRST_FORM, areas: [uid(99), PREMIUMS.id] }, view()).areas).toEqual([PREMIUMS.id])
    expect(formOf({ ...FIRST_FORM, areas: [uid(99)] }, view()).areas).toEqual([])
    expect(formOf(FIRST_FORM, view({ areas: [] })).areas).toBeNull()
  })
  test('finds areas by a part of their name', () => {
    expect(areasFound([CLAIMS, PREMIUMS], ' LAI ')).toEqual([CLAIMS])
    expect(areasFound([CLAIMS, PREMIUMS], '  ')).toEqual([CLAIMS, PREMIUMS])
    expect(areasFound([CLAIMS, PREMIUMS], 'x')).toEqual([])
    // an area without a rule is in no file, and "the only area" is said of a system with one
    const [some, none] = [{ rules: 3 }, { rules: 0 }]
    expect([[], [some], [none], [some, some], [some, some, none], [some, none, none], [none, none]].map(areasInAll)).toEqual([0, 1, 1, 2, 2, 3, 2])
  })
})

describe('what was published', () => {
  test('the figure of the experts never stands without its range, and is certain only when all were graded', () => {
    expect(figureLine(holds().figure, t)).toBe('By the sample of the experts, 94% of the rules are right, between 90% and 97%.')
    expect(figureLine({ share: 1, from: 1, to: 1, graded: 12 }, t)).toBe('The experts graded every rule: 100% are right.')
    expect(figureLine(null, t)).toBeNull()
  })
  test('names the changes that there are', () => {
    const changes = { since: '2026-12-01T00:00:00.000Z', new: 1_014, words: 3, state: 0, gone: 1 }
    expect(changesWords(changes, t)).toEqual(['1,014 new', '3 with other words', '1 gone'])
    expect(changesIn(changes)).toBe(1_018)
    expect(changesWords({ ...changes, new: 0, words: 0, gone: 0 }, t)).toEqual([])
  })
  test('a new one is the first, and one that is there is replaced', () => {
    const old = publication()
    const next = publication({ id: uid(41), number: 4, state: 'waiting' })
    expect(withPublication([old], next)).toEqual([next, old])
    expect(withPublication([next, old], { ...next, state: 'ready' }).map((p) => p.state)).toEqual(['ready', 'ready'])
    expect([next, { state: 'working' } as const, old, { state: 'failed' } as const].map(isWorking)).toEqual([true, true, false, false])
  })
  test('the address of a file', () => {
    expect(filePath({ orgId: ORG_ID, projectId: PROJECT_ID }, SYSTEM, PUBLICATION, 'excel')).toBe(`/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/old-systems/${SYSTEM}/publications/${PUBLICATION}/files/excel`)
  })
  test('a file is found by what is in it, in the newest one that has it', () => {
    const newer = publication({ id: uid(41), number: 4, files: [file('json')] })
    const all = [newer, publication({ files: [file('json'), file('excel')] })]
    expect(fileOf(all, file('json').sha256)).toMatchObject({ publication: { number: 4 }, form: 'json' })
    expect(fileOf(all, file('excel').sha256)).toMatchObject({ publication: { number: 3 }, form: 'excel' })
    expect(fileOf(all, 'f'.repeat(64))).toBeNull()
    expect(fileOf([publication({ files: [] })], file('json').sha256)).toBeNull()
  })
})

test('what the platform refuses is said in words', () => {
  const said = (code: string, status: number, details: unknown = undefined) => {
    const { key, values, stale } = publishProblem({ status, code, message: '', details })
    return [en(key, values), stale === true]
  }
  expect(said('conflict', 409, { reason: 'no_rules' })).toEqual(['There is no rule of this choice any more.', true])
  expect(said('limit_reached', 409)).toEqual(['At most 30,000 rules can be published at once. Choose areas.', false])
  expect(said('validation_failed', 400)).toEqual(['One of the areas is gone. Choose again.', true])
  expect(said('feature_disabled', 403)).toEqual(['Publishing was switched off meanwhile.', true])
  expect(said('not_found', 404)[1]).toBe(true)
  expect(said('internal', 500)[1]).toBe(false)
})
