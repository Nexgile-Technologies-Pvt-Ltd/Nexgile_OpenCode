/**
 * `/oauth/done` (WEB-16 step 5): the result and source it reads from its address, the message it posts to the
 * workspace's tabs, and the words for each result.
 */
import { describe, expect, test } from 'bun:test'
import { OAUTH_DONE_RESULTS } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { OAUTH_DONE_TEXT_KEYS, OAUTH_DONE_TITLE_KEYS, oauthDoneResult, oauthDoneSource, readSourceOAuthDone, SOURCE_OAUTH_CHANNEL, SOURCE_OAUTH_DONE } from '../../host/source-oauth-message'
import { SYSTEM_SIGN_IN_CHANNEL, SYSTEM_SIGN_IN_DONE } from '../../system-sign-in/message'
import { announceSourceOAuthDone, doneSignIn } from '../OAuthDonePage'

describe('the result and source of /oauth/done', () => {
  test('each of the callback\'s results is kept; anything else reads as error', () => {
    for (const result of OAUTH_DONE_RESULTS) expect(oauthDoneResult(result)).toBe(result)
    expect(oauthDoneResult(null)).toBe('error')
    expect(oauthDoneResult('')).toBe('error')
    expect(oauthDoneResult('OK')).toBe('error')
    expect(oauthDoneResult('<script>')).toBe('error')
  })

  test('a slug is kept as the source; anything that is not one is dropped', () => {
    expect(oauthDoneSource('fake-oauth')).toBe('fake-oauth')
    expect(oauthDoneSource('gmail_2')).toBe('gmail_2')
    expect(oauthDoneSource(null)).toBeUndefined()
    expect(oauthDoneSource('../x')).toBeUndefined()
    expect(oauthDoneSource('a b')).toBeUndefined()
    expect(oauthDoneSource('x'.repeat(101))).toBeUndefined()
  })

  test('every result has a heading and a sentence in English, none of which names a code or a state', () => {
    for (const result of OAUTH_DONE_RESULTS) {
      const title = (en as Record<string, string>)[OAUTH_DONE_TITLE_KEYS[result]]
      const text = (en as Record<string, string>)[OAUTH_DONE_TEXT_KEYS[result]]
      expect(title, result).toBeString()
      expect(text, result).toBeString()
      expect(`${title} ${text}`).not.toMatch(/\{\{/)
    }
  })
})

describe('whose sign-in it was', () => {
  const words = (search: string) => {
    const { title, text } = doneSignIn(search)
    return [title, text].map((key) => (en as Record<string, string>)[key])
  }
  test('a workspace\'s source and a person\'s own at another system have their own channels and words', () => {
    expect(doneSignIn('?result=ok&source=docs')).toMatchObject({ channel: SOURCE_OAUTH_CHANNEL, message: { type: SOURCE_OAUTH_DONE, result: 'ok', source: 'docs' } })
    const system = '019b0000-0000-7000-8000-000000000001'
    expect(doneSignIn(`?kind=system&result=ok&system=${system}`)).toMatchObject({ channel: SYSTEM_SIGN_IN_CHANNEL, message: { type: SYSTEM_SIGN_IN_DONE, result: 'ok', system } })
    expect(words('?kind=system&result=ok')).toEqual(['You are signed in', 'You are signed in there. The agent can now look there for you.'])
    // a system that is no id is not passed on, and a result nobody knows is a failure
    expect(doneSignIn('?kind=system&result=made-up&system=%3Cb%3E').message).toEqual({ type: SYSTEM_SIGN_IN_DONE, result: 'error' })
    for (const result of OAUTH_DONE_RESULTS) {
      expect(words(`?kind=system&result=${result}`).every(Boolean), result).toBeTrue()
      expect(words(`?kind=system&result=${result}`).join(' ')).not.toMatch(/source|workspace|\{\{/)
    }
  })
})

describe('the message to the workspace\'s tabs', () => {
  test('posted once on the sign-in channel, which is closed again', () => {
    const posted: unknown[] = []
    let closed = 0
    let name = ''
    announceSourceOAuthDone({ type: SOURCE_OAUTH_DONE, result: 'ok', source: 'fake' }, (channel) => {
      name = channel
      return { postMessage: (message: unknown) => posted.push(message), close: () => { closed += 1 } }
    })
    expect(name).toBe(SOURCE_OAUTH_CHANNEL)
    expect(posted).toEqual([{ type: SOURCE_OAUTH_DONE, result: 'ok', source: 'fake' }])
    expect(closed).toBe(1)
    // A browser without BroadcastChannel: nothing to do
    announceSourceOAuthDone({ type: SOURCE_OAUTH_DONE, result: 'ok' }, () => null)
  })

  test('a tab reads only a well-formed message', () => {
    expect(readSourceOAuthDone({ type: SOURCE_OAUTH_DONE, result: 'denied', source: 'fake' })).toEqual({ type: SOURCE_OAUTH_DONE, result: 'denied', source: 'fake' })
    expect(readSourceOAuthDone({ type: SOURCE_OAUTH_DONE, result: 'ok', source: '../x' })).toEqual({ type: SOURCE_OAUTH_DONE, result: 'ok' })
    expect(readSourceOAuthDone({ type: SOURCE_OAUTH_DONE, result: 'made-up' })).toBeNull()
    expect(readSourceOAuthDone({ type: 'other', result: 'ok' })).toBeNull()
    expect(readSourceOAuthDone('ok')).toBeNull()
    expect(readSourceOAuthDone(null)).toBeNull()
  })
})
