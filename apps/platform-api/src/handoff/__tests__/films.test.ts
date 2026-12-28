/** CWK-5: what is said of the film of a try, and what a project says about its videos. The rest on PostgreSQL: test/handoff-films.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { RUN_FILM_DEEDS } from '@nexgile/platform-client'
import { TRY_DEEDS } from '@nexgile/shared/threads/try-out'
import { filmNote, FILM_ARRIVES_MS, type TryFilmRow } from '../films/store.ts'
import { runVideoSettingsOf } from '../films/settings.ts'

const AT = Date.parse('2026-12-03T10:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()
const DAY = 86_400_000
const film = (o: Partial<TryFilmRow> = {}) => ({ id: 'f', hasVideo: true, isFilmed: true, noRoom: false, createdAt: iso(AT), arrivedAt: iso(AT), pictures: [0, 2], ...o })
const tried = { at: iso(AT), isFilmed: true }
const note = (f: ReturnType<typeof film> | null, now: number, o: { days?: number; tried?: typeof tried } = {}) => filmNote(f, o.tried ?? tried, { days: o.days ?? 90 }, now)

describe('what is said of a film', () => {
  test('without one: that it comes, for an hour after a try that was filmed; nothing for one that was not', () => {
    expect(note(null, AT)).toEqual({ id: null, video: 'coming', noRoom: false, until: null, pictures: 0 })
    expect(note(null, AT + FILM_ARRIVES_MS - 1)?.video).toBe('coming')
    expect(note(null, AT + FILM_ARRIVES_MS)).toBeNull()
    expect(note(null, AT, { tried: { at: iso(AT), isFilmed: false } })).toBeNull()
  })

  test('there until its days are over, to the millisecond, by what the project says now', () => {
    expect(note(film(), AT + 90 * DAY - 1)).toEqual({ id: 'f', video: 'there', noRoom: false, until: iso(AT + 90 * DAY), pictures: 2 })
    expect(note(film(), AT + 90 * DAY)).toEqual({ id: 'f', video: 'gone', noRoom: false, until: null, pictures: 2 })
    expect(note(film(), AT + DAY, { days: 1 })?.video).toBe('gone')
    expect(note(film(), AT + 91 * DAY, { days: 365 })?.video).toBe('there')
    expect(note(film({ hasVideo: false }), AT)?.video).toBe('gone')
  })

  test('none: it could not be made, there was no room, or it never came', () => {
    expect(note(film({ isFilmed: false, hasVideo: false }), AT)).toMatchObject({ video: 'none', noRoom: false })
    expect(note(film({ hasVideo: false, noRoom: true }), AT)).toMatchObject({ video: 'none', noRoom: true })
    const begun = film({ hasVideo: false, arrivedAt: null })
    expect(note(begun, AT + FILM_ARRIVES_MS - 1)?.video).toBe('coming')
    expect(note(begun, AT + FILM_ARRIVES_MS)?.video).toBe('none')
  })
})

test('the platform knows every deed of the agent', () => {
  expect<readonly string[]>(RUN_FILM_DEEDS).toEqual(TRY_DEEDS)
})

test('the settings of a project: what is not there or not valid takes its default', () => {
  const standard = { days: 90, pictureInPullRequest: true }
  for (const settings of [null, undefined, {}, 'x', [], { runVideos: null }, { runVideos: 7 }, { runVideos: { days: 0 } }, { runVideos: { days: 366 } }, { runVideos: { days: '30', pictureInPullRequest: 'no' } }]) expect(runVideoSettingsOf(settings)).toEqual(standard)
  expect(runVideoSettingsOf({ runVideos: { days: 30 } })).toEqual({ days: 30, pictureInPullRequest: true })
  expect(runVideoSettingsOf({ runVideos: { days: 500, pictureInPullRequest: false } })).toEqual({ days: 90, pictureInPullRequest: false })
})
