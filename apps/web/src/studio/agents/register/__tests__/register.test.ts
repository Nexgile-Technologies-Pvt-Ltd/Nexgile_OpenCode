/** LIB-1: what the address of the page of all agents says, the words for how an agent is, and the form for one of another platform. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type StudioAgentCard, type StudioRegistryItem } from '@nexgile/platform-client'
import { createInstance, type TFunction } from 'i18next'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { matchStudioRoute, studioAgentPath, studioNewOutsideAgentPath, studioOutsideAgentPath } from '../../../paths'
import { daysOf } from '../AgentPage'
import { ownerInput, tagsOf } from '../dialogs'
import { EVERYTHING, filtersOf, filtersPath, isFiltered, isSameFilters, keyOfItem, withFilters } from '../filters'
import { EMPTY, hasEnded, inputOf, isSame, withCard, wrongIn } from '../outside-fields'
import { reasonWords, registryProblem, shareWords, sinceWords, stateWords, usedWords } from '../registry-words'
import { hostOf } from '../Rows'
import { canKeep } from '../SidePanel'

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
const t = i18n.t as TFunction
const ID = '01a2b336-7bb1-76a8-b5a0-0ad7af9be8f6'
const NOW = Date.parse('2026-12-28T12:00:00.000Z')

describe('the address', () => {
  test('keeps every filter and the order, and reads them again', () => {
    const filters = {
      search: 'invoice & refund', does: 'acts', state: 'no_answer', kind: 'own', folder: ID, tag: 'EU only', owner: `person:${ID}`, model: 'main', tool: 'read:get-invoice', runtime: ID, project: ID, unused: 'yes', sort: 'used',
    } as const
    const path = filtersPath('acme', filters)
    expect(path).toStartWith('/o/acme/studio/agents?search=invoice+%26+refund&')
    expect(filtersOf(path.split('?')[1]!)).toEqual(filters)
    expect(filtersPath('acme', { search: ' ', sort: 'name' })).toBe('/o/acme/studio/agents')
  })
  test('of the page before goes on working', () => {
    expect(filtersOf('search=goods&does=acts&stage=works')).toEqual({ search: 'goods', does: 'acts', state: 'works', sort: 'name' })
    expect(filtersOf('stage=draft&state=tried').state).toBe('tried')
  })
  test('leaves out what is no such word, and the rest holds', () => {
    expect(filtersOf(`does=everything&state=__proto__&folder=x&owner=boss&sort=size&unused=no&tag=${'x'.repeat(61)}&runtime=1&kind=outside&nothing=1`)).toEqual({ ...EVERYTHING, kind: 'outside' })
    expect(filtersOf(`search=${'x'.repeat(500)}`).search).toHaveLength(200)
    expect(filtersOf('owner=role:it-lead').owner).toBe('role:it-lead')
  })
  test('a filter goes with undefined, and the order leaves nothing out', () => {
    const some = withFilters(EVERYTHING, { tag: 'pilot', sort: 'cost' })
    expect([some, withFilters(some, { tag: undefined })]).toEqual([{ search: '', sort: 'cost', tag: 'pilot' }, { search: '', sort: 'cost' }])
    expect([isFiltered(some), isFiltered({ ...EVERYTHING, sort: 'cost' }), isFiltered({ ...EVERYTHING, search: ' ' }), isFiltered({ ...EVERYTHING, search: 'a' })]).toEqual([true, false, false, true])
    expect(isSameFilters({ tag: 'pilot', sort: 'cost', search: '' }, some)).toBe(true)
  })
  test('what is kept already is not offered to keep, and neither is the list with all', () => {
    const [view, other] = [{ id: ID, name: 'Pilots', filters: withFilters(EVERYTHING, { tag: 'pilot' }) }, withFilters(EVERYTHING, { tag: 'pilot', sort: 'used' })]
    expect([canKeep(EVERYTHING, []), canKeep(view.filters, []), canKeep(view.filters, [view]), canKeep(other, [view]), canKeep({ ...EVERYTHING, sort: 'used' }, [])]).toEqual([false, true, false, true, true])
  })
  test('one agent and one of another platform have pages of their own', () => {
    const of = (path: string) => matchStudioRoute(decodeURIComponent(path.slice('/o/acme/studio/'.length)))
    expect(of(studioAgentPath('acme', ID, 'refund-clerk'))).toEqual({ page: 'agent', projectId: ID, agent: 'refund-clerk' })
    expect(of(studioAgentPath('acme', ID, '100 % <b>'))).toEqual({ page: 'agent', projectId: ID, agent: '100 % <b>' })
    expect(of(studioNewOutsideAgentPath('acme'))).toEqual({ page: 'newOutsideAgent' })
    expect(of(studioOutsideAgentPath('acme', ID))).toEqual({ page: 'outsideAgent', outsideId: ID })
    for (const rest of ['agents/x', 'agents/x/y', 'agents/outside', 'agents/outside/x', `agents/${ID}`, `agents/${ID}/a/b`]) expect(matchStudioRoute(rest)).toEqual({ page: 'notFound' })
  })
})

const sign = (more: Partial<NonNullable<StudioRegistryItem['sign']>> = {}) => ({ answers: true, askedAt: '2026-12-28T11:59:00.000Z', since: '2026-12-27T08:00:00.000Z', tookMs: 812, problem: null, ...more })

describe('how an agent is', () => {
  test('says how long an answer took, and since when there is none', () => {
    const since = new Date(NOW - 60_000).toISOString()
    expect(stateWords(t, { state: 'answers', sign: sign(), heardAt: null }, NOW)).toBe('Answers, 0.8 s')
    expect(stateWords(t, { state: 'no_answer', sign: sign({ answers: false, since }), heardAt: null }, NOW)).toBe(`No answer since ${sinceWords(since, NOW)}`)
    expect(stateWords(t, { state: 'not_heard', sign: sign(), heardAt: since }, NOW)).toBe(`Nothing heard since ${sinceWords(since, NOW)}`)
    expect(stateWords(t, { state: 'not_heard', sign: null, heardAt: null }, NOW)).toBe('Nothing heard')
    expect(['works', 'tried', 'released', 'draft', 'not_asked'].map((state) => stateWords(t, { state: state as 'works', sign: null, heardAt: null }, NOW))).toEqual(['At work', 'In tests', 'Released', 'Draft', 'Not asked'])
  })
  test('another day than today stands there with the day', () => {
    expect(sinceWords(new Date(NOW - 60_000).toISOString(), NOW)).not.toContain('2026')
    expect(sinceWords('2026-12-20T08:10:00.000Z', NOW)).toContain('2026')
  })
  test('says why there is no answer, and a word that it does not know as it is', () => {
    const why = (problem: string | null, isOutside = false) => reasonWords(t, sign({ answers: false, problem }), isOutside)
    expect([why('timeout'), why('not_allowed'), why('not_allowed', true), why('odd_word'), why(null), reasonWords(t, sign({ problem: 'timeout' })), reasonWords(t, null)]).toEqual([
      'It took too long.', 'The provider of the model refused the key.', 'Its address leads into a private network, where Studio asks nobody.', 'The reason is “odd_word”.', null, null, null,
    ])
  })
  test('a few of many that failed are never none, and nearly all are never all', () => {
    expect([shareWords(0, 100), shareWords(1, 100_000), shareWords(1, 8), shareWords(9_999, 10_000), shareWords(3, 3), shareWords(0, 0)]).toEqual(['0', '< 0.1', '12.5', '99.9', '100', '0'])
  })
  test('when it worked last', () => {
    expect([usedWords(t, null, NOW), usedWords(t, new Date(NOW - 7_200_000).toISOString(), NOW)]).toEqual(['Not used yet', 'Used 2 hours ago'])
  })
  test('each of the last 30 days has a bar, also one on which it did nothing', () => {
    const days = daysOf([{ day: '2026-12-27', runs: 5, failed: 2, costUsd: '0' }, { day: '2026-11-01', runs: 9, failed: 0, costUsd: '0' }], NOW)
    expect([days.length, days[0]!.day, days.at(-1)!.day, days.at(-2)]).toEqual([30, '2026-11-29', '2026-12-28', { day: '2026-12-27', done: 3, failed: 2 }])
    expect(days.reduce((sum, { done }) => sum + done, 0)).toBe(3)
  })
  test('the place of one of another platform is its host', () => {
    expect([hostOf('https://partner.test/a2a?x=1'), hostOf('Teams, channel Freight'), hostOf('https://')]).toEqual(['partner.test', 'Teams, channel Freight', 'https://'])
  })
  test('two agents never have the same key', () => {
    expect(keyOfItem({ kind: 'outside', outside: { id: ID } } as StudioRegistryItem)).toBe(`outside/${ID}`)
    expect(keyOfItem({ kind: 'own', agent: { id: 'reader', project: { id: ID } } } as StudioRegistryItem)).toBe(`${ID}/reader`)
  })
})

const refused = (code: string, details: Record<string, unknown>, status = 409) => new PlatformApiError({ status, code: code as 'conflict', message: 'English for programs', requestId: 'req-1', details })
const words = (error: unknown) => {
  const problem = registryProblem(t, error)
  return 'text' in problem ? problem.text : problem.key
}

describe('what was refused', () => {
  test('somebody else was faster: who it was, and which agents', () => {
    const agents = [{ name: 'reader', by: { id: ID, name: 'Eddie Editor' } }, { name: 'clerk', by: null }]
    expect(words(refused('conflict', { reason: 'changed', agents, total: 2 }))).toBe('Eddie Editor and Somebody changed 2 of these agents meanwhile, such as reader and clerk. Nothing of yours was saved. Look at what is there now, and save again if it is still right.')
    expect(words(refused('conflict', { reason: 'changed', agents: agents.slice(0, 1), total: 1 }))).toStartWith('Eddie Editor changed reader meanwhile, so nothing of yours was saved.')
    // the service knows the file, and the person the name of the agent
    const items = [{ kind: 'own', agent: { id: 'reader', title: 'Reads letters', project: { id: ID } } }] as StudioRegistryItem[]
    expect(registryProblem(t, refused('conflict', { reason: 'changed', agents: agents.slice(0, 1), total: 1 }), items)).toMatchObject({ text: expect.stringMatching(/^Eddie Editor changed Reads letters meanwhile/) })
  })
  test('a name that is taken, a limit, a secret, a person who left, and a card', () => {
    expect(words(refused('conflict', { reason: 'name_taken', name: 'Finance' }))).toContain('“Finance”')
    expect(words(refused('conflict', { reason: 'renamed', name: 'Money' }))).toContain('“Money”')
    expect(words(refused('limit_reached', { limit: 'studio_agent_tags', max: 20 }, 422))).toBe('An agent can have 20 tags.')
    expect(words(refused('validation_failed', { field: 'sees', reason: 'secret' }, 400))).toStartWith('A password or a key')
    expect(words(refused('validation_failed', { field: 'owner', reason: 'no_member' }, 400))).toStartWith('This person is no member')
    expect(words(refused('validation_failed', { field: 'address', reason: 'sign_in' }, 400))).toStartWith('Whoever asks at this address')
    expect(words(refused('not_found', { reason: 'no_agent', total: 1 }, 404))).toStartWith('One of these agents is not there')
    expect(words(refused('forbidden', {}, 403))).toBe('studio.errors.notAllowed')
  })
})

test('a contract ends with its last day where the reader is', () => {
  const was = process.env.TZ
  try {
    for (const [zone, at, isOver] of [['America/Los_Angeles', '2027-02-01T03:00:00Z', false], ['America/Los_Angeles', '2027-02-01T09:00:00Z', true], ['Europe/Berlin', '2027-01-31T22:59:00Z', false], ['Australia/Sydney', '2027-01-31T14:00:00Z', true]] as const) {
      process.env.TZ = zone
      expect([zone, at, hasEnded('2027-01-31', Date.parse(at))]).toEqual([zone, at, isOver])
    }
  } finally {
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  }
})

describe('what is typed', () => {
  test('tags stand between commas, each of them once', () => {
    expect(tagsOf(' pilot,  customer   data ;Pilot,, EU only\n')).toEqual(['Pilot', 'customer data', 'EU only'])
    expect(tagsOf(' , ')).toEqual([])
  })
  test('who answers: a person, a role or nobody, and nothing while it is not complete', () => {
    const draft = { person: null, role: ' it-lead ' }
    expect([ownerInput({ kind: 'nobody', ...draft }), ownerInput({ kind: 'person', ...draft }), ownerInput({ kind: 'role', ...draft }), ownerInput({ kind: 'role', person: null, role: ' ' }), ownerInput({ kind: 'person', role: '', person: { userId: ID, displayName: 'Mia', email: null } })])
      .toEqual([null, undefined, { kind: 'role', name: 'it-lead' }, undefined, { kind: 'person', id: ID }])
  })
  const full = { ...EMPTY, name: ' Freight   agent ', platform: 'Partner', purpose: 'Finds a parcel.\nAnd says where it is.', does: 'looks', sees: 'Addresses' }
  test('what is missing or wrong is named by field, and an empty contract is none', () => {
    expect(wrongIn(EMPTY)).toEqual({ name: 'missing', platform: 'missing', purpose: 'missing', does: 'missing', sees: 'missing' })
    expect([wrongIn(full), wrongIn({ ...full, cardAddress: 'http://partner.test' }), wrongIn({ ...full, cardAddress: 'https://partner.test' })]).toEqual([{}, { cardAddress: 'notHttps' }, {}])
    expect(inputOf(full)).toEqual({ name: 'Freight agent', platform: 'Partner', purpose: 'Finds a parcel.\nAnd says where it is.', does: 'looks', sees: 'Addresses', address: '', contractUntil: null, cardAddress: null })
    expect([isSame(full, { ...full, name: 'Freight   agent' }), isSame(full, EMPTY)]).toEqual([true, false])
  })
  const card = (more: Partial<StudioAgentCard> = {}): StudioAgentCard => ({ name: 'Freight', description: 'Finds parcels', provider: 'Partner Freight', address: 'https://partner.test/a2a', version: '1', protocol: '1.0', skills: [], ...more })
  test('a card fills in what is empty, and what the card before it said, but not what somebody typed', () => {
    const first = withCard({ ...EMPTY, purpose: 'Mine' }, card(), 'https://partner.test/card.json', null)
    expect(first).toEqual({ fields: { ...EMPTY, name: 'Freight', platform: 'Partner Freight', purpose: 'Mine', address: 'https://partner.test/a2a', cardAddress: 'https://partner.test/card.json' }, filled: ['name', 'platform', 'address'] })
    const second = withCard(first.fields, card({ name: 'Parcels', provider: null }), null, { name: 'Freight', platform: 'Partner Freight', purpose: 'Finds parcels', address: 'https://partner.test/a2a' })
    expect([second.fields.name, second.fields.platform, second.fields.purpose, second.fields.cardAddress, second.filled]).toEqual(['Parcels', 'Partner Freight', 'Mine', 'https://partner.test/card.json', ['name', 'address']])
  })
})
