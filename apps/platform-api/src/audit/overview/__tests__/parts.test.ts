/** The parts of the overview of the audit log that need no database (SEE-6): kinds, times, countries, the rules of the unusual, and who got more rights. */
import { describe, expect, test } from 'bun:test'
import { AUDIT_KINDS, type AuditLook, firstLooks } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json' with { type: 'json' }
import { AUDIT_ACTIONS } from '../../catalogue.ts'
import { actionsOfKind, kindOf } from '../../kinds.ts'
import { countryOf } from '../countries.ts'
import { inTurn } from '../look.ts'
import { GIVEN_RIGHTS, givenBy, WIDENING_ACTIONS } from '../rights.ts'
import { askedTime, piecesOf, timeBefore } from '../time.ts'
import { givenRights, longestPause, newCountries, type PersonDay, stoppedReaders, unusualExports, unusualNights, unusualRefusals } from '../unusual.ts'

const DAY = 86_400_000
const at = (time: string) => new Date(time)

describe('kinds of actions', () => {
  test('every action has one, and the filter by a kind finds exactly its actions', () => {
    const all = Object.keys(AUDIT_ACTIONS)
    expect(all.filter((action) => kindOf(action) === 'other')).toEqual([])
    const found = AUDIT_KINDS.flatMap((kind) => (kind === 'other' ? [] : actionsOfKind(kind).actions.map((action) => [action, kind] as const)))
    expect(found.length).toBe(all.length)
    for (const [action, kind] of found) expect(kindOf(action)).toBe(kind)
    expect(kindOf('old.thing_nobody_knows')).toBe('other')
    expect(actionsOfKind('other').isNone).toBe(true)
  })
  test('the ones that matter stand where a person looks for them', () => {
    expect(['member.role_changed', 'authz.denied', 'audit.exported', 'api_token.created', 'org.updated', 'studio.version.released'].filter((action) => action in AUDIT_ACTIONS).map((action) => [action, kindOf(action)])).toEqual(
      expect.arrayContaining([['member.role_changed', 'rights'], ['authz.denied', 'refused'], ['audit.exported', 'taken_out'], ['org.updated', 'changed']]))
  })
})

describe('the time', () => {
  const berlin = 'Europe/Berlin'
  test('days, also when the clocks change; weeks from Monday; months', () => {
    const october = askedTime({ from: at('2026-10-23T22:00:00Z'), to: at('2026-10-26T23:00:00Z') }, berlin)
    expect(october.steps.map(({ from, to }) => (to.getTime() - from.getTime()) / 3_600_000)).toEqual([24, 25, 24])
    const quarter = askedTime({ from: at('2026-10-01T00:00:00Z'), to: at('2027-01-01T00:00:00Z') }, 'UTC')
    expect([quarter.step, quarter.steps[1]!.from.getUTCDay(), quarter.steps[0]!.from.toISOString(), quarter.steps.at(-1)!.to.toISOString()]).toEqual(['week', 1, '2026-10-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
    const year = askedTime({ from: at('2026-01-15T00:00:00Z'), to: at('2027-01-15T00:00:00Z') }, 'UTC')
    expect([year.step, year.steps.length, year.steps[1]!.from.toISOString()]).toEqual(['month', 13, '2026-02-01T00:00:00.000Z'])
  })
  test('the time before is as many days, by the clock of the zone, and ends at the same hour as now', () => {
    const week = { from: at('2026-10-22T22:00:00Z'), to: at('2026-10-29T23:00:00Z') } // 23 to 29 October in Berlin, with a day of 25 hours
    expect(timeBefore(week, berlin, at('2026-12-01T00:00:00Z'))).toEqual({ from: at('2026-10-15T22:00:00Z'), to: at('2026-10-22T22:00:00Z') })
    expect(timeBefore(week, berlin, at('2026-10-29T08:40:00Z'))).toEqual({ from: at('2026-10-15T22:00:00Z'), to: at('2026-10-22T07:40:00Z') })
    expect(timeBefore({ from: at('2026-10-10T10:00:00Z'), to: at('2026-10-10T16:00:00Z') }, 'UTC', at('2026-12-01T00:00:00Z'))).toEqual({ from: at('2026-10-10T04:00:00Z'), to: at('2026-10-10T10:00:00Z') })
  })
  test('the pieces cover each moment of each step once, in every zone', () => {
    for (const zone of ['UTC', berlin, 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland', 'Pacific/Kiritimati']) {
      const time = askedTime({ from: at('2026-10-20T07:13:00Z'), to: at('2026-11-05T19:47:00Z') }, zone)
      const { days, parts, moved } = piecesOf(time.steps)
      const length = time.steps.map(() => 0)
      for (const { step } of days) length[step]! += DAY
      for (const { from, to, step } of parts) length[step]! += to.getTime() - from.getTime()
      for (const { from, to, step, not } of moved) {
        length[step]! += to.getTime() - from.getTime()
        length[not]! -= to.getTime() - from.getTime()
      }
      expect([zone, length]).toEqual([zone, time.steps.map(({ from, to }) => to.getTime() - from.getTime())])
      expect(new Set(days.map(({ day }) => day)).size).toBe(days.length)
      // never more than half of a day is read again
      expect(moved.reduce((sum, { from, to }) => sum + to.getTime() - from.getTime(), 0)).toBeLessThanOrEqual((days.length * DAY) / 2)
    }
    expect(piecesOf(askedTime({ from: at('2026-10-20T07:00:00Z'), to: at('2026-10-20T09:00:00Z') }, 'UTC').steps)).toMatchObject({ days: [], moved: [], parts: [{ step: 0 }] })
  })
})

test('a country comes from the file in the product; an address of an own network, or a wrong one, has none', () => {
  expect(['193.99.144.80', '8.8.8.8', '2001:4860:4860::8888', '::ffff:193.99.144.80', '10.1.2.3', '192.168.0.1', '127.0.0.1', '::1', 'fd00::1', '', 'nonsense', '999.1.1.1'].map(countryOf)).toEqual(['DE', 'US', 'US', 'DE', null, null, null, null, null, null, null, null])
})

describe('what is unusual', () => {
  const day = (date: string, count: number, person = 'mia'): PersonDay => ({ person, day: date, count, from: at(`${date}T09:00:00Z`), until: at(`${date}T10:00:00Z`) })
  test('refusals: ten or more, and more than three times the worst of the four weeks before', () => {
    const days = (count: number, ...before: PersonDay[]) => unusualRefusals([...before, day('2026-12-20', count)]).filter(({ facts }) => facts.day === '2026-12-20').map(({ facts }) => facts.usual)
    expect([days(9), days(10), days(12, day('2026-12-10', 4)), days(13, day('2026-12-10', 4)), days(13, day('2026-11-21', 9)), days(13, day('2026-11-22', 9)), days(13, day('2026-12-10', 9, 'eddie'))]).toEqual([[], [0], [], [4], [0], [], [0]])
  })
  test('nights: not of somebody who worked in three of the nights before', () => {
    const nights = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((date) => day(date, 2))
    const made = at('2025-01-01T00:00:00Z')
    expect(unusualNights(nights, made).map(({ facts }) => facts.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
    // in the first week of an organisation nothing is usual yet
    expect(unusualNights(nights, at('2026-11-25T00:00:00Z')).map(({ facts }) => facts.day)).toEqual(['2026-12-02', '2026-12-03'])
    expect(unusualNights(nights, at('2026-11-30T00:00:00Z'))).toEqual([])
    // in whatever order the database gives them
    expect(unusualNights(nights.toReversed(), made).map(({ facts }) => facts.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })
  test('countries: the first one of a person is none, each new one is, once', () => {
    const seen = [['mia', 'DE', 1], ['mia', 'PT', 5], ['mia', 'FR', 3], ['eddie', 'US', 2]].map(([person, country, n]) => ({ person: person as string, country: country as string, first: at(`2026-12-0${n}T08:00:00Z`) }))
    expect(newCountries(seen).map(({ subject, facts }) => [subject, facts.country, facts.others])).toEqual([['mia', 'PT', ['DE', 'FR']], ['mia', 'FR', ['DE']]])
  })
  test('files: the first in four weeks, one line a day', () => {
    const taken = ['2026-11-01', '2026-11-20', '2026-12-25', '2026-12-25'].map((date, n) => ({ type: 'user' as const, actor: 'mia', at: at(`${date}T0${n}:00:00Z`), day: date, action: 'audit.exported' }))
    expect(unusualExports(taken).map(({ facts, count }) => [facts.day, count])).toEqual([['2026-11-01', 1], ['2026-12-25', 2]])
  })
  test('rights: five by one person on a day are five lines, six are one', () => {
    const given = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, at: at(`2026-12-01T09:0${i}:00Z`), day: '2026-12-01', action: 'member.role_changed', right: 'admin', to: `p${i}`, type: 'user' as const, actor: 'olivia' }))
    expect(givenRights(given(5)).map(({ count, facts }) => [count, facts.to])).toEqual([[1, 'p0'], [1, 'p1'], [1, 'p2'], [1, 'p3'], [1, 'p4']])
    expect(givenRights(given(6)).map(({ subject, count, facts }) => [subject, count, facts.to])).toEqual([['e0', 6, null]])
  })
  test('a program: after a quarter of an hour at least, or three times its usual pause', () => {
    expect([longestPause(null), longestPause(60), longestPause(300), longestPause(3600)]).toEqual([900, 900, 900, 10_800])
    const reader = { token: 't', last: at('2026-12-01T10:00:00Z'), calls: 9, usualSeconds: 60, awayFrom: null, awayUntil: null }
    expect([stoppedReaders([reader], at('2026-12-01T10:15:00Z')).length, stoppedReaders([reader], at('2026-12-01T10:15:01Z')).length, stoppedReaders([{ ...reader, calls: 2 }], at('2026-12-09T10:00:00Z')).length]).toEqual([0, 1, 0])
  })
})

/** Why the other actions about rights are not told as "a right was widened". */
const GIVES_NONE: Readonly<Record<string, readonly string[]>> = {
  'it takes a right away, or something comes to its end': [
    'api_token.revoked', 'api_token.expired', 'auth.api_token_rejected', 'member.left', 'member.removed', 'member.deputy_ended', 'invitation.revoked', 'join_request.declined', 'role_request.declined',
    'machine.person_removed', 'workspace.access_revoked', 'repository.untrusted', 'specs.area_member.removed', 'specs.member.removed', 'specs.guest.invitation_revoked', 'specs.guest.access_paused',
    'specs.guest.access_ended', 'guest.ended', 'guest.invitation_withdrawn', 'specs.document.unshared', 'specs.agent_chat.unshared', 'sso.domain.lapsed', 'sso.domain.removed', 'sso.provider.disabled',
    'sso.provider.removed', 'directory.refused', 'directory.forgotten', 'oauth.grant_revoked', 'studio.access.taken_away', 'studio.unit.taken_away', 'studio.group.deleted', 'studio.group.person_removed',
    'studio.hosted.help_ended', 'studio.giving.stopped',
  ],
  'somebody asked, and has nothing yet': ['join_request.made', 'role_request.made'],
  'another event beside it tells it': ['role_request.accepted', 'invitation.accepted', 'invitation.resent', 'guest.accepted', 'specs.guest.invitation_resent', 'directory.person_changed', 'directory.group_changed'],
  'it is what everybody has who joins, never Admin': ['member.domain_joined'],
  'it is part of the daily work with one document, one area, one workspace, and its owner gave it': [
    'workspace.access_granted', 'workspace.transferred', 'workspace.owner_changed', 'machine.person_added', 'repository.trusted', 'specs.area_member.changed', 'specs.guest.invited', 'specs.guest.access_changed',
    'specs.guest.access_confirmed', 'specs.document.shared', 'specs.view.shared', 'specs.agent_chat.shared', 'specs.knowledge.source_readers_set', 'specs.knowledge.source_shared', 'specs.private_area.handed_over',
    'studio.skill.shared',
  ],
  'a person passes on, for some days or for good, what they look after themselves': ['member.work_passed_on', 'member.deputy_set', 'member.deputy_changed', 'member.handover_answered', 'member.end_changed'],
  'it says how people sign in or join, and gives nobody a right': [
    'sso.domain.added', 'sso.domain.verified', 'sso.provider.created', 'sso.provider.updated', 'sso.provider.tested', 'sso.provider.activated', 'sso.settings.changed', 'guest.settings_changed',
    'oauth.client_registered', 'oauth.client_changed',
  ],
  'a program gets no more than the person has who allowed it': ['oauth.grant_created'],
  'it changes no right that is there': ['studio.access.new_projects', 'studio.group.created', 'studio.group.changed', 'studio.giving.allowed'],
}

describe('the order of what is worth a look', () => {
  const look = (id: string, day: number, seen = false) => ({ id, kind: id.split(' ')[0], at: at(`2027-01-${10 + day}T10:00:00Z`).toISOString(), seen: seen ? { by: null, at: '', note: 'x' } : null }) as unknown as AuditLook
  const ids = (looks: readonly AuditLook[]) => looks.map(({ id }) => id)
  test('of each kind the newest first, so that a night in which everybody worked hides no refusals', () => {
    const nights = Array.from({ length: 30 }, (_, n) => look(`night ${n}`, 13))
    expect(ids(inTurn([...nights, look('refusals 1', 11), look('refusals 2', 10, true), look('sending', 10), look('refusals 3', 9)]))).toEqual(
      ['night 0', 'refusals 1', 'sending', 'night 1', 'refusals 2', 'night 10', 'refusals 3', ...ids(nights).sort().slice(3)])
  })
  test('where there is little room, those that nobody has seen go before; one that was just marked stays where it was', () => {
    const all = [look('a', 9, true), look('b', 8), look('c', 7, true), look('d', 6), look('e', 5)]
    expect(ids(firstLooks(all, 5))).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(ids(firstLooks(all, 3))).toEqual(['b', 'd', 'e'])
    expect(ids(firstLooks(all, 4))).toEqual(['a', 'b', 'd', 'e'])
    expect(ids(firstLooks(all, 2, new Set(['c'])))).toEqual(['b', 'c', 'd'])
  })
})

describe('who got more rights', () => {
  test('more is told, less and the same are not', () => {
    const role = (from: string, to: string) => givenBy('member.role_changed', { from, to }, 'mia')?.right ?? null
    expect([role('viewer', 'editor'), role('editor', 'admin'), role('admin', 'owner'), role('admin', 'editor'), role('editor', 'editor'), role('nobody', 'viewer')]).toEqual(['editor', 'admin', 'owner', null, null, null])
    const joined = (role: string) => [givenBy('sso.member.jit_added', { role }, 'mia')?.right ?? null, givenBy('invitation.created', { role }, 'i')?.right ?? null]
    expect([joined('viewer'), joined('editor'), joined('admin')]).toEqual([[null, null], [null, null], ['admin', 'invited_admin']])
    expect(givenBy('studio.group.person_added', { userId: 'mia' }, 'g')).toEqual({ right: 'group', to: 'mia' })
    expect([givenBy('specs.member.added', { role: 'editor' }, 'mia'), givenBy('specs.member.added', { role: 'owner' }, 'mia')]).toEqual([null, { right: 'spec_owner', to: 'mia' }])
    expect(givenBy('org.updated', {}, null)).toBeNull()
    expect(givenBy('member.role_changed', {}, null)).toBeNull()
  })
  test('each action that can give a right is in the catalogue, and each right has both texts', () => {
    expect(WIDENING_ACTIONS.length).toBeGreaterThan(10)
    for (const action of WIDENING_ACTIONS) expect(Object.keys(AUDIT_ACTIONS)).toContain(action)
    for (const right of GIVEN_RIGHTS) for (const key of [`right.${right}`, `right.name.${right}`]) expect((en as Record<string, string>)[`web.settings.audit.look.${key}`], key).toBeString()
  })
  test('every action whose name speaks of a right or a role is looked at, or named here with why it gives none', () => {
    const none = Object.values(GIVES_NONE).flat()
    const about = Object.keys(AUDIT_ACTIONS).filter((action) => kindOf(action) === 'rights' && !WIDENING_ACTIONS.includes(action))
    expect(about.filter((action) => !none.includes(action))).toEqual([])
    expect(none.filter((action) => !about.includes(action))).toEqual([])
  })
})
