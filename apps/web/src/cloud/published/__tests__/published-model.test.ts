/** SHW-3: what the cards beside a published creation say and send. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import type { Publication, PublicationMay } from '@nexgile/platform-client'
import { en } from '../../../specs/__tests__/fixtures'
import { audiencesFor, changesOf, choiceOf, choiceWithTheirs, daysWithin, dayWords, isHeldBack, linesWords, personalWords, publishProblem, visitWords } from '../published-model'
import { nameOf, placeOf, publishedPagesPath, publishedPath, publishPath } from '../paths'

const t = en as unknown as TFunction
const MAY: PublicationMay = { audiences: ['people', 'org'], days: 90, asksModel: false, change: true, end: true }
const person = (userId: string) => ({ userId, displayName: userId })
const ONE = { audience: 'org', people: [], visitorsWrite: false, asksModel: false } as unknown as Publication

describe('addresses', () => {
  test('lead to the list, to one of them, and to a creation; anything else is nowhere', () => {
    const rest = (path: string) => placeOf(path.slice(publishedPagesPath('acme-dev').length).replace(/^\//, ''))
    expect(rest(publishedPagesPath('acme-dev'))).toEqual({ at: 'list' })
    expect(rest(publishedPath('acme-dev', 'p1'))).toEqual({ at: 'one', publicationId: 'p1' })
    expect(rest(publishPath('acme-dev', 'w1', 'orders-1'))).toEqual({ at: 'creation', workspaceId: 'w1', creationId: 'orders-1' })
    for (const path of ['of/w1', 'of/w1/c1/x', 'p1/x', 'x/w1/c1']) expect(placeOf(path)).toEqual({ at: 'nowhere' })
  })
  test('hold the name of the page at their end', () => {
    const name = 'aB3_-'.padEnd(22, 'x')
    expect(nameOf(`https://app.example.test/p/${name}`)).toBe(name)
    for (const url of ['https://app.example.test/p/short', 'https://app.example.test/', '']) expect(nameOf(url)).toBeNull()
  })
})

describe('the words', () => {
  test('of a day, with the year when it is another one', () => {
    const now = new Date('2027-01-20T12:00:00Z')
    expect([dayWords('2027-01-07T12:00:00Z', 'en-GB', now), dayWords('2026-04-07T12:00:00Z', 'en-GB', now)]).toEqual(['7 January', '7 April 2026'])
  })
  test('of who opened it', () => {
    const openedAt = new Date(Date.now() - 20 * 60_000).toISOString()
    expect(visitWords({ visitors: 0, linkVisits: 0, openedAt: null }, 'en', t)).toBe('Nobody opened it yet.')
    expect(visitWords({ visitors: 14, linkVisits: 0, openedAt }, 'en', t)).toBe('Opened by 14 people, last 20 minutes ago.')
    expect(visitWords({ visitors: 1, linkVisits: 3, openedAt }, 'en', t)).toBe('Opened by 1 person and 3 times with the link alone, last 20 minutes ago.')
  })
  test('of what was found, also of a kind that this app does not know yet', () => {
    expect(personalWords([{ kind: 'email', count: 1, lines: [4] }], 'en', t)).toBe('1 email address')
    expect(personalWords([{ kind: 'email', count: 2, lines: [4] }, { kind: 'shoe_size', count: 3, lines: [] }], 'en', t)).toBe('2 email addresses and 3 more values')
    expect([linesWords([4], 'en', t), linesWords([4, 9, 1200], 'en', t), linesWords([], 'en', t)]).toEqual(['line 4', 'lines 4, 9, and 1,200', 'in what it keeps'])
  })
  test('of a refusal; one that is not known is told as everywhere in Cowork', () => {
    const refused = (code: string, reason?: string) => publishProblem(Object.assign(new Error('x'), { code, details: { reason } })).key
    expect([refused('conflict', 'changed_meanwhile'), refused('conflict', 'workspace_outdated'), refused('unavailable', 'runner_timeout')]).toEqual(['cloud.published.problem.changed', 'cloud.published.problem.outdated', 'cloud.published.problem.noAnswer'])
    expect(refused('internal')).not.toStartWith('cloud.published.')
  })
})

describe('what somebody chooses', () => {
  test('begins with the people of the organisation, or with as many as the rules allow', () => {
    expect(choiceOf(null, MAY, false)).toEqual({ audience: 'org', people: [], days: 90, visitorsWrite: false, asksModel: false })
    expect(choiceOf(null, { ...MAY, audiences: ['people'] }, false).audience).toBe('people')
    expect(choiceOf({ ...ONE, audience: 'people', people: [person('v')] } as Publication, MAY, false)).toMatchObject({ audience: 'people', people: [person('v')], days: 0 })
  })
  test('names nobody else in a personal space, unless it is so already', () => {
    expect([audiencesFor(false, null), audiencesFor(true, null), audiencesFor(true, 'people')]).toEqual([['org', 'people', 'link'], ['org', 'link'], ['org', 'people', 'link']])
  })
  test('is sent when it is another one than before, and nothing else is', () => {
    const now = choiceOf(ONE, MAY, false)
    expect(changesOf(now, ONE)).toBeNull()
    expect(changesOf({ ...now, days: 7, visitorsWrite: true }, ONE)).toEqual({ days: 7, visitorsWrite: true })
    expect(changesOf({ ...now, audience: 'people', people: [person('v')] }, ONE)).toEqual({ audience: 'people', people: ['v'] })
    const named = { ...ONE, audience: 'people', people: [person('v'), person('m')] } as Publication
    expect(changesOf({ ...choiceOf(named, MAY, false), people: [person('m'), person('v')] }, named)).toBeNull()
    expect(changesOf({ ...choiceOf(named, MAY, false), people: [person('m')] }, named)).toEqual({ people: ['m'] })
    expect(changesOf({ ...choiceOf(named, MAY, false), audience: 'org' }, named)).toEqual({ audience: 'org' })
  })
  test('stays when somebody else changed the page meanwhile, and what was not touched is theirs', () => {
    const base = choiceOf(ONE, MAY, false)
    const theirs = { ...base, audience: 'link' as const, visitorsWrite: true }
    expect(choiceWithTheirs(base, { ...base, days: 7 }, theirs)).toEqual({ ...theirs, days: 7 })
    expect(choiceWithTheirs(base, { ...base, audience: 'people', people: [person('v')] }, theirs)).toEqual({ ...theirs, audience: 'people', people: [person('v')] })
  })
  test('lasts as long as the rules allow at most', () => {
    expect([daysWithin(90), daysWithin(45), daysWithin(1)]).toEqual([[1, 7, 14, 30, 60, 90], [1, 7, 14, 30, 45], [1]])
  })
  test('is held back when the page opens to fewer', () => {
    expect((['org', 'link', 'people', 'nobody'] as const).map((opensTo) => isHeldBack({ audience: 'org', opensTo }))).toEqual([false, false, true, true])
  })
})
