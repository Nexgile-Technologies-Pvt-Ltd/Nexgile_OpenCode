/**
 * WEB-15 step 10: the unsubscribe page's steps. The token leaves the address bar at once (whatever the fragment held),
 * nothing is sent on load but `describe`, which changes nothing; "Unsubscribe" sends `{ t }` as JSON in a POST body;
 * an expired or changed token gives the expired message, anything else the failure message.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { aboutOf, describeToken, questionOf, readUnsubscribeToken, takeUnsubscribeToken, unsubscribeWithToken, type Description } from '../unsubscribe'
import { refused, scriptedClient } from './fixtures'

const TOKEN = 'v1.eyJ1IjoiYWJjIiwidCI6InRocmVhZC5mYWlsZWQifQ.c2lnbmF0dXJl' // gitleaks:allow: a test value, not a secret (OPS-05)

describe('the token in the fragment', () => {
  test('#t=<token> is read; nothing, another fragment, a long or spaced token are not tokens', () => {
    expect(readUnsubscribeToken(`#t=${TOKEN}`)).toBe(TOKEN)
    expect(readUnsubscribeToken(`t=${TOKEN}`)).toBe(TOKEN)
    expect(readUnsubscribeToken('')).toBeNull()
    expect(readUnsubscribeToken('#')).toBeNull()
    expect(readUnsubscribeToken('#token=abc')).toBeNull()
    expect(readUnsubscribeToken(`#t=${'a'.repeat(601)}`)).toBeNull()
    expect(readUnsubscribeToken('#t=a%20b')).toBeNull()
  })

  test('it leaves the address bar and the history at once, whatever the fragment held; no fragment, nothing changes', () => {
    const replaced: string[] = []
    expect(takeUnsubscribeToken({ hash: `#t=${TOKEN}`, replace: path => replaced.push(path) })).toBe(TOKEN)
    expect(takeUnsubscribeToken({ hash: '#junk<script>', replace: path => replaced.push(path) })).toBeNull()
    expect(replaced).toEqual(['/unsubscribe', '/unsubscribe'])
    expect(takeUnsubscribeToken({ hash: '', replace: path => replaced.push(path) })).toBeNull()
    expect(replaced).toHaveLength(2)
  })
})

const description = (overrides: Partial<Description> = {}): Description => ({ orgName: 'Acme Dev', type: 'thread.failed', typeTitleKey: 'web.notifications.types.thread.failed.title', scope: 'type', expired: false, ...overrides })

describe('describe, then unsubscribe on the press', () => {
  test('on load only describe is called, with { t } in its body; the answer becomes the question', async () => {
    const client = scriptedClient({ 'notifications.unsubscribe.describe': () => description() })
    const state = await describeToken(client, TOKEN)
    expect(state).toEqual({ step: 'confirm', description: description() })
    expect(client.calls).toEqual([{ id: 'notifications.unsubscribe.describe', input: { body: { t: TOKEN } } }])
  })

  test('no token, expired, or a changed token (400, 404, 410) is the expired message; anything else the failure message', async () => {
    expect(await describeToken(scriptedClient({}), null)).toEqual({ step: 'expired' })
    expect(await describeToken(scriptedClient({ 'notifications.unsubscribe.describe': () => description({ expired: true }) }), TOKEN)).toEqual({ step: 'expired' })
    for (const status of [400, 404, 410]) {
      const client = scriptedClient({
        'notifications.unsubscribe.describe': () => {
          throw refused(status, 'validation_failed')
        },
      })
      expect(await describeToken(client, TOKEN)).toEqual({ step: 'expired' })
    }
    const down = scriptedClient({
      'notifications.unsubscribe.describe': () => {
        throw refused(503, 'unavailable')
      },
    })
    // a proxy says 503 while nobody of ours is there: the server cannot be reached
    expect(await describeToken(down, TOKEN)).toMatchObject({ step: 'failed', words: expect.any(String) })
  })

  test('"Unsubscribe" sends one POST whose JSON body is { t }; a 400 is expired, other failures failed', async () => {
    const client = scriptedClient({ 'notifications.unsubscribe': () => undefined })
    expect(await unsubscribeWithToken(client, TOKEN, description())).toEqual({ step: 'done' })
    expect(client.calls).toEqual([{ id: 'notifications.unsubscribe', input: {} }])
    const expired = scriptedClient({
      'notifications.unsubscribe': () => {
        throw refused(400, 'validation_failed')
      },
    })
    expect(await unsubscribeWithToken(expired, TOKEN, description())).toEqual({ step: 'expired' })
    const down = scriptedClient({
      'notifications.unsubscribe': () => {
        throw refused(500, 'internal')
      },
    })
    // what was asked for stays, so that it can be pressed again: a reload would not find the token
    expect(await unsubscribeWithToken(down, TOKEN, description())).toEqual({ step: 'failed', description: description() })
    const lost = scriptedClient({
      'notifications.unsubscribe': () => {
        throw refused(0, 'network')
      },
    })
    expect(await unsubscribeWithToken(lost, TOKEN, description())).toEqual({ step: 'failed', description: description(), words: 'cloud.common.offline' })
  })

  test('FDB-3: somebody outside who wrote feedback is never sent to settings, which they do not have', async () => {
    const about = description({ scope: 'feedback', type: null, typeTitleKey: null })
    expect(aboutOf(about)).toEqual({ isFeedback: true })
    expect(aboutOf(description())).toEqual({})
    expect(await describeToken(scriptedClient({ 'notifications.unsubscribe.describe': () => ({ ...about, expired: true }) }), TOKEN)).toEqual({ step: 'expired', isFeedback: true })
    expect(await unsubscribeWithToken(scriptedClient({ 'notifications.unsubscribe': () => undefined }), TOKEN, about)).toEqual({ step: 'done', isFeedback: true })
    const down = scriptedClient({
      'notifications.unsubscribe': () => {
        throw refused(500, 'internal')
      },
    })
    expect(await unsubscribeWithToken(down, TOKEN, about)).toEqual({ step: 'failed', isFeedback: true, description: about })
  })
})

describe('questionOf', () => {
  const title = (key: string) => `<${key}>`
  test('a type of an organisation, every email, the summary, and without an organisation', () => {
    expect(questionOf(description(), title)).toEqual({ key: 'web.notifications.unsubscribe.question.type', values: { type: '<web.notifications.types.thread.failed.title>', org: 'Acme Dev' } })
    expect(questionOf(description({ scope: 'all', type: null, typeTitleKey: null }), title)).toEqual({ key: 'web.notifications.unsubscribe.question.all', values: { org: 'Acme Dev' } })
    expect(questionOf(description({ scope: 'digest', type: null, typeTitleKey: null }), title)).toEqual({ key: 'web.notifications.unsubscribe.question.digest', values: { org: 'Acme Dev' } })
    expect(questionOf(description({ scope: 'feedback', type: null, typeTitleKey: null }), title)).toEqual({ key: 'web.notifications.unsubscribe.question.feedback', values: { org: 'Acme Dev' } })
    expect(questionOf(description({ orgName: null }), title).key).toBe('web.notifications.unsubscribe.question.typeNoOrg')
    expect(questionOf(description({ orgName: null, scope: 'all' }), title).key).toBe('web.notifications.unsubscribe.question.allNoOrg')
  })

  test('a personal space gets its own wording, in each scope, and not without a space', () => {
    const personal = { org: 'Personal', context: 'personalSpace' }
    expect(questionOf(description({ orgName: 'Personal', personal: true }), title)).toEqual({ key: 'web.notifications.unsubscribe.question.type', values: { type: '<web.notifications.types.thread.failed.title>', ...personal } })
    expect(questionOf(description({ orgName: 'Personal', personal: true, scope: 'all', type: null, typeTitleKey: null }), title)).toEqual({ key: 'web.notifications.unsubscribe.question.all', values: personal })
    expect(questionOf(description({ orgName: 'Personal', personal: true, scope: 'digest', type: null, typeTitleKey: null }), title)).toEqual({ key: 'web.notifications.unsubscribe.question.digest', values: personal })
    expect(questionOf(description({ orgName: null, personal: true, scope: 'all' }), title)).toEqual({ key: 'web.notifications.unsubscribe.question.allNoOrg', values: { org: '' } })
    // Each of the three has its second wording in en.json, and none shows the stored name
    for (const scope of ['type', 'digest', 'all']) {
      const text = (en as Record<string, string>)[`web.notifications.unsubscribe.question.${scope}_personalSpace`]
      expect(text).toContain('your personal space')
      expect(text).not.toContain('{{org}}')
    }
  })

  test("a title key outside web.notifications.types is not looked up (the server's answer never picks any en.json text)", () => {
    expect(questionOf(description({ typeTitleKey: 'web.common.unexpected' }), title).key).toBe('web.notifications.unsubscribe.question.all')
  })
})
