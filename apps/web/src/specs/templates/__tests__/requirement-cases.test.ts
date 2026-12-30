/** DPH-3: the list of cases on the settings page, without the page: what each press makes of it, and what is told. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode, type RequirementCase } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { CASE_FIELD_CHARS, caseFaults, casesProblem, EMPTY_CASE, entriesOf, movedTo, ownCount, placeOfKey, reworded, switched, whoseList, withOurWords, withOwn, without } from '../requirement-cases'

const strings = en as Record<string, string>
const one = (id: string, more: Partial<RequirementCase> = {}): RequirementCase => ({ id, on: true, isOwn: false, isReworded: false, name: `Name ${id}`, question: `Question ${id}?`, example: '', notNeeded: '', ...more })
const LIST = [one('a'), one('b'), one('c'), one('mine', { isOwn: true })]
const ids = (cases: readonly RequirementCase[]) => cases.map((x) => x.id).join('')
const refused = (code: PlatformErrorCode, status: number) => new PlatformApiError({ code, status, message: 'no' })

describe('what is sent', () => {
  test('words of ours that nobody changed stay out, so that they stay ours', () => {
    expect(entriesOf(switched(LIST, 'b', false))).toEqual([
      { id: 'a', on: true },
      { id: 'b', on: false },
      { id: 'c', on: true },
      { id: 'mine', on: true, name: 'Name mine', question: 'Question mine?', example: '', notNeeded: '' },
    ])
    const written = reworded(LIST, 'a', { name: ' Another\n name ', question: 'Which?', example: '', notNeeded: '' })
    expect(entriesOf(written)[0]).toEqual({ id: 'a', on: true, name: 'Another name', question: 'Which?', example: '', notNeeded: '' })
    expect(entriesOf(withOurWords(written, 'a'))[0]).toEqual({ id: 'a', on: true })
  })

  test('an own case that is written anew is not "reworded"', () => {
    expect(reworded(LIST, 'mine', { ...EMPTY_CASE, name: 'N', question: 'Q' })[3]).toMatchObject({ isOwn: true, isReworded: false, name: 'N' })
  })
})

describe('the order', () => {
  test('to every place, past both ends, and nowhere', () => {
    expect(ids(movedTo(LIST, 'c', 0))).toBe('cabmine')
    expect(ids(movedTo(LIST, 'a', 2))).toBe('bcamine')
    expect(ids(movedTo(LIST, 'a', 99))).toBe('bcminea')
    expect(ids(movedTo(LIST, 'mine', -5))).toBe('mineabc')
    expect(movedTo(LIST, 'b', 1)).toBe(LIST)
    expect(movedTo(LIST, 'gone', 0)).toBe(LIST)
  })

  test('the keys of the grip stop at both ends', () => {
    expect(['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', 'a'].map((key) => placeOfKey(key, 1, 4))).toEqual([0, 2, 0, 3, null, null])
    expect(['ArrowUp', 'Home'].map((key) => placeOfKey(key, 0, 4))).toEqual([null, null])
    expect(['ArrowDown', 'End'].map((key) => placeOfKey(key, 3, 4))).toEqual([null, null])
    expect(placeOfKey('End', 0, 1)).toBeNull()
  })
})

describe('own cases', () => {
  test('a new one comes last; the same one once more (its first answer was lost) is no second one', () => {
    const form = { ...EMPTY_CASE, name: ' In the  dark ', question: 'Readable?' }
    const added = withOwn(LIST, 'new', form)
    expect(added.at(-1)).toMatchObject({ id: 'new', on: true, isOwn: true, name: 'In the dark' })
    const again = withOwn([...added.slice(0, 2), added.at(-1)!, ...added.slice(2, 4)], 'new', { ...form, question: 'Readable at night?' })
    expect(ids(again)).toBe('abnewcmine')
    expect(again[2]!.question).toBe('Readable at night?')
    expect([ownCount(LIST), ownCount(added), ownCount(without(added, 'mine'))]).toEqual([1, 2, 1])
  })
})

describe('what may not be saved', () => {
  const faults = (form: Partial<RequirementCase>, id: string | null = null) => caseFaults({ ...EMPTY_CASE, ...form }, LIST, id)

  test('no name, no question, a name that another case has in any spelling', () => {
    expect(faults({ name: ' \n ' })).toEqual({ name: { key: 'specs.project.cases.nameMissing' }, question: { key: 'specs.project.cases.questionMissing' } })
    expect(faults({ name: ' NAME  a', question: 'Q' }).name?.key).toBe('specs.project.cases.nameTaken')
    expect(faults({ name: 'Ｎame a', question: 'Q' }).name?.key).toBe('specs.project.cases.nameTaken')
    expect(faults({ name: 'Name a', question: 'Q' }, 'a')).toEqual({})
  })

  test('each field at its limit and one above it, counted in signs and not in halves of them', () => {
    for (const field of ['name', 'question', 'example', 'notNeeded'] as const) {
      const max = CASE_FIELD_CHARS[field]
      const form = { name: 'N', question: 'Q' }
      expect(faults({ ...form, [field]: '😀'.repeat(max) })).toEqual({})
      expect(faults({ ...form, [field]: 'x'.repeat(max + 1) })).toEqual({ [field]: { key: 'specs.project.cases.tooLong', values: { max, count: 1 } } })
    }
  })
})

describe('what is told', () => {
  test('somebody else was quicker, and every other reason in its own words', () => {
    expect(casesProblem(refused('stale_revision', 409))).toEqual({ key: 'specs.project.cases.changedMeanwhile' })
    expect(casesProblem(refused('forbidden', 403)).key).not.toBe('specs.project.cases.changedMeanwhile')
  })

  test('whose list it is, for each of the five states, in words that exist', () => {
    const said = [
      whoseList({ from: 'product', above: null }, 'project'),
      whoseList({ from: 'organisation', above: 'product' }, 'project'),
      whoseList({ from: 'project', above: 'product' }, 'project'),
      whoseList({ from: 'project', above: 'organisation' }, 'project'),
      whoseList({ from: 'product', above: null }, 'org'),
      whoseList({ from: 'organisation', above: 'product' }, 'org'),
    ]
    expect(said.map((x) => x.giveUp && strings[x.giveUp])).toEqual([null, null, "Use Nexgile's list again", "Use the organisation's list", null, "Use Nexgile's list again"])
    expect(new Set(said.map((x) => x.key)).size).toBe(5)
    for (const { key } of said) expect(strings[key]).toBeTruthy()
  })
})
