/**
 * CTL-9 (#2389): what the card "Your own key" says in each state, and what its form sends, with the English sentences. That a cloud takes the text of its steps as
 * it stands: `infra/dev/__tests__/fake-clouds-keys.test.ts`. The page with the real API: `apps/web/e2e/customer-key.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import {
  type CustomerKey, type CustomerKeyPage, CustomerKeyPage as CustomerKeyPageSchema, customerKeySubject, KEY_CHECK_FAULTS, KEY_CHECK_STEPS, KEY_CLOUDS, KEY_KIND_REASONS, KEY_KINDS, type KeyCheck, type KeyCloud, type KeyMove,
  PlatformApiError, SetCustomerKeyBody,
} from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { SpaceWording } from '../../shell/space-wording'
import { KeyCard } from '../pages/customer-key/KeyCard'
import { KeySteps } from '../pages/customer-key/KeySteps'
import { FAULT_KEYS, KEY_CLOUD_NAMES, KEY_FIELDS, type KeyForm, keyFaults, keyFormOf, KIND_KEYS, REASON_KEYS, settingsTyped, STEP_KEYS, WAY_KEYS } from '../pages/customer-key/model'
import { isKeyChanged, keyFaultsSaid, keyProblem } from '../pages/customer-key/problems'

const t = en as never
const ORG = '0198c0de-0000-7000-8000-00000000000a'
const KEY = 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab'
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const WORKED: KeyCheck = { at: minutesAgo(2), did: [...KEY_CHECK_STEPS], failed: null, ms: 210 }
const KINDS = [['secrets', null], ['files', null], ['disks', 'provider'], ['texts', 'search'], ['people', 'sign_in'], ['records', 'proof'], ['copies', 'older']] as const

const keyIs = (over: Partial<CustomerKey> = {}): CustomerKey => ({
  settings: { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/nexgile-key', key: KEY }, state: 'named', version: 1, usedSince: null, check: WORKED, answeredAt: null, trouble: null, move: null,
  updatedAt: minutesAgo(5), updatedBy: null, ...over,
})
const pageIs = (key: CustomerKey | null, over: Partial<CustomerKeyPage> = {}): CustomerKeyPage =>
  CustomerKeyPageSchema.parse({ organizationId: ORG, issuer: 'https://id.nexgile.example', subject: customerKeySubject('acme-dev'), isPublic: true, isOffered: true, key, kinds: KINDS.map(([kind, why]) => ({ kind, isUnder: why === null, why })), ...over })
const markup = (page: CustomerKeyPage, mayChange = true, personal = false) =>
  render(<SpaceWording personal={personal}><KeyCard orgId={ORG} orgName="Acme Dev" page={page} mayChange={mayChange} onPage={() => {}} onStale={() => {}} /></SpaceWording>)
const buttons = (html: string) => [...html.matchAll(/data-own-key-open="(\w+)"/g)].map(([, name]) => name)

describe('the card', () => {
  test('without a key it says what one is good for, and what would lie under it', () => {
    const html = markup(pageIs(null))
    const text = textOf(html)
    expect(text).toContain('The data of Acme Dev is encrypted with a key of Nexgile.')
    expect(text).toContain('What would lie under it')
    expect(buttons(html)).toEqual(['name'])
    expect(html).not.toContain('data-own-key-check-now')
  })

  test('in use: since when, the key, the check, and each kind with yes or no and why, in the order of the page', () => {
    const html = markup(pageIs(keyIs({ state: 'in_use', usedSince: '2020-12-03T12:00:00.000Z' })))
    const text = textOf(html)
    for (const words of ['In use since December 3, 2020', KEY, '2 minutes ago, wrapped and unwrapped', 'What lies under it', 'nothing under it can be read after 15 minutes at the latest']) expect(text).toContain(words)
    expect([...html.matchAll(/data-own-key-kind="(\w+)".*?<\/tr>/gs)].map(([row]) => textOf(row.slice(row.indexOf('>') + 1)))).toEqual([
      'Secrets, tokens, sign-ins Yes', 'Files, exports, chat records, indexes Yes', "Disks of cloud machines No, the provider can't", 'Messages, names and settings in the database No, needed for searching',
      'Names and addresses of people No, needed for signing in', 'Audit log and usage No, kept as proof', 'Backups from before No, until they expire',
    ])
    expect(buttons(html)).toEqual(['name', 'return'])
  })

  test('what can be pressed in each state; an Admin reads, and presses nothing', () => {
    const move: KeyMove = { way: 'in', step: 'files', values: 4210, files: 38, filesOfAll: 212, startedAt: minutesAgo(1), stuck: null }
    const states = { named: keyIs(), moving_in: keyIs({ state: 'moving_in', move }), in_use: keyIs({ state: 'in_use' }), moving_out: keyIs({ state: 'moving_out', move: { ...move, way: 'out' } }) }
    expect(Object.fromEntries(Object.entries(states).map(([state, key]) => [state, buttons(markup(pageIs(key)))]))).toEqual({ named: ['use', 'name', 'remove'], moving_in: ['return'], in_use: ['name', 'return'], moving_out: ['use'] })
    for (const key of Object.values(states)) {
      const html = markup(pageIs(key), false)
      expect([buttons(html), html.includes('data-own-key-check-now'), textOf(html).includes('Only an owner can change the key.')]).toEqual([[], false, true])
    }
  })

  test('with the switch off, one that is in use goes on and can go back, and no other one is named', () => {
    const html = markup(pageIs(keyIs({ state: 'in_use' }), { isOffered: false }))
    expect(buttons(html)).toEqual(['return'])
    expect(textOf(html)).toContain('Own keys are switched off for now. Yours goes on working, and you can change back at any time.')
    expect(buttons(markup(pageIs(keyIs(), { isOffered: false })))).toEqual(['remove'])
  })

  test('how far a change-over is, for eyes and for a screen reader, and why it stands still', () => {
    const move: KeyMove = { way: 'in', step: 'files', values: 4210, files: 38, filesOfAll: 212, startedAt: minutesAgo(1), stuck: null }
    const html = markup(pageIs(keyIs({ state: 'moving_in', move })))
    expect(textOf(html)).toContain('Your data is being put under your key 4,210 secrets done · 38 of 212 files Everybody can go on working meanwhile.')
    expect(html).toContain('aria-valuenow="17"')
    // nobody knows yet how many files there are: no share is made up
    expect(markup(pageIs(keyIs({ state: 'moving_in', move: { ...move, files: 0, filesOfAll: 0 } })))).not.toContain('aria-valuenow')
    for (const [why, words] of [['key', 'because the key does not work'], ['storage', 'because the storage of the files does not answer'], ['other', 'It is tried again by itself']] as const) {
      expect(textOf(markup(pageIs(keyIs({ state: 'moving_out', move: { ...move, way: 'out', stuck: { since: minutesAgo(3), why } } }))))).toContain(words)
    }
  })

  test('a check that failed says at which step, what to do and the words of the cloud; a key in trouble says so first', () => {
    const failed = textOf(markup(pageIs(keyIs({ check: { ...WORKED, did: ['sign_in'], failed: { step: 'only_you', fault: 'lets_in_others', said: null } } }))))
    expect(failed).toContain('2 minutes ago, failed at the test that nobody else gets in')
    expect(failed).toContain('Your cloud would let in others at Nexgile too.')
    const html = markup(pageIs(keyIs({ state: 'in_use', trouble: { what: 'refused', since: minutesAgo(1), said: 'AccessDeniedException <b>', isLocked: true } })))
    expect(textOf(html)).toContain('Nobody can open Acme Dev since')
    expect(html).toContain('AccessDeniedException &lt;b&gt;')
    // nothing opens the data now, so nothing can change over either; before that the way back is open, and no other key is taken
    expect(buttons(html)).toEqual([])
    expect(buttons(markup(pageIs(keyIs({ state: 'in_use', trouble: { what: 'refused', since: minutesAgo(1), said: null, isLocked: false } }))))).toEqual(['return'])
  })

  test('in a personal space nobody else is spoken of', () => {
    const text = textOf(markup(pageIs(keyIs()), true, true))
    expect(text).toContain("your personal space can't be opened.")
    expect(text).not.toContain('organisation')
  })
})

describe('the words', () => {
  test('each kind, reason, step, fault and cloud has words of its own', () => {
    for (const all of [KEY_KINDS.map((kind) => en(KIND_KEYS[kind])), KEY_KIND_REASONS.map((why) => en(REASON_KEYS[why])), KEY_CHECK_STEPS.map((step) => en(STEP_KEYS[step])), KEY_CHECK_FAULTS.map((fault) => en(FAULT_KEYS[fault])), KEY_CLOUDS.map((cloud) => en(KEY_CLOUD_NAMES[cloud])), KEY_CLOUDS.flatMap((cloud) => [en(WAY_KEYS[cloud].away), en(WAY_KEYS[cloud].back)])]) {
      expect(new Set(all).size).toBe(all.length)
      for (const one of all) expect(one).not.toContain('web.')
    }
  })

  test('the steps of each cloud name the one subject that it lets in, and every text has a button to copy it', () => {
    for (const cloud of KEY_CLOUDS) {
      const html = render(<KeySteps cloud={cloud} values={{}} page={pageIs(null)} />)
      expect(textOf(html)).toContain('org:acme-dev:customer-key')
      const texts = [...html.matchAll(/data-key-text="(\w+)"/g)].map(([, id]) => id)
      expect([cloud, texts]).toEqual([cloud, cloud === 'aws' ? ['trust', 'rights'] : ['commands']])
      expect([...html.matchAll(/data-copy="/g)]).toHaveLength(cloud === 'aws' ? 4 : 1)
      expect(textOf(html)).toContain('Fill in what stands in capitals.')
    }
  })

  test('each refusal says what to do, and only what somebody else did reads the key again', () => {
    const refused = (reason: string, details: object = {}) => new PlatformApiError({ status: 409, code: 'conflict', message: 'x', routeId: 'customerKey.use', details: { reason, ...details } })
    expect(['version_conflict', 'key_in_use', 'key_not_in_use', 'key_moving'].map((reason) => [isKeyChanged(refused(reason)), en(keyProblem(refused(reason)).key).startsWith('web.')])).toEqual(Array(4).fill([true, false]))
    const check = refused('key_check_failed', { step: 'wrap', fault: 'no_right', said: 'AccessDenied' })
    expect([isKeyChanged(check), en(keyProblem(check).key)]).toEqual([false, 'Your cloud lets us in, but not to this key. Give the right to wrap and unwrap with it.'])
    expect(en(keyProblem(refused('key_check_failed', { fault: 'what_is_new_tomorrow' })).key)).toBe("Your cloud said something that we don't know.")
  })
})

describe('the form', () => {
  const typed = (cloud: KeyCloud, values: Record<string, string>): KeyForm => ({ ...keyFormOf(null), cloud, values: { ...keyFormOf(null).values, [cloud]: values } })
  const example = (cloud: KeyCloud) => Object.fromEntries(KEY_FIELDS[cloud].map((one) => [one.field, one.example]))

  test('the examples beside the fields are what the platform takes', () => {
    for (const cloud of KEY_CLOUDS) {
      const form = typed(cloud, example(cloud))
      expect([cloud, keyFaults(form, t)]).toEqual([cloud, {}])
      expect(SetCustomerKeyBody.safeParse({ settings: settingsTyped(form), version: null }).success).toBe(true)
    }
  })

  test('what is missing or wrong is told at its field; spaces around a copied text do not count', () => {
    for (const cloud of KEY_CLOUDS) expect(keyFaults(typed(cloud, {}), t)).toEqual(Object.fromEntries(KEY_FIELDS[cloud].map(({ field }) => [field, 'This is missing.'])))
    expect(keyFaults(typed('aws', { ...example('aws'), key: `  ${KEY}\n` }), t)).toEqual({})
    // the alias of a key can point to another one tomorrow
    expect(keyFaults(typed('aws', { ...example('aws'), key: 'arn:aws:kms:eu-central-1:123456789012:alias/data' }), t)).toEqual({ key: `Write it in this form: ${KEY}` })
    expect(Object.keys(keyFaults(typed('azure', { ...example('azure'), key: 'https://acme.vault.azure.net/keys/nexgile/0123456789abcdef0123456789abcdef' }), t))).toEqual(['key'])
  })

  test('a key comes back out of its form as it went in, and what was typed for another cloud stays', () => {
    const { settings } = keyIs()
    const form = keyFormOf(settings)
    expect(settingsTyped(form)).toEqual(settings as unknown as Record<string, string>)
    const other = { ...form, cloud: 'google' as const, values: { ...form.values, google: { key: 'x' } } }
    expect(settingsTyped({ ...other, cloud: 'aws' })).toEqual(settings as unknown as Record<string, string>)
  })

  test('a field that the platform names is marked', () => {
    const error = new PlatformApiError({ status: 400, code: 'validation_failed', message: 'x', routeId: 'customerKey.set', details: [{ path: 'body.settings.key', message: 'is wrong' }, { path: 'body.version', message: 'x' }] })
    expect(Object.keys(keyFaultsSaid(error, t))).toEqual(['key'])
  })
})
