/**
 * What a knowledge base reads by itself (KBS-6, #1999, and KBS-8, #2001), in two places: the page of the Console says at once what cannot be, and has the words for each group and
 * each reason, and the Runtime decides. The rules of the Runtime are asked themselves. The Console imports only types of the Runtime, so this test stands here.
 */
import { describe, expect, test } from 'bun:test'
import {
  addressIn, cronOf, DAYS, FILE_WHYS, givenOf, GROUP_TONES, groupName, GROUPS, LIMITS, newSource, NO_BROWSER_WHYS as NO_BROWSER_WORDS, PAGE_WHYS as WORDS, PROBLEM_WHYS as PROBLEM_WORDS, READING_WHYS as READING_WORDS, REPEATS, SYSTEM_ENDED, takenOf, USUAL, type WrittenSource, writtenOf, wrongSource, WAYS_TO_READ as WAYS,
} from '../../apps/agent-console/src/knowledge/sources.ts'
import { CLOSED_WHYS as CLOSED_WORDS, movedTo, nameOfPlace } from '../../apps/agent-console/src/knowledge/document-systems.ts'
import { NEWS_WHYS as NEWS_WORDS } from '../../apps/agent-console/src/knowledge/news.ts'
import { LOOK_MINUTES, sendsNotices } from '../../apps/agent-console/src/knowledge/notices.ts'
import { SYSTEMS } from '../../apps/agent-console/src/knowledge/systems.ts'
import { textsOf } from '../../apps/agent-console/src/i18n/all.ts'
import { cronProblem } from '../../packages/agent-spec/src/schema/index.ts'
import {
  aboutSystem, CLOSED_WHYS, DEEPEST, isPattern, LONGEST_SELECTOR, MOST_PAGES, MOST_PATTERNS, MOST_PLACES, MOST_SOURCES, MOST_STARTS, NEWS_WHYS, NO_BROWSER_WHYS, NOTICES_AT, PAGE_GROUPS, PAGE_WHYS, pageAddress, PROBLEM_WHYS, READING_WHYS, SYSTEM_NAMES, titleOfPlace, USUAL_REPEAT, USUAL_WEBSITE, usualRepeat, WAYS_TO_READ,
  whyOfPage, whyOfReading,
} from '../../packages/agent-runtime/src/knowledge-sources/index.ts'
import { LOOK_EVERY_MS } from '../../packages/agent-runtime/src/store/index.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const written = (more: Partial<WrittenSource> = {}): WrittenSource => ({ ...newSource(en), start: 'help.example.test', ...more })

test('the page has the limits of the Runtime, and offers what is usual there', () => {
  expect(LIMITS).toMatchObject({ sources: MOST_SOURCES, starts: MOST_STARTS, patterns: MOST_PATTERNS, deepest: DEEPEST, pages: MOST_PAGES, selector: LONGEST_SELECTOR, places: MOST_PLACES })
  expect([...WAYS].toSorted()).toEqual([...WAYS_TO_READ].toSorted())
  expect(Object.keys(NO_BROWSER_WORDS).toSorted()).toEqual([...NO_BROWSER_WHYS].toSorted())
  expect(USUAL).toEqual({ depth: USUAL_WEBSITE.depth, most: USUAL_WEBSITE.most, repeats: USUAL_REPEAT })
  for (const texts of [en, de]) {
    const { website, repeats } = givenOf({ ...newSource(texts), start: 'help.example.test' })
    expect([website, repeats]).toEqual([{ ...USUAL_WEBSITE, take: [], leave: [], start: ['help.example.test'] }, USUAL_REPEAT])
  }
})

test('each time that the page offers is a schedule that the Runtime takes', () => {
  const all = [...REPEATS.filter((one) => one !== null), ...DAYS.flatMap((day) => ['00:00', '02:00', '23:59'].map((time) => cronOf(day, time)!))]
  expect(all.length).toBe(34)
  for (const cron of all) expect([cron, cronProblem(cron), /^\d{1,2} /.test(cron)]).toEqual([cron, null, true])
})

test('the page has a word for each group, and a sentence for each reason, in both languages', () => {
  expect(GROUPS.toSorted()).toEqual([...PAGE_GROUPS].toSorted())
  expect(Object.keys(GROUP_TONES).toSorted()).toEqual([...PAGE_GROUPS].toSorted())
  expect(Object.keys(WORDS).toSorted()).toEqual([...PAGE_WHYS].toSorted())
  expect(Object.keys(READING_WORDS).toSorted()).toEqual([...READING_WHYS].toSorted())
  for (const { t } of [en, de]) {
    const said = [...GROUPS.map((group) => t(`bases.sources.group.${group}`)), ...Object.values(WORDS).map((key) => t(key)), ...Object.values(READING_WORDS).map((key) => t(key))]
    expect([said.filter((one) => one === '' || one.startsWith('bases.')), new Set(said).size]).toEqual([[], said.length])
  }
})

test('the page knows each document system as the Runtime does', () => {
  expect(Object.keys(SYSTEMS).toSorted()).toEqual([...SYSTEM_NAMES].toSorted())
  for (const name of SYSTEM_NAMES) expect([name, SYSTEMS[name].title, SYSTEMS[name].hasRights, SYSTEMS[name].repeats]).toEqual([name, aboutSystem(name).title, aboutSystem(name).hasRights, usualRepeat(name)])
})

test('the page knows why no notices arrive, which systems send some, and how often the others are asked (KNW-7)', () => {
  // these three are no trouble, and stand in other words
  expect([...Object.keys(NEWS_WORDS), 'off', 'paused', 'no_notices'].toSorted()).toEqual([...NEWS_WHYS].toSorted())
  expect(SYSTEM_NAMES.filter(sendsNotices).toSorted()).toEqual(Object.keys(NOTICES_AT).toSorted() as never)
  expect(LOOK_MINUTES * 60_000).toBe(LOOK_EVERY_MS)
})

test('a source without a name of its own is called like its place on both sides, and goes on so with another place', () => {
  const long = '📎'.repeat(150)
  for (const names of [['IT Service'], ['IT Service', 'Documents', 'Guides'], [long, long], ['Straße ', ' مرحبا'], ['a', '<b>b</b>']]) expect(nameOfPlace(names)).toBe(titleOfPlace({ names }, LIMITS.title))
  const [old, next] = [{ id: '1', names: ['IT Service', 'Documents', 'Guides'] }, { id: '2', names: ['IT Service', 'Documents'] }]
  expect(movedTo({ place: old, title: titleOfPlace(old, LIMITS.title) }, next)).toEqual({ place: next, title: 'IT Service / Documents' })
  // one that somebody gave stays, and so does an empty one, which the Runtime fills
  expect([movedTo({ place: old, title: 'Our guides' }, next), movedTo({ place: old, title: '' }, next), movedTo({ place: null, title: '' }, next)]).toEqual([{ place: next }, { place: next }, { place: next }])
})

test('the page has a sentence for each reason of a document system, and another one than for a website just where the Runtime has one', () => {
  expect(Object.keys(PROBLEM_WORDS).toSorted()).toEqual([...PROBLEM_WHYS].toSorted())
  expect(Object.keys(CLOSED_WORDS).toSorted()).toEqual([...CLOSED_WHYS].toSorted())
  const name = 'google_drive:1a2B'
  expect(Object.keys(FILE_WHYS).toSorted()).toEqual(PAGE_WHYS.filter((why) => whyOfPage(why, name) !== whyOfPage(why)).toSorted())
  const said = (kind: string, why: string) => whyOfReading({ kind, why, aboutWhy: null })
  expect(Object.keys(SYSTEM_ENDED).toSorted()).toEqual(READING_WHYS.filter((why) => said('google_drive', why) !== said('website', why)).toSorted())
  for (const { t } of [en, de]) {
    const all = [...Object.values(PROBLEM_WORDS), ...Object.values(CLOSED_WORDS), ...Object.values(SYSTEM_ENDED), ...Object.values(FILE_WHYS).filter((key) => key.includes('.there.'))].map((key) => t(key))
    expect([all.filter((one) => one === '' || one.startsWith('bases.')), new Set(all).size]).toEqual([[], all.length])
    expect(new Set(GROUPS.map((group) => groupName({ t }, group, true))).size).toBe(GROUPS.length)
  }
})

describe('the page says no to the same as the Runtime', () => {
  test('of an address', () => {
    for (const text of ['help.example.test', 'https://help.example.test/a b', 'http://help.example.test:8080/?a=1#part', 'help.example.test:8080/x', 'localhost:4166', 'https://[::1]/', 'mailto:adam@acme.test', 'ftp://help.example.test/', 'data:text/html,x', '//help.example.test', '', ' ', 'https://']) {
      const byRuntime = pageAddress(/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]+:\d+(?:\/|$)/.test(text) ? text : `https://${text}`)
      expect([text, addressIn(text) !== null]).toEqual([text, byRuntime !== null])
    }
  })
  test('of the pages to take', () => {
    for (const page of ['/', '/guides/*', '*', '*.pdf', 'https://help.example.test/de/*', 'https://help.example.test', 'guides/*', '?a=1', 'ftp://x/y', '/ä/*', '/a,b', '/a;b']) {
      expect([page, takenOf(page).take]).toEqual([page, [page]])
      expect([page, wrongSource(written({ taken: page }), { isNew: true }).taken === undefined]).toEqual([page, isPattern(page)])
    }
  })
  test('of the numbers', () => {
    for (const depth of [-1, 0, 4, DEEPEST, DEEPEST + 1]) expect([depth, wrongSource(written({ depth: String(depth) }), { isNew: true }).depth === undefined]).toEqual([depth, depth >= 0 && depth <= DEEPEST])
    for (const most of [0, 1, MOST_PAGES, MOST_PAGES + 1]) expect([most, wrongSource(written({ most: String(most) }), { isNew: true }).most === undefined]).toEqual([most, most >= 1 && most <= MOST_PAGES])
  })
})

test('what the Runtime has stands in the form as it is, and is sent back as the same', () => {
  const website = { start: ['https://help.example.test/', 'https://www.example.test/a?b=1'], take: ['/guides/*', '/a,b/*'], leave: ['/guides/old/*', 'https://help.example.test/x;y'], depth: 0, most: 10_000, files: true, connection: 'help-members', read: 'auto' as const, waitsFor: 'main > article', leavesOut: '.a, .b', places: ['cdn.example.test', 'data.example.test:8443'] }
  for (const texts of [en, de]) expect(givenOf(writtenOf(texts, { title: 'Help', repeats: null, website } as Parameters<typeof writtenOf>[1]))).toEqual({ title: 'Help', repeats: null, website })
})
