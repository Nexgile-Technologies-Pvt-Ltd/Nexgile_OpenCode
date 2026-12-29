/** CWK-5: the chapters of a film, what is seen at a second, its text in words, and the place that an address names. */
import { describe, expect, test } from 'bun:test'
import { RUN_FILM_DEEDS } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import { chapterAt, chaptersOf, deedKey, filmPlaceOf, noVideoKey, partEnd, pictureUrl, toldSteps, videoUrl, withFilmPlace } from '../film-model'
import { runLinkTarget } from '../RunLinkPage'
import { film, FILM_ID, RUN_ID, triedLine, triedOut } from './fixtures'

const TRIED = triedOut({ extras: [{ what: 'Paying twice', result: 'does_not_hold', sentence: 'It took the money twice.', second: 61 }] })

describe('chapters', () => {
  test('the lines, then what a user could do wrong, each with its second and its picture', () => {
    const chapters = chaptersOf(TRIED, film({ pictures: [{ place: 0, line: 1, extra: null }, { place: 4, line: null, extra: 0 }] }))
    expect(chapters.map(({ key, second, picture, result }) => [key, second, picture, result])).toEqual([
      ['line-1', 14, 0, 'holds'], ['line-2', 38, null, 'holds'], ['line-3', 55, null, 'holds'], ['extra-0', 61, 4, 'does_not_hold'],
    ])
    expect(chapters[3]).toMatchObject({ text: 'Paying twice', sentence: 'It took the money twice.' })
  })
  test('before the film is read there are no pictures, and a line that could not be tried has no second', () => {
    const chapters = chaptersOf(triedOut({ lines: [triedLine(1), triedLine(2, 'could_not_try', { second: undefined })] }), null)
    expect(chapters.map(({ second, picture }) => [second, picture])).toEqual([[14, null], [null, null]])
  })
  test('what is seen at a second is the chapter that began last, in whatever order they stand', () => {
    const chapters = chaptersOf(triedOut({ lines: [triedLine(1, 'holds', { second: 50 }), triedLine(2, 'holds', { second: 0 }), triedLine(3, 'could_not_try', { second: undefined })] }), null)
    expect([0, 49, 50, 900].map((second) => chapterAt(chapters, second)?.key)).toEqual(['line-2', 'line-2', 'line-1', 'line-1'])
    expect(chapterAt(chaptersOf(triedOut(), null), 13)).toBeNull()
    expect(chapterAt([], 5)).toBeNull()
  })
  test('a part ends where the next one begins, in whatever order they stand; the last one has no end', () => {
    const chapters = [{ second: 50 }, { second: 14 }, { second: null }, { second: 14 }, { second: 38 }]
    expect([14, 38, 50].map((second) => partEnd(chapters, second))).toEqual([38, 50, null])
    expect(partEnd([], 0)).toBeNull()
  })
})

describe('in words', () => {
  test('what was done stands under the line it was done for, in the order of the video', () => {
    const told = toldSteps(chaptersOf(triedOut(), null), film().steps)
    expect(told.map(({ chapter, steps }) => [chapter?.key ?? null, steps.map((step) => step.what)])).toEqual([[null, ['/sign-in']], ['line-1', ['/basket', 'Merge']], ['line-2', ['Number']], ['line-3', []]])
  })
  test('no part for the start when nothing was done there, and nothing at all without chapters and steps', () => {
    expect(toldSteps(chaptersOf(triedOut(), null), []).map((part) => part.chapter?.key)).toEqual(['line-1', 'line-2', 'line-3'])
    expect(toldSteps([], [])).toEqual([])
  })
  test('each deed has words, with a name and without', () => {
    for (const did of RUN_FILM_DEEDS) {
      const [unnamed, named] = [deedKey({ did }), deedKey({ did, what: 'Save' })]
      for (const key of [unnamed, named]) expect(en(key, { what: 'Save' }), key).not.toContain('specs.')
      expect(en(unnamed), unnamed).not.toContain('{{')
    }
    expect(en(deedKey({ did: 'click', what: 'Save' }), { what: 'Save' })).toBe('Presses "Save"')
  })
})

test('why there is no video', () => {
  const of = (video: 'coming' | 'there' | 'gone' | 'none', noRoom = false) => noVideoKey({ video, noRoom })?.split('.').at(-1) ?? null
  expect([of('there'), of('coming'), of('gone'), of('none'), of('none', true)]).toEqual([null, null, 'gone', 'notMade', 'noRoom'])
})

test('the files are asked for through the session, never at the storage', () => {
  expect(videoUrl('o', RUN_ID, FILM_ID)).toBe(`/api/v1/orgs/o/cloud-runs/${RUN_ID}/films/${FILM_ID}/video`)
  expect(pictureUrl('o/..', RUN_ID, FILM_ID, 2)).toBe(`/api/v1/orgs/o%2F../cloud-runs/${RUN_ID}/films/${FILM_ID}/pictures/2`)
})

describe('the place in an address', () => {
  test('a round and a second', () => {
    expect(filmPlaceOf('?round=1&at=14')).toEqual({ round: 1, at: 14 })
    expect(filmPlaceOf('?at=0')).toEqual({ round: null, at: 0 })
    expect(filmPlaceOf('')).toEqual({ round: null, at: null })
  })
  test('what is no place counts for nothing', () => {
    for (const wrong of ['?round=0&at=-1', '?round=1.5&at=1e3', '?round=101&at=100001', '?round=%3Cb%3E&at=abc', '?round=&at=', '?round=99999999999999999999&at=99999999999999999999']) expect(filmPlaceOf(wrong)).toEqual({ round: null, at: null })
  })
  test('it is put into the address, and the rest of that stays', () => {
    expect(withFilmPlace('', { round: 1, at: 14 })).toBe('?round=1&at=14')
    expect(withFilmPlace('?chat=abc&at=3', { round: 2, at: 0 })).toBe('?chat=abc&at=0&round=2')
    expect(withFilmPlace('?round=1&at=3', { round: null, at: null })).toBe('')
    expect(withFilmPlace('', { round: 1, at: null })).toBe('?round=1')
  })
})

test('where the link of a pull request leads: the page of the run, at the second it names; the project for a run of no item', () => {
  const place = { orgSlug: 'acme-dev', projectKey: 'SHOP', itemKey: 'SHOP-2', runId: RUN_ID }
  expect(runLinkTarget(place, '?round=1&at=14&next=//evil.example')).toBe(`/o/acme-dev/specs/SHOP/items/SHOP-2/runs/${RUN_ID}?round=1&at=14`)
  expect(runLinkTarget(place, '')).toBe(`/o/acme-dev/specs/SHOP/items/SHOP-2/runs/${RUN_ID}`)
  expect(runLinkTarget({ ...place, itemKey: null }, '?round=1&at=14')).toBe('/o/acme-dev/specs/SHOP')
})
