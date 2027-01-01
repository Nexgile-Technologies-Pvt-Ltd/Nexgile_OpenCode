/** Where Studio's notifications lead (#1580). */
import { describe, expect, test } from 'bun:test'
import type { InboxItem } from '../../notifications/inbox-store'
import { linkFor } from '../../notifications/links'
import { studioAccessLink, studioReleaseLink } from '../notification-links'

const [PROJECT, RELEASE] = ['0195d8a4-6c1e-7a00-8000-0000000000f1', '0195d8a4-6c1e-7a00-8000-0000000000f2']
const ORG = { slug: 'acme-dev' }
const link = (payload: unknown) => studioReleaseLink({ payload } as Pick<InboxItem, 'payload'>, ORG)

test('agents for which nobody answers: the list with exactly those', () => {
  expect(linkFor({ type: 'studio.agents.nobody', payload: { personName: 'Kim', count: 2 } } as unknown as InboxItem, ORG)).toBe('/o/acme-dev/studio/agents?owner=nobody')
})

test('content rules of the organisation: their page', () => {
  for (const type of ['studio.rules.waits', 'studio.rules.decided']) expect(linkFor({ type, payload: { number: 9, actorName: 'Ada' } } as unknown as InboxItem, ORG)).toBe('/o/acme-dev/studio/content-rules')
})

test('what waits for a second person (#2215): its own page, skills that came in together on one, and an id that is none to Studio', () => {
  const to = (did: 'waits' | 'decided', payload: object) => linkFor({ type: `studio.library.${did}`, payload: { name: 'Refund letters', version: 2, more: 0, ...payload } } as unknown as InboxItem, ORG)
  for (const did of ['waits', 'decided'] as const) {
    expect(to(did, { what: 'skill', id: RELEASE })).toBe(`/o/acme-dev/studio/skills/${RELEASE}`)
    expect(to(did, { what: 'table', id: RELEASE })).toBe(`/o/acme-dev/studio/decision-tables/${RELEASE}`)
    expect(to(did, { what: 'app', id: RELEASE })).toBe(`/o/acme-dev/studio/store/${RELEASE}`)
    for (const id of ['../../settings', '', 5, null]) for (const what of ['skill', 'table', 'app']) expect(to(did, { what, id })).toBe('/o/acme-dev/studio')
  }
  expect(to('waits', { what: 'skill', id: RELEASE, more: 39 })).toBe(`/o/acme-dev/studio/skills/${RELEASE}/together`)
  // what is decided has no page any more on which all of it stands
  expect(to('decided', { what: 'skill', id: RELEASE, more: 39 })).toBe(`/o/acme-dev/studio/skills/${RELEASE}`)
  const inside = (payload: object) => linkFor({ type: 'studio.proposal.waits', payload: { projectId: PROJECT, name: 'Refunds', title: 'Runs', ...payload } } as unknown as InboxItem, ORG)
  expect(inside({ what: 'set', at: RELEASE })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/tests?set=${RELEASE}`)
  expect(inside({ what: 'judge', at: 'sums' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/tests?page=judges&judge=sums`)
  expect(inside({ what: 'judge', at: 'a&step=b#c' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/tests?page=judges`)
  expect(inside({ what: 'set', at: '../../../account' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/tests`)
  expect(inside({ projectId: '../../../account', what: 'set', at: RELEASE })).toBe('/o/acme-dev/studio')
})

test('a unit without an administrator (ORG-3): its page, and an id that is none to all units', () => {
  const to = (unitId: unknown) => linkFor({ type: 'studio.unit.no_administrator', payload: { unitId, name: 'Finance', personName: 'Kim' } } as unknown as InboxItem, ORG)
  expect(to(PROJECT)).toBe(`/o/acme-dev/studio/units/${PROJECT}`)
  for (const none of ['../../settings', '', 5, null]) expect(to(none)).toBe('/o/acme-dev/studio/units')
})

test('a note that names somebody: the picture with this note open, and an id that is none to Studio', () => {
  const to = (payload: object) => linkFor({ type: 'studio.note.named', payload: { name: 'Refunds', actorName: 'Ada', ...payload } } as unknown as InboxItem, ORG)
  expect(to({ projectId: PROJECT, noteId: 'plant-kiel' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}?note=plant-kiel`)
  expect(to({ projectId: PROJECT, noteId: 'a&step=b#c' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}?note=a%26step%3Db%23c`)
  expect(to({ projectId: '../../../account', noteId: 'plant-kiel' })).toBe('/o/acme-dev/studio')
})

test('an answer that was not right: the number or the table in the business map (DAT-6)', () => {
  const to = (payload: object) => linkFor({ type: 'studio.answer.not_right', payload: { name: 'Sales', actorName: 'Ada', what: 'time', entryTitle: 'Turnover', ...payload } } as unknown as InboxItem, ORG)
  expect(to({ projectId: PROJECT, kind: 'number', entryId: 'turnover' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/map?entry=number%2Fturnover`)
  expect(to({ projectId: PROJECT, kind: 'object', entryId: 'a&step=b#c' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/map?entry=object%2Fa%26step%3Db%23c`)
  expect(to({ projectId: PROJECT })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/map`)
  expect(to({ projectId: '../../../account', kind: 'number', entryId: 'turnover' })).toBe('/o/acme-dev/studio')
})

test('a finding (EVA-8): its page, the page over all agents, and an id that is none to the project', () => {
  const to = (type: string, payload: unknown) => linkFor({ type, payload } as unknown as InboxItem, ORG)
  for (const type of ['studio.finding.critical', 'studio.finding.back', 'studio.finding.given']) {
    expect(to(type, { projectId: PROJECT.toUpperCase(), findingId: RELEASE })).toBe(`/o/acme-dev/studio/findings/${PROJECT}/${RELEASE}`)
    for (const none of ['../../settings', '', 'all', 5, null]) {
      expect(to(type, { projectId: PROJECT, findingId: none })).toBe(`/o/acme-dev/studio/projects/${PROJECT}`)
      expect(to(type, { projectId: none, findingId: RELEASE })).toBe('/o/acme-dev/studio')
    }
  }
  expect(to('studio.findings.digest', { ofAll: true })).toBe('/o/acme-dev/studio/findings')
  for (const payload of [{ ofAll: false }, {}, null]) expect(to('studio.findings.digest', payload)).toBe('/o/acme-dev/studio/findings?only=mine')
})

test('projects for other organisations (LIB-4): what the own one gives, what the person reported, and the project that was made from one', () => {
  const to = (type: string, payload: object) => linkFor({ type, payload } as unknown as InboxItem, ORG)
  expect(to('studio.given.decided', { givenId: RELEASE, name: 'Late', number: 1, what: 'approved' })).toBe('/o/acme-dev/studio/store/giving')
  expect(to('studio.given.answered', { givenId: RELEASE, name: 'Late' })).toBe('/o/acme-dev/studio/store/giving?part=reported')
  expect(to('studio.given.ended', { projectId: PROJECT, name: 'Mine', from: 'Late' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}`)
  for (const none of ['../../settings', '', 5, null]) expect(to('studio.given.ended', { projectId: none })).toBe('/o/acme-dev/studio')
})

test('a branch that somebody brings into another one (BLD-9): that one, on the page of the branches', () => {
  const to = (payload: unknown) => ['studio.promotion.waits', 'studio.promotion.decided'].map((type) => linkFor({ type, payload } as unknown as InboxItem, ORG))
  expect(to({ projectId: PROJECT, promotionId: RELEASE })).toEqual(Array(2).fill(`/o/acme-dev/studio/projects/${PROJECT}/git?bring=${RELEASE}`))
  for (const none of ['../../settings', '', 5, null]) {
    expect(to({ projectId: PROJECT, promotionId: none })).toEqual(Array(2).fill(`/o/acme-dev/studio/projects/${PROJECT}/git`))
    expect(to({ projectId: none, promotionId: RELEASE })).toEqual(Array(2).fill('/o/acme-dev/studio'))
  }
})

describe('a release', () => {
  test('its own page, for both kinds of notices', () => {
    for (const type of ['studio.release.waits', 'studio.release.decided']) {
      expect(linkFor({ type, payload: { projectId: PROJECT, releaseId: RELEASE } } as unknown as InboxItem, ORG)).toBe(`/o/acme-dev/studio/projects/${PROJECT}/releases?release=${RELEASE}`)
    }
  })

  test('an id that is none leads to the page above, and never anywhere else', () => {
    expect(link({ projectId: PROJECT.toUpperCase(), releaseId: '../../settings' })).toBe(`/o/acme-dev/studio/projects/${PROJECT}/releases`)
    for (const payload of [null, {}, { projectId: '../../../account', releaseId: RELEASE }, { projectId: `${PROJECT}/map`, releaseId: RELEASE }, { projectId: 7 }]) expect(link(payload)).toBe('/o/acme-dev/studio')
  })
})

describe('somebody who let themselves into a project', () => {
  test('leads to the people of the project, and an id that is none to Studio', () => {
    expect(linkFor({ type: 'studio.access.let_in', payload: { projectId: PROJECT, name: 'Refunds', actorName: 'Ada', may: 'look' } } as unknown as InboxItem, ORG)).toBe(`/o/acme-dev/studio/projects/${PROJECT}/members`)
    // ORG-4: whoever asks to unlock, and what is locked, stand on the same page
    for (const type of ['studio.lock.asked', 'studio.lock.ended']) expect(linkFor({ type, payload: { projectId: PROJECT, name: 'Refunds', actorName: 'Ada', part: 'file' } } as unknown as InboxItem, ORG)).toBe(`/o/acme-dev/studio/projects/${PROJECT}/members`)
    for (const payload of [null, {}, { projectId: '../../../account' }, { projectId: 7 }]) expect(studioAccessLink({ payload } as Pick<InboxItem, 'payload'>, ORG)).toBe('/o/acme-dev/studio')
  })
})
