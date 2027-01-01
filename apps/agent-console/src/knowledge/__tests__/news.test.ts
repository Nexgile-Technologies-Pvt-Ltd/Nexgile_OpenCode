/** What the page says about how a source hears of what is new (KNW-7, #2161). */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type CameIn, lastLook, type News, newsPill, untilFound, whatCameIn, whenIn, whyNoNews } from '../news.ts'
import { changedPlace, newPlace, writtenPlace } from '../document-systems.ts'
import type { SystemSource } from '../sources.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const NOW = Date.parse('2026-12-31T09:15:00Z')
const news = (more: Partial<News> = {}): News => ({
  state: 'arrive', why: null, aboutWhy: null, message: null, address: 'https://agents.example.com/api/v1/notices/sharepoint', since: null, noticeAt: null, renewsAt: null, taken: 0, refused: 0, repeated: 0, lookedAt: null, lookAt: null, rightsAt: null, ...more,
})
const one = (more: Partial<CameIn> = {}) => ({ title: 'Returns 2027', what: 'put' as const, pages: { changed: 1, same: 8 }, heard: 1, rights: 0, groups: 0, ...more }) as CameIn

test('a word or two for each state', () => {
  const all: Array<Partial<News>> = [{}, { state: 'asked' }, { state: 'looks', why: 'no_notices' }, { state: 'looks', why: 'not_reached' }, { state: 'off', why: 'off' }, { state: 'off', why: 'paused' }]
  expect(all.map((more) => Object.values(newsPill(en, news(more))).join(' '))).toEqual(['good Notices arrive', 'none Asked for notices', 'none Every 5 minutes', 'info No notices', 'none Only when it is read', 'none Paused'])
  expect(all.map((more) => newsPill(de, news(more)).text)).toEqual(['Meldungen kommen an', 'Um Meldungen gebeten', 'Alle 5 Minuten', 'Keine Meldungen', 'Nur beim Lesen', 'Angehalten'])
})

test('why none arrive, with what the system or the connection says', () => {
  const why = (texts: typeof en, kind: string, more: Partial<News>) => whyNoNews(texts, kind, news(more))
  expect(why(en, 'google_drive', { why: 'not_reached' })).toBe('Google cannot reach this Runtime from the internet.')
  expect(why(de, 'sharepoint', { why: 'not_reached' })).toBe('Microsoft kann diese Runtime aus dem Internet nicht erreichen.')
  expect(why(en, 'google_drive', { why: 'refused', aboutWhy: 'push.webhookUrlUnauthorized' })).toContain('a host that belongs to the project')
  expect(why(en, 'sharepoint', { why: 'refused', aboutWhy: 'ValidationError <b>' })).toBe('Microsoft did not take the question for notices. It says ValidationError <b>.')
  expect(why(en, 'sharepoint', { why: 'connection', aboutWhy: 'held' })).toMatch(/^The connection to Microsoft cannot be used\. .{10,}/)
  for (const calm of ['off', 'paused', 'no_notices', null]) expect(why(en, 'sharepoint', { why: calm, message: 'x' })).toBeNull()
  // a newer Runtime knows more reasons than this page
  expect([why(en, 'sharepoint', { why: 'moon', message: 'The moon is full.' }), why(en, 'sharepoint', { why: 'moon' }), why(en, 'sharepoint', { why: 'toString', message: 'Words.' })]).toEqual(['The moon is full.', null, 'Words.'])
})

test('when it was looked at last, and how much was new then', () => {
  const source = (more: object = {}, last: object | null = null, kind = 'confluence') => ({ kind, news: news({ state: 'looks', why: 'no_notices', lookedAt: '2026-12-31T09:13:00Z', ...more }), last }) as unknown as SystemSource
  const reading = { because: 'look', begunAt: '2026-12-31T09:13:01Z', pages: { changed: 1, same: 40 } }
  expect(lastLook(en, source(), NOW)).toBe('Last look 2 minutes ago, nothing new.')
  expect(lastLook(en, source({}, reading), NOW)).toBe('Last look 2 minutes ago, 1 page.')
  expect(lastLook(de, source({}, { ...reading, pages: { new: 2, gone: 1 } }, 'google_drive'), NOW)).toBe('Zuletzt nachgesehen vor 2 Minuten, 3 Dateien.')
  // a reading of before, or one that somebody asked for, says nothing about this look
  expect(lastLook(en, source({}, { ...reading, begunAt: '2026-12-31T09:03:01Z' }), NOW)).toContain('nothing new')
  expect(lastLook(en, source({}, { ...reading, because: null }), NOW)).toContain('nothing new')
  expect(lastLook(en, source({ lookedAt: null }), NOW)).toBeNull()
})

test('what one reading brought', () => {
  const says = (more: Partial<CameIn> = {}, texts = en) => whatCameIn(texts, one(more))
  expect(says()).toEqual(['“Returns 2027” was changed'])
  expect(says({ pages: { new: 1 } })).toEqual(['“Returns 2027” is new'])
  expect(says({ what: 'remove', pages: { gone: 1 } })).toEqual(['“Returns 2027” is gone'])
  expect(says({ pages: { changed: 12 }, heard: 12 })).toEqual(['“Returns 2027” and 11 other documents', '12 notices, one reading'])
  expect(says({ pages: { changed: 2 } }, de)).toEqual(['„Returns 2027“ und 1 weiteres Dokument'])
  // who may not read it there hears that something came, and not what
  expect([says({ title: null }), says({ title: null, pages: { changed: 3 } }), says({ title: null, what: 'remove', pages: { gone: 1 } })]).toEqual([['A document was changed that you may not open there'], ['3 documents'], ['A document is gone']])
  expect(says({ what: null, title: null, pages: { same: 9 }, rights: 1, groups: 2, heard: 1 })).toEqual(['Other people may read 1 document now', '2 groups have other people in them now'])
  expect(says({ title: '<b>مرحبا</b> 📎' })).toEqual(['“\u2068<b>مرحبا</b> 📎\u2069” was changed'])
})

test('times are those of the area, and a length is in whole seconds', () => {
  expect([whenIn('en', '2026-12-31T08:14:00Z', NOW, 'Europe/Berlin'), whenIn('de', '2026-12-31T08:14:00Z', NOW, 'Europe/Berlin')]).toEqual(['09:14', '09:14'])
  // it is the first of January there already
  expect(whenIn('en', '2026-12-31T08:14:00Z', Date.parse('2026-12-31T11:30:00Z'), 'Pacific/Auckland')).toContain('2026')
  expect(whenIn('en', '2026-12-30T22:59:00Z', NOW, 'Europe/Berlin')).toMatch(/30 Dec/)
  const plain = (text: string | null) => text?.replaceAll('\u00A0', ' ')
  expect([110_200, 40_000, 125_000, 300, 7_260_000].map((ms) => plain(untilFound('en', { foundAfterMs: ms })))).toEqual(['1 min 50 s', '40 s', '2 min 5 s', '1 s', '2 h 1 min'])
  expect(untilFound('en', { foundAfterMs: null })).toBeNull()
})

test('the switch for asking between two readings is sent only when somebody has changed it', () => {
  const source = { title: 'Rules', repeats: '0 * * * *', atOnce: true, system: { connection: 'sharepoint', place: 'a', names: ['Finance', 'Rules'], rights: 'there' } } as unknown as SystemSource
  expect(newPlace({ connection: 'sharepoint', system: 'sharepoint' }).atOnce).toBe(true)
  const written = writtenPlace(source)
  expect([changedPlace(source, written), changedPlace(source, { ...written, atOnce: false }), changedPlace({ ...source, atOnce: false }, written)]).toEqual([null, { atOnce: false }, { atOnce: true }])
})
