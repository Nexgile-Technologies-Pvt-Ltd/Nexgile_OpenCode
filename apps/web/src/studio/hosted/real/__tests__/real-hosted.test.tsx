/** The page of a hosted Runtime for real work (RDY-6) without a browser: what it says in each state, to whom, and what the forms find wrong. In the browser: apps/web/e2e/studio/real-hosted.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import {
  STUDIO_HOSTED_DOMAIN_PROBLEMS, STUDIO_HOSTED_DOMAIN_STATES, STUDIO_HOSTED_KEY_PROVIDERS, STUDIO_HOSTED_LIMITS as L, STUDIO_HOSTED_PARTS, STUDIO_HOSTED_PROBLEMS, STUDIO_HOSTED_SIZES, STUDIO_HOSTED_STATES, STUDIO_HOSTED_STEPS,
  STUDIO_HOSTED_STOPS, type StudioHosted, StudioHostedLook, StudioHostedOrder, type StudioHostedStep,
} from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../../shell/__tests__/fake-fetch'
import { matchStudioRoute, studioHostedPath } from '../../../paths'
import { checkSignIn } from '../dialogs'
import { checkOrder, keyOf, linesOf } from '../OrderCard'
import { lookAgainAfter, RealHostedView } from '../RealHostedPage'
import { CLOUDS, DOMAIN_PROBLEMS, DOMAIN_STATES, foundIn, hostedProblem, isChanged, PARTS, PROBLEMS, SIZES, STATES, stepsOf, STOPS } from '../words'

setupI18n()
const t = i18n.getFixedT('en')
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const nothing = () => {}

const AT = '2027-01-04T10:00:00.000Z'
const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
const stepsTo = (last: StudioHostedStep | null): StudioHosted['steps'] => {
  const upTo = last === null ? -1 : STUDIO_HOSTED_STEPS.indexOf(last)
  return STUDIO_HOSTED_STEPS.map((step, i) => ({ step, doneAt: i <= upTo ? AT : null }))
}
const READY: StudioHosted = {
  id: IDS.created, state: 'ready', region: { code: 'eu', name: 'EU, Frankfurt' }, size: 'medium', steps: stepsTo('release'), edits: 3, orderedBy: OLIVIA, orderedAt: AT, readyAt: AT, address: 'https://agents.acme.example',
  redirectAddress: 'https://agents.acme.example/sign-in/callback', key: { kind: 'own', provider: 'aws-kms', id: 'arn:aws:kms:eu-central-1:111122223333:key/one', renewedAt: '2027-01-03T10:00:00.000Z' },
  signIn: { issuer: 'https://login.acme.example/main', clientId: 'agents', hasSecret: true, groupsClaim: 'groups', trustAddresses: false, formerly: [] }, goesOutFrom: ['203.0.113.14', '203.0.113.15'],
  addresses: ['erp.acme.example', 'crm.acme.example:8443', '*.maps.example'].map((address) => ({ address, note: address === 'erp.acme.example' ? 'Orders <b>' : '', addedBy: OLIVIA, addedAt: AT })),
  ownAddresses: [{ address: 'app.example.test', why: 'studio' }, { address: 'login.acme.example', why: 'sign_in' }],
  domain: { name: 'agents.acme.example', state: 'used', target: 'abcdefghijabcdefghij.eu.hosted.example.net', problem: null, lookedAt: AT, validUntil: '2027-04-02T10:00:00.000Z' },
  version: '1.8.2', runtimeId: IDS.beta, takesOver: false, problem: null, stopped: null, refused: [], leaving: null, ended: null, deleted: null,
}
const MAKING: StudioHosted = { ...READY, state: 'making', steps: stepsTo('machine'), readyAt: null, signIn: null, domain: null, addresses: [], key: { kind: 'ours', provider: null, id: null, renewedAt: AT } }
const LEAVING: StudioHosted = { ...READY, state: 'leaving', leaving: { askedBy: OLIVIA, askedAt: AT, export: { madeAt: AT, bytes: 5_000_000, files: 12, sha256: 'ab'.repeat(32) }, deletesAt: '2027-02-03T10:00:00.000Z' } }
const ENDED: StudioHosted = {
  ...READY, state: 'ended', addresses: [], ownAddresses: [], signIn: null, domain: null, ended: { why: 'asked', by: OLIVIA }, deleted: { at: AT, parts: STUDIO_HOSTED_PARTS.map((part) => ({ part, goneAt: AT })) },
}
const OFFER: StudioHostedLook['offer'] = {
  regions: [{ code: 'eu', name: 'EU, Frankfurt', isFull: false, goesOutFrom: ['203.0.113.14', '203.0.113.15'] }, { code: 'us', name: 'USA, East', isFull: true, goesOutFrom: [] }],
  keyProviders: [{ provider: 'aws-kms', login: 'arn:aws:iam::111122223333:role/hosted' }], ownDomains: true,
}
const WHO = { owner: { order: true, manage: true }, admin: { order: false, manage: true }, viewer: { order: false, manage: false } }
const lookOf = (hosted: StudioHosted | null, may = WHO.owner, offer = OFFER): StudioHostedLook => StudioHostedLook.parse({ hosted, offer, may })
const page = (look: StudioHostedLook | null, error: unknown = null) =>
  html(<RealHostedView look={look} error={error} client={{ call: () => { throw new Error('not asked') } } as never} orgId={IDS.acme} orgSlug="acme-dev" onRetry={nothing} onLook={nothing} />)
const actions = (markup: string) => [...markup.matchAll(/data-hosted-action="(\w+)"/g)].map(([, action]) => action!)
const steps = (markup: string) => [...markup.matchAll(/data-hosted-step="(\w+)" data-how="(\w+)"/g)].map(([, step, how]) => `${step} ${how}`)

test('its address, with or without a slash at the end, beside that of the trial', () => {
  expect(['runtimes/hosted', 'runtimes/hosted/', 'runtimes/trial'].map(matchStudioRoute)).toEqual([{ page: 'hosted' }, { page: 'hosted' }, { page: 'trial' }])
  for (const rest of ['runtimes/hosted/x', 'runtimes/Hosted']) expect(matchStudioRoute(rest), rest).toEqual({ page: 'notFound' })
  expect(studioHostedPath('a b')).toBe('/o/a%20b/studio/runtimes/hosted')
})

test('each state, problem and part has its words', () => {
  const keys = [
    ...STUDIO_HOSTED_STATES.map((one) => STATES[one].word), ...STUDIO_HOSTED_PROBLEMS.map((one) => PROBLEMS[one]), ...STUDIO_HOSTED_STOPS.map((one) => STOPS[one]), ...STUDIO_HOSTED_PARTS.map((one) => PARTS[one]),
    ...STUDIO_HOSTED_DOMAIN_STATES.map((one) => DOMAIN_STATES[one]), ...STUDIO_HOSTED_DOMAIN_PROBLEMS.map((one) => DOMAIN_PROBLEMS[one]), ...STUDIO_HOSTED_SIZES.flatMap((one) => [SIZES[one].name, SIZES[one].hint]),
  ]
  for (const key of keys) expect(i18n.exists(key), key).toBe(true)
  expect(new Set(keys.map((key) => t(key))).size).toBe(keys.length)
  expect(STUDIO_HOSTED_KEY_PROVIDERS.every((one) => CLOUDS[one].name !== '' && CLOUDS[one].example !== '')).toBe(true)
})

describe('the page', () => {
  test('one that works: the rows of the card, in their order, with what an Owner can do', () => {
    const markup = page(lookOf(READY))
    const text = textOf(markup)
    expect([...markup.matchAll(/data-hosted-row="(\w+)"/g)].map(([, row]) => row)).toEqual(['region', 'size', 'key', 'address', 'signIn', 'goesOutFrom'])
    for (const words of [
      'Runtime hosted by Nexgile', 'Your own machines, your own database and your own keys. It does not end like a trial.', 'Works', 'EU, Frankfurt', 'Machine, database, files, exports, backups and logs stay there', 'Medium · 200 people at once',
      'Your own, in AWS KMS', 'agents.acme.example', 'Only by your sign-in service', '203.0.113.14 and 203.0.113.15', 'erp.acme.example', 'Everything else is closed.', 'What is used outside of EU, Frankfurt', 'Your sign-in service at login.acme.example',
    ]) expect(text, words).toContain(words)
    expect(text).toMatch(/renewed (?:Jan 3|3 Jan)/)
    expect(text).toMatch(/certificate until (?:Apr 2|2 Apr)/)
    expect(actions(markup)).toEqual(['open', 'move', 'size', 'key', 'renew', 'domain', 'changeSignIn', 'address', 'settings'])
    // every step is done, so nothing says how far it is
    expect(steps(markup)).toEqual([])
    // what somebody typed is a text
    expect(markup).toContain('data-address-note="">Orders &lt;b&gt;</span>')
  })

  test('after a change of the sign-in service the card says how long those of before are found', () => {
    expect(page(lookOf(READY))).not.toContain('data-hosted-formerly')
    const markup = page(lookOf({ ...READY, signIn: { ...READY.signIn!, formerly: [{ issuer: 'https://old.acme.example/main', until: '2027-04-01' }] } }))
    expect(textOf(markup)).toMatch(/Who came through old\.acme\.example before is found by their address until (?:Apr 1|1 Apr)/)
    // two tenants of one provider have the same name
    const tenants = textOf(page(lookOf({ ...READY, signIn: { ...READY.signIn!, formerly: [{ issuer: 'https://login.acme.example/old/', until: '2027-04-01' }] } })))
    expect(tenants).toContain('login.acme.example/main')
    expect(tenants).toContain('Who came through login.acme.example/old before')
  })

  test('an Admin changes how it is reached, and a Viewer nothing', () => {
    expect(actions(page(lookOf(READY, WHO.admin)))).toEqual(['open', 'domain', 'changeSignIn', 'address', 'settings'])
    expect(actions(page(lookOf(READY, WHO.viewer)))).toEqual(['open'])
    expect(actions(page(lookOf(null, WHO.viewer)))).toEqual([])
    expect(textOf(page(lookOf(null, WHO.viewer)))).toContain('An Owner can order one. The regions are: EU, Frankfurt and USA, East.')
  })

  test('while it is made: what is done, what we work on, and what is their turn, not by a picture alone', () => {
    const markup = page(lookOf(MAKING))
    expect(steps(markup)).toEqual(['ordered done', 'machine done', 'database ours', 'keys next', 'sign_in yours', 'administrator next', 'release next'])
    expect(textOf(markup)).toMatch(/Machine \(done\).*Database \(Nexgile works on it\).*Sign-in Your turn.*First administrator \(comes later\)/)
    // it never worked, so there is nothing to take along
    expect(actions(markup)).toEqual(['cancel', 'signIn', 'size', 'renew', 'domain', 'changeSignIn', 'address', 'settings'].flatMap((one) => (one === 'renew' ? ['key', 'renew'] : [one])))
    expect(actions(page(lookOf(MAKING, WHO.viewer)))).toEqual([])
  })

  test('the steps of the customer come one after the other, and the sign-in at any time', () => {
    const how = (hosted: Partial<StudioHosted>) => Object.fromEntries(stepsOf({ ...MAKING, ...hosted }).map((one) => [one.step, one.how]))
    expect(how({ steps: stepsTo('keys'), signIn: READY.signIn })).toMatchObject({ sign_in: 'ours', administrator: 'next' })
    // one that does not answer is theirs to look at
    expect(how({ steps: stepsTo('keys'), signIn: READY.signIn, problem: 'sign_in' })).toMatchObject({ sign_in: 'yours', administrator: 'next' })
    expect(how({ steps: stepsTo('sign_in'), signIn: READY.signIn })).toMatchObject({ administrator: 'yours', release: 'next' })
    expect(how({ steps: stepsTo('administrator'), signIn: READY.signIn })).toMatchObject({ administrator: 'done', release: 'yours' })
  })

  test('what stands in its way is said above everything, and an alarm only when it is theirs to look at', () => {
    const trouble = (hosted: StudioHosted, may = WHO.owner) => page(lookOf(hosted, may))
    expect(trouble({ ...READY, problem: 'sign_in' })).toMatch(/role="alert"[^>]*><span[^>]*data-hosted-trouble="sign_in"/)
    expect(trouble({ ...READY, takesOver: true })).toMatch(/role="status"[^>]*><span[^>]*data-hosted-trouble="takes_over"/)
    expect(lookAgainAfter({ ...READY, takesOver: true })).toBe(1_000)
    expect(trouble({ ...MAKING, problem: 'no_room' })).toMatch(/role="status"[^>]*><span[^>]*data-hosted-trouble="no_room"/)
    expect(actions(trouble({ ...READY, problem: 'settings' }))).toContain('repair')
    expect(actions(trouble({ ...READY, problem: 'settings' }, WHO.viewer))).not.toContain('repair')
    const stopped = trouble({ ...READY, state: 'stopped', stopped: 'key_away', problem: 'key_away' })
    expect(textOf(stopped)).toContain('It is stopped because your own key cannot be used. Nothing is deleted')
    expect(actions(stopped)).toEqual(['end', 'size', 'key', 'renew', 'domain', 'changeSignIn', 'address', 'settings'])
    expect(textOf(trouble({ ...READY, state: 'changing' }))).toContain('Whoever comes now waits for some seconds and is not refused.')
  })

  test('leaving: the file, its keys and the last day. An Owner alone takes them', () => {
    const markup = page(lookOf(LEAVING))
    expect(actions(markup)).toEqual(['export', 'keys', 'stay', 'end'])
    expect(textOf(markup)).toMatch(/12 parts, made on .* Everything is deleted by itself on (?:Feb 3|3 Feb)/)
    expect(actions(page(lookOf({ ...LEAVING, leaving: { ...LEAVING.leaving!, export: null, deletesAt: null } })))).toEqual(['stay', 'end'])
    for (const may of [WHO.admin, WHO.viewer]) expect(actions(page(lookOf(LEAVING, may)))).toEqual([])
  })

  test('ended: the proof, each part with its time, and the way to a new one', () => {
    const markup = page(lookOf(ENDED))
    expect([...markup.matchAll(/data-hosted-gone="(\w+)"/g)].map(([, part]) => part)).toEqual([...STUDIO_HOSTED_PARTS])
    expect(textOf(markup)).toContain('Olivia Owner ended it on')
    expect(textOf(markup)).toContain('Order a new one')
    expect(actions(markup)).toEqual(['order'])
  })

  test('nothing there yet: what one is, and where there is no place', () => {
    const markup = page(lookOf(null))
    expect(textOf(markup)).toContain('The usual way stays a Runtime in your own network.')
    // one that is full cannot be chosen, and says why
    expect(markup).toMatch(/disabled=""[^>]*value="us"|value="us"[^>]*disabled=""/)
    expect(textOf(markup)).toContain('All places are taken now')
    const full = lookOf(null, WHO.owner, { ...OFFER, regions: OFFER.regions.map((one) => ({ ...one, isFull: true })) })
    expect([actions(page(full)), page(full).includes('data-hosted-full')]).toEqual([[], true])
    const none = lookOf(null, WHO.owner, { ...OFFER, regions: [] })
    expect([actions(page(none)), page(none).includes('data-hosted-none')]).toEqual([[], true])
  })

  test('200 addresses can be searched, and what could not be read is said beside what was there', () => {
    const many = { ...READY, addresses: Array.from({ length: L.addresses }, (_, i) => ({ address: `system-${i}.acme.example`, note: '', addedBy: null, addedAt: AT })) }
    expect(page(lookOf(many))).toContain('data-hosted-find')
    expect(page(lookOf(READY))).not.toContain('data-hosted-find')
    expect(textOf(page(null))).toContain('Looking at your hosted Runtime')
    expect(textOf(page(lookOf(READY), { code: 'network' }))).toMatch(/Try again.*Where and how/i)
  })
})

test('it looks again every second while we work on it, and seldom when nothing is to come', () => {
  const after = (hosted: Partial<StudioHosted> | null) => lookAgainAfter(hosted && { ...READY, ...hosted })
  expect([after(null), after({}), after(MAKING), after({ state: 'changing' }), after({ state: 'ending' }), after(LEAVING), after({ ...LEAVING, leaving: { ...LEAVING.leaving!, export: null } }), after({ state: 'ended' }), after({ state: 'stopped' })])
    .toEqual([15_000, 15_000, 1_000, 1_000, 1_000, 15_000, 1_000, 15_000, 15_000])
  expect([after({ steps: stepsTo('sign_in') }), after({ domain: { ...READY.domain!, state: 'waiting' } }), after({ domain: { ...READY.domain!, state: 'certificate' } })]).toEqual([5_000, 5_000, 1_000])
})

describe('what the forms find wrong', () => {
  const good = { region: 'eu', size: 'small', key: 'ours', provider: 'aws-kms', keyId: '', area: 'Service', timeZone: 'Europe/Berlin', groups: 'agents-admins', people: '' }

  test('the order: a region, a name, somebody who administers it, and the name of an own key', () => {
    expect(checkOrder(good)).toEqual({})
    expect(Object.keys(checkOrder({ ...good, region: '', key: 'own', area: ' ', groups: ' \n' }))).toEqual(['region', 'keyId', 'area', 'groups'])
    expect(checkOrder({ ...good, people: 'olivia@acme.test\nnobody' })).toEqual({ people: { key: 'studio.hosted.order.noEmail', values: { what: 'nobody' } } })
    expect(Object.keys(checkOrder({ ...good, groups: Array.from({ length: L.administrators + 1 }, (_, i) => `g${i}`).join('\n') }))).toEqual(['groups'])
    expect(linesOf(' a \n\nb, a; c ')).toEqual(['a', 'b', 'c'])
    expect(keyOf({ ...good, key: 'own', keyId: ' one ' })).toEqual({ kind: 'own', provider: 'aws-kms', id: 'one' })
    // what the form takes, the service takes
    expect(StudioHostedOrder.safeParse({ region: 'eu', size: 'small', key: keyOf(good), area: { name: 'Service', timeZone: 'Europe/Berlin' }, administrators: { groups: linesOf(good.groups), people: [] } }).success).toBe(true)
  })

  test('the sign-in service: an https address, a client and a claim', () => {
    const ofSignIn = (fields: object, hosted: Partial<StudioHosted> = {}) => checkSignIn({ issuer: 'https://login.acme.example/main', people: '', clientId: 'agents', groupsClaim: 'groups', ...fields }, { ...READY, ...hosted })
    expect(ofSignIn({})).toEqual({})
    expect(Object.keys(ofSignIn({ issuer: 'http://login.acme.example', people: 'same', clientId: ' ', groupsClaim: '' }))).toEqual(['issuer', 'clientId', 'groupsClaim'])
    // another service: whether its people are the same somebody has to say, when anybody can have come through the one before
    expect(ofSignIn({ issuer: 'https://login.acme.example/other' })).toEqual({ people: { key: 'studio.hosted.signIn.peopleMissing' } })
    expect(ofSignIn({ issuer: 'https://login.acme.example/other', people: 'others' })).toEqual({})
    for (const [fields, hosted] of [[{ issuer: ' https://login.acme.example/main/ ' }], [{ issuer: 'https://login.acme.example/other' }, { signIn: null }], [{ issuer: 'https://login.acme.example/other' }, { steps: stepsTo('keys') }]] as const) expect(ofSignIn(fields, hosted)).toEqual({})
  })

  test('a refusal says why, and one that names a place goes to its field', () => {
    expect(hostedProblem({ code: 'conflict', status: 409, details: { reason: 'changed' } })).toEqual({ key: 'studio.hosted.refused.changed' })
    expect([isChanged({ details: { reason: 'changed' } }), isChanged({ details: { reason: 'leaving' } })]).toEqual([true, false])
    for (const reason of ['changed', 'leaving', 'key_away', 'shut', 'is_there', 'no_domains', 'domain_not_ready', 'nothing_yet', 'busy', 'not_leaving', 'not_made']) expect(hostedProblem({ code: 'conflict', details: { reason } }).key, reason).toStartWith('studio.hosted.refused.')
    expect(foundIn({ code: 'validation_failed', details: [{ path: 'address', message: 'is a number' }, { message: 'x' }, null] })).toEqual([{ path: 'address', message: 'is a number' }])
    expect(foundIn({ code: 'conflict', details: [{ path: 'address', message: 'is a number' }] })).toEqual([])
  })
})
