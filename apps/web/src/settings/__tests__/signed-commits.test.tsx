/**
 * PRQ-7: "Signed commits" on the organisation's Git page (`signing/`): what the card says of a key, of what the Git servers said of it and of
 * the one that takes its place, for Owners and Admins and for everybody else; what the form for a new key finds wrong before it sends, and
 * what it sends; and the words for each of the platform's refusals and of a server's doubts.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { AddOwnSigningKeyBody, AddSigningKeyBody, GitSigning, PlatformApiError, SIGNATURE_DOUBTS, SIGNING_CHANGE_DAYS_MAX, SIGNING_CHECK_RESULTS, SIGNING_KEY_PROBLEMS, type SigningCheck, type SigningKey, type SigningPlace } from '@nexgile/platform-client'
import { en, i18n, render, textOf } from '../../specs/__tests__/fixtures'
import { CheckAnswer } from '../signing/CheckSigningDialog'
import { checkWords, dayFrom, enterWords, KEY_PROBLEMS, markOf, newKeyBody, newKeyForm, newKeyProblems, placeName, shortKey, SHORT_DOUBTS, signingRefusal, withoutPrivate, type NewKeyFor, type NewKeyForm, type Translate } from '../signing/signing-model'
import { SignedCommitsView, type SignedCommitsViewProps } from '../signing/SignedCommitsPanel'
import { NewKeyFields } from '../signing/SigningKeyParts'

const BODY = 'AAAAC3NzaC1lZDI1NTE5AAAAIEv0v9Zk1mJ2Zz5cQkq3bq8x1l8g2Y7wH6r4nT5pq9Xw'
const NOW = new Date(2026, 11, 31, 15, 0)
const t = i18n.t.bind(i18n) as unknown as Translate
const nothing = () => {}
const words = (key: string, values?: Record<string, unknown>) => en(`web.settings.git.signing.${key}`, values)

const key = (over: Partial<SigningKey> = {}): SigningKey => ({
  id: '0199c0de-0000-7000-8000-000000000001', kind: 'ssh-ed25519', publicKey: `ssh-ed25519 ${BODY} nexgile@acme-dev`, fingerprint: 'SHA256:abc', origin: 'made', state: 'signs',
  account: { name: 'nexgile-signer', email: 'signer@acme.test' }, createdAt: '2027-01-04T10:00:00.000Z', createdBy: null, signsFrom: '2027-01-04T10:00:00.000Z', endsAt: null, ...over,
})
const check = (result: SigningCheck['result'], over: Partial<SigningCheck> = {}): SigningCheck => ({ at: '2027-01-04T10:05:00.000Z', result, doubt: result === 'unverified' ? 'unknown_key' : null, said: null, ...over })
const place = (over: Partial<SigningPlace> = {}): SigningPlace => ({ provider: 'github', baseUrl: 'https://github.com', host: 'github.com', product: null, keyPage: 'https://github.com/settings/ssh/new', check: null, nextCheck: null, ...over })
const gitLab = (over: Partial<SigningPlace> = {}) => place({ provider: 'gitlab', baseUrl: 'https://git.acme.test', host: 'git.acme.test', keyPage: 'https://git.acme.test/-/user_settings/ssh_keys', ...over })
const azure = place({ provider: 'azure_devops', baseUrl: 'https://dev.azure.com/contoso', host: 'dev.azure.com/contoso', keyPage: null })
const signing = (over: Partial<GitSigning> = {}): GitSigning => GitSigning.parse({ key: key(), next: null, ended: [], places: [place()], people: false, ...over })
const view = (over: Partial<SignedCommitsViewProps> = {}) => render(createElement(SignedCommitsView, { signing: signing(), canEdit: true, said: null, problem: null, onOpen: nothing, ...over }))
const buttons = (html: string) => [...html.matchAll(/<button[^>]*data-signing-([a-z-]+)=""/g)].map(m => m[1])

describe('the card', () => {
  test('shows the public half, when it was made, whose account signs, and what can be done', () => {
    const html = view()
    const text = textOf(html)
    expect(text).toContain('ssh-ed25519 AAAAC3Nz…q9Xw nexgile@acme-dev')
    expect(text).toContain('Made here on January 4, 2027. The private half is never shown and never lies in a workspace.')
    expect(text).toContain('Signs as nexgile-signer (signer@acme.test).')
    // whole for whoever copies it
    expect(html).toContain(`data-signing-public-key="${key().publicKey}"`)
    expect(buttons(html)).toEqual(['copy', 'check', 'change', 'where', 'account-change'])
    expect(textOf(view({ signing: signing({ key: key({ origin: 'brought', createdBy: 'Olivia Owner' }) }) }))).toContain('Added by Olivia Owner on January 4, 2027.')
  })

  test('has one thing to do for an Owner without a key, and words for everybody else', () => {
    const none = signing({ key: null })
    expect(buttons(view({ signing: none }))).toEqual(['make'])
    expect(view({ signing: none })).toContain('data-signed-commits="off"')
    const read = view({ signing: none, canEdit: false })
    expect(buttons(read)).toEqual([])
    expect(textOf(read)).toContain(words('none'))
    expect(textOf(read)).toContain(en('web.settings.git.commitNames.whoChanges'))
    // whoever checks a commit needs the public half
    expect(buttons(view({ canEdit: false }))).toEqual(['copy'])
    expect(textOf(view())).not.toContain(en('web.settings.git.commitNames.whoChanges'))
  })

  test('has no check where no Git server is connected', () => expect(buttons(view({ signing: signing({ places: [] }) }))).toEqual(['copy', 'change', 'where', 'account-change']))

  test('says beside its title what the servers said, a doubt before anything good', () => {
    const mark = (...places: SigningPlace[]) => markOf(places, 'check', t)
    expect(mark(place())).toEqual({ tone: 'open', text: 'Not checked yet' })
    expect(mark(azure)).toBeNull()
    expect(mark()).toBeNull()
    expect(mark(place({ check: check('verified') }), azure)).toEqual({ tone: 'good', text: 'Verified at GitHub' })
    expect(mark(place({ check: check('verified') }), gitLab({ check: check('verified') }))).toEqual({ tone: 'good', text: 'Verified at 2 Git servers' })
    expect(mark(place({ check: check('verified') }), gitLab({ check: check('unverified') }))).toEqual({ tone: 'bad', text: 'Not verified at git.acme.test' })
    // a server that did not answer says nothing about the key
    expect(mark(place({ check: check('away') }))).toEqual({ tone: 'open', text: 'Not checked yet' })
    expect(view({ signing: signing({ places: [place({ check: check('verified') })] }) })).toContain('data-signing-mark="good"')
    const doubted = view({ signing: signing({ places: [place({ check: check('unverified', { doubt: 'no_account' }) })] }) })
    expect(textOf(doubted)).toContain('No account at GitHub has the address signer@acme.test.')
  })

  test('shows the key that waits with its day, its own mark and its own buttons, and offers no third one', () => {
    const next = key({ id: '0199c0de-0000-7000-8000-000000000002', state: 'next', signsFrom: '2027-01-14T00:00:00.000Z', publicKey: `ssh-ed25519 ${BODY.slice(0, -4)}7aBc nexgile@acme-dev` })
    const html = view({ signing: signing({ key: key({ endsAt: next.signsFrom }), next, places: [place({ check: check('verified'), nextCheck: check('unverified') })] }) })
    const [now, waits] = html.split('data-signing-next=""') as [string, string]
    expect(buttons(now)).toEqual(['copy', 'check', 'where', 'account-change'])
    expect(buttons(waits)).toEqual(['copy', 'check', 'now', 'cancel', 'where', 'account-change'])
    expect(textOf(waits)).toMatch(/The new key signs from January 1[34], 2027/)
    expect(textOf(waits)).toContain('…7aBc nexgile@acme-dev')
    expect([now.includes('data-signing-mark="good"'), waits.includes('data-signing-mark="bad"')]).toEqual([true, true])
    expect(buttons(view({ canEdit: false, signing: signing({ next }) }))).toEqual(['copy', 'copy'])
  })

  test('keeps the keys of before folded, and says what was done and what was refused', () => {
    const html = view({ signing: signing({ ended: [key({ id: '0199c0de-0000-7000-8000-000000000003', state: 'ended', endsAt: '2027-01-03T10:00:00.000Z' })] }) })
    expect(html).toContain('data-signing-ended="1"')
    expect(html).not.toMatch(/<details[^>]*\sopen=/)
    expect(textOf(html)).toContain('Signed until January 3, 2027')
    expect(textOf(view({ said: 'Saved.' }))).toContain('Saved.')
    expect(view({ problem: signingRefusal(new PlatformApiError({ status: 403, code: 'forbidden', message: 'no', requestId: 'req_1' })) })).toContain('role="alert"')
  })

  test('shows names as text', () => {
    const html = view({ signing: signing({ key: key({ createdBy: '<img src=x onerror=alert(1)>', account: { name: '<b>x</b>', email: 'x@acme.test' } }) }) })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
  })
})

describe('the words', () => {
  test('of a key are short for the eye and tell two of one kind apart', () => {
    expect(shortKey(`ssh-ed25519 ${BODY} nexgile@acme-dev`)).toBe('ssh-ed25519 AAAAC3Nz…q9Xw nexgile@acme-dev')
    expect(shortKey('ssh-rsa short')).toBe('ssh-rsa short')
    expect(shortKey('')).toBe(' ')
  })

  test('name GitHub and GitLab, and every other server by its address', () => {
    expect([place({ host: 'host.docker.internal:4112' }), gitLab({ host: 'gitlab.com' }), gitLab(), azure].map(one => placeName(one, t))).toEqual(['GitHub', 'GitLab', 'git.acme.test', 'dev.azure.com/contoso'])
  })

  test('are there for each answer and each doubt, with the server and the address in them', () => {
    const all = [
      ...SIGNING_CHECK_RESULTS.filter(result => result !== 'unverified').map(result => check(result)),
      check('refused', { said: 'The branch is protected.' }),
      ...SIGNATURE_DOUBTS.map(doubt => check('unverified', { doubt })),
      check('unverified', { doubt: null }),
    ].map(one => checkWords(one, gitLab(), 'signer@acme.test', t))
    for (const one of all) {
      expect(one).toContain('git.acme.test')
      expect(one).not.toMatch(/\{\{|web\./)
    }
    // no reason is the same as another reason
    expect(new Set(all).size).toBe(all.length - 1)
    expect(all).toContain('git.acme.test did not take the test branch: The branch is protected.')
    expect(new Set(SIGNATURE_DOUBTS.map(doubt => en(SHORT_DOUBTS[doubt]))).size).toBe(SIGNATURE_DOUBTS.length)
  })

  test('say at each server where the key goes', () => {
    const at = [place(), gitLab(), place({ provider: 'bitbucket', product: 'cloud' }), place({ provider: 'bitbucket', product: 'data_center' }), azure].map(one => en(enterWords(one), { host: placeName(one, t) }))
    expect(at[0]).toContain('“Signing Key”')
    expect(at[1]).toContain('“Signing”')
    expect(at[3]).toContain('8.13')
    expect(at[4]).toContain('dev.azure.com/contoso does not check signatures')
    expect(new Set(at).size).toBe(5)
  })

  test('of an answer offer the way to put it right', () => {
    const answer = (one: SigningCheck) => textOf(render(createElement(CheckAnswer, { check: one, place: place(), email: 'signer@acme.test', onAccount: nothing, onWhere: nothing })))
    expect(answer(check('unverified'))).toContain(words('where'))
    for (const doubt of ['no_account', 'address'] as const) expect(answer(check('unverified', { doubt }))).toContain(words('changeAccount'))
    expect(answer(check('verified'))).toBe(textOf(words('result.verified', { host: 'GitHub' })))
  })
})

describe('the form for a new key', () => {
  const FIRST: NewKeyFor = { owner: 'organisation', key: null }
  const CHANGE: NewKeyFor = { owner: 'organisation', key: { id: key().id } }
  const OWN: NewKeyFor = { owner: 'person', key: null }
  const account = { name: 'nexgile-signer', email: 'signer@acme.test' }
  const wrong = (what: NewKeyFor, over: Partial<NewKeyForm> = {}) => Object.fromEntries(Object.entries(newKeyProblems(what, { ...newKeyForm(NOW), ...over }, NOW)).map(([field, problem]) => [field, problem.key.replace('web.settings.git.signing.problem.', '')]))
  const fields = (what: NewKeyFor, over: Partial<NewKeyForm> = {}) => render(createElement(NewKeyFields, { what, now: NOW, fields: { id: 'f', form: { ...newKeyForm(NOW), ...over }, problems: {}, busy: false, onChange: nothing, onLeave: nothing } }))
  const asked = (html: string) => [...html.matchAll(/data-(?:connection-field|choice)="([^"]+)"/g)].map(m => m[1])

  test('asks for the account once, for the day only at a change, and for the private half only when it is brought', () => {
    expect(asked(fields(FIRST))).toEqual(['signing-source:make', 'signing-source:bring', 'name', 'email'])
    expect(asked(fields(FIRST, { source: 'bring' }))).toEqual(['signing-source:make', 'signing-source:bring', 'privateKey', 'name', 'email'])
    expect(asked(fields(CHANGE))).toEqual(['signing-source:make', 'signing-source:bring', 'signing-when:later', 'signing-when:now', 'day'])
    expect(asked(fields(CHANGE, { when: 'now' }))).toEqual(['signing-source:make', 'signing-source:bring', 'signing-when:later', 'signing-when:now'])
    expect(asked(fields(OWN))).toEqual(['signing-source:make', 'signing-source:bring'])
    // what is typed there is a secret
    expect(fields(FIRST, { source: 'bring' })).toContain('data-is-secret=""')
  })

  test('finds what is wrong before it is sent', () => {
    const CASES: Array<[NewKeyFor, Partial<NewKeyForm>, Record<string, string>]> = [
      [FIRST, account, {}],
      [FIRST, {}, { name: 'nameMissing', email: 'emailMissing' }],
      [FIRST, { name: '<nexgile>', email: 'signer' }, { name: 'nameInvalid', email: 'emailInvalid' }],
      [FIRST, { name: 'x'.repeat(201), email: account.email }, { name: 'nameInvalid' }],
      [FIRST, { ...account, source: 'bring' }, { privateKey: 'privateKeyMissing' }],
      [FIRST, { ...account, source: 'bring', privateKey: 'x'.repeat(20_001) }, { privateKey: 'notAKey' }],
      [OWN, {}, {}],
      // the account of before stays, and a week is what a change waits for
      [CHANGE, {}, {}],
      [CHANGE, { day: '' }, { day: 'day' }],
      [CHANGE, { day: '2026-12-31' }, { day: 'day' }],
      [CHANGE, { day: '2027-02-30' }, { day: 'day' }],
      [CHANGE, { day: dayFrom(NOW, 1) }, {}],
      [CHANGE, { day: dayFrom(NOW, SIGNING_CHANGE_DAYS_MAX) }, {}],
      [CHANGE, { day: dayFrom(NOW, SIGNING_CHANGE_DAYS_MAX + 1) }, { day: 'day' }],
      [CHANGE, { day: '', when: 'now' }, {}],
    ]
    for (const [what, over, expected] of CASES) expect([over, wrong(what, over)]).toEqual([over, expected])
  })

  test('sends what the platform takes, and nothing that does not belong there', () => {
    const body = (what: NewKeyFor, over: Partial<NewKeyForm> = {}) => newKeyBody(what, { ...newKeyForm(NOW), ...over })
    const first = body(FIRST, { name: ' nexgile-signer ', email: ' signer@acme.test ', privateKey: 'left over' })
    expect(first).toEqual({ replaces: null, account })
    expect(body(FIRST, { ...account, source: 'bring', privateKey: 'KEY\n' })).toEqual({ replaces: null, privateKey: 'KEY\n', account })
    const later = body(CHANGE, account)
    expect(later).toEqual({ replaces: key().id, changesAt: new Date(2027, 0, 7).toISOString() })
    expect(body(CHANGE, { when: 'now' })).toEqual({ replaces: key().id })
    for (const one of [first, later]) expect(AddSigningKeyBody.safeParse(one).success).toBe(true)
    expect(AddOwnSigningKeyBody.safeParse({ orgId: key().id, ...body(OWN, account) }).success).toBe(true)
  })

  test('forgets the private half', () => expect(withoutPrivate({ ...newKeyForm(NOW), privateKey: 'secret' }).privateKey).toBe(''))

  test('has words for each reason of the platform, at the field that they are about', () => {
    const refused = (details: unknown) => signingRefusal(new PlatformApiError({ status: 400, code: 'validation_failed', message: 'no', details, requestId: 'req_1' }))
    for (const reason of SIGNING_KEY_PROBLEMS) expect(refused([{ path: 'privateKey', message: 'no', reason }]).fieldProblems).toEqual({ privateKey: { key: KEY_PROBLEMS[reason] } })
    expect(new Set(SIGNING_KEY_PROBLEMS.map(reason => en(KEY_PROBLEMS[reason]))).size).toBe(SIGNING_KEY_PROBLEMS.length)
    expect(Object.keys(refused([{ path: 'body.changesAt', message: 'no' }, { path: 'body.account.email', message: 'no' }]).fieldProblems!)).toEqual(['day', 'email'])
    // somebody was faster: the card is read again
    for (const [status, code] of [[409, 'conflict'], [404, 'not_found']] as const) expect(signingRefusal(new PlatformApiError({ status, code, message: 'no', requestId: 'req_1' }))).toEqual({ key: 'web.settings.git.signing.problem.changed', isStale: true })
    expect(signingRefusal(new PlatformApiError({ status: 503, code: 'unavailable', message: 'no', requestId: 'req_1' })).isStale).toBeUndefined()
  })
})
