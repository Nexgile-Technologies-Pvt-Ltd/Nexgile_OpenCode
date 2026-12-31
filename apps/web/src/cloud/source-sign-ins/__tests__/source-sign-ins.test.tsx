/**
 * CTL-7 on the web, without a browser: what the screens say of a person's own sign-in, the words for each refusal, and what the tabs tell each other.
 * `e2e/own-source-sign-ins.e2e.ts` presses the buttons.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { OAUTH_DONE_RESULTS, type PersonSignIn } from '@nexgile/platform-client'
import { doneSignIn } from '../../../pages/OAuthDonePage'
import { SYSTEM_SIGN_IN_CHANNEL, SYSTEM_SIGN_IN_DONE } from '../../../system-sign-in/message'
import { ENDINGS, hearTabs, OWN_SIGN_INS_CHANNEL, tellTabs } from '../message'
import { askForPage, partLabel, sourceProblem, whyOf } from '../model'
import { OwnSignInButton, OwnSignInNotes, SignedInAs } from '../parts'
import type { OwnSignInSaid } from '../use-own-sign-in'

setupI18n()
const ID = '019b0000-0000-7000-8000-000000000001'
const html = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const text = (node: React.ReactNode) => html(node).replace(/<[^>]*>/g, '|').replace(/\|+/g, '|')
const NONE: PersonSignIn = { state: 'none', account: null, signedInAt: null, until: null, endedAt: null, lastUsedAt: null }
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

describe('who a person is at a source', () => {
  test('by its account, until when, and since when it is used', () => {
    expect(text(<SignedInAs mine={NONE} />)).toBe('|Not signed in|')
    const year = new Date().getFullYear()
    const mine: PersonSignIn = { ...NONE, state: 'signed_in', account: 'mia@acme.test', signedInAt: `${year}-01-02T12:00:00.000Z`, until: `${year + 1}-03-03T12:00:00.000Z` }
    expect(text(<SignedInAs mine={mine} />)).toBe(`|mia@acme.test|, until March 3, ${year + 1}|Since January 2, not used yet|`)
    expect(text(<SignedInAs mine={{ ...mine, until: null, lastUsedAt: inDays(-1) }} />)).toBe('|mia@acme.test|Since January 2, used yesterday|')
    // the source does not say who it is
    expect(text(<SignedInAs mine={{ ...mine, account: null, until: null }} />)).toStartWith('|Signed in|')
    expect(html(<SignedInAs mine={{ ...mine, account: '<b>مرحبا</b>' }} />)).toContain('<bdi>&lt;b&gt;مرحبا&lt;/b&gt;</bdi>')
  })
  test('one that has ended says since when', () => {
    expect(text(<SignedInAs mine={{ ...NONE, state: 'ended', account: 'mia', endedAt: inDays(-1) }} />)).toBe('|Ended yesterday|')
    expect(text(<SignedInAs mine={{ ...NONE, state: 'ended' }} />)).toBe('|Ended|')
  })
  test('the button says what it does, and at which source', () => {
    const button = (state: PersonSignIn['state'], said: OwnSignInSaid | null = null) => html(<OwnSignInButton state={state} name="Notion" said={said} onSignIn={() => {}} onSignOut={() => {}} />)
    expect([button('none'), button('ended'), button('signed_in')].map((one) => [/aria-label="([^"]*)"/.exec(one)![1], />([^<]*)<\/button>/.exec(one)![1]])).toEqual([
      ['Sign in to Notion', 'Sign in'], ['Sign in again at Notion', 'Sign in again'], ['Sign out of Notion', 'Sign out'],
    ])
    expect(button('none', { at: 'opening' })).toContain('disabled')
    expect(button('none', { at: 'waiting' })).not.toContain('disabled=')
  })
})

describe('what is said of a sign-in', () => {
  const notes = (said: OwnSignInSaid | null) => html(<OwnSignInNotes said={said} onStartOver={() => {}} />)
  test('waits, with a way to start over, and a blocked window becomes a link', () => {
    expect(notes(null) + notes({ at: 'opening' })).toBe('')
    expect(notes({ at: 'waiting' })).toContain('Start over</button>')
    expect(notes({ at: 'blocked', url: 'https://notion.test/authorize' })).toContain('href="https://notion.test/authorize" target="_blank"')
  })
  test('each end has words of its own, and only a good one is no alarm', () => {
    for (const result of OAUTH_DONE_RESULTS) {
      const said = notes({ at: 'ended', result })
      expect([result, said.includes(i18n.t(ENDINGS[result].text).split("'")[0]!), said.includes('role="alert"')]).toEqual([result, true, result !== 'ok'])
    }
  })
  test('the page after the sign-in tells the tab that waits, with the source and with nothing else', () => {
    expect(doneSignIn(`?kind=person-source&result=ok&source=${ID}`)).toEqual({ result: 'ok', ...ENDINGS.ok, channel: SYSTEM_SIGN_IN_CHANNEL, message: { type: SYSTEM_SIGN_IN_DONE, result: 'ok', system: ID } })
    expect(doneSignIn('?kind=person-source&result=expired&source=notion').message).toEqual({ type: SYSTEM_SIGN_IN_DONE, result: 'expired' })
    expect(doneSignIn('?kind=person-source&result=<b>').result).toBe('error')
  })
})

describe('refusals', () => {
  const words = (error: unknown) => i18n.t(sourceProblem(error).key, sourceProblem(error).values)
  const refusal = (code: string, details?: unknown) => ({ code, status: code === 'validation_failed' ? 400 : 409, details })
  test('are told in words of the person, wherever the platform says why', () => {
    expect(words(refusal('unavailable', { reason: 'source_away' }))).toBe('The source does not answer now. Try again in a minute.')
    expect(words(refusal('validation_failed', [{ path: 'key.key', message: 'no', reason: 'refused' }]))).toStartWith('The source does not take this.')
    expect(words(refusal('validation_failed', [{ path: 'client', message: 'no', reason: 'client_needed' }]))).toContain('needs a client')
    expect(words(refusal('conflict', { reason: 'too_many', max: 1000 }))).toContain('1,000 sources')
    expect(whyOf(refusal('validation_failed', [null, { path: 'x' }]))).toBeUndefined()
  })
  test('anything else is told as elsewhere in the settings', () => {
    expect(sourceProblem(refusal('feature_disabled')).key).toBe('web.flags.disabled')
    expect(sourceProblem({ code: 'network' }).key).toBe('cloud.common.offline')
    expect(sourceProblem(refusal('conflict', { reason: 'constructor' })).key).toBe('web.common.unexpected')
  })
})

test('a source with a key has no page, so no window goes anywhere', async () => {
  const client = { call: async () => ({ done: {} }) } as never
  await expect(askForPage(client, { orgId: 'o', id: ID, name: 'Notion' })).rejects.toThrow('no page')
})

test('the parts of a key have our words, and those that the source names keep theirs', () => {
  expect(['key', 'user name', 'password', 'X-Api-Key', 'constructor'].map((part) => partLabel(part, i18n.t))).toEqual(['Key', 'User name', 'Password', 'X-Api-Key', 'constructor'])
})

test('a change in one tab is heard in the others, and nothing else is', () => {
  const heard: string[] = []
  const open: Array<{ name: string; onmessage: ((event: MessageEvent) => void) | null; isClosed: boolean; postMessage(data: unknown): void; close(): void }> = []
  const channel = (name: string) => {
    const one: (typeof open)[number] = {
      name, onmessage: null, isClosed: false,
      postMessage: (data) => open.filter((other) => other !== one && other.name === name).forEach((other) => other.onmessage?.({ data } as MessageEvent)),
      close: () => { one.isClosed = true },
    }
    open.push(one)
    return one
  }
  const stop = hearTabs((source) => heard.push(source), channel)
  tellTabs(ID, channel)
  for (const data of [null, 'x', { type: 'other', source: ID }, { type: 'nexgile:own-sign-in-changed', source: 5 }]) open[0]!.onmessage!({ data } as MessageEvent)
  stop()
  expect([heard, open.map(({ name, isClosed }) => [name, isClosed])]).toEqual([[ID], [[OWN_SIGN_INS_CHANNEL, true], [OWN_SIGN_INS_CHANNEL, true]]])
  expect(() => tellTabs(ID, () => null)).not.toThrow()
})
