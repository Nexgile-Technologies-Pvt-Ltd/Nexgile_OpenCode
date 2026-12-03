/**
 * WEB-16 step 3: a cloud runner hands the platform's built-in OAuth clients to the engine with setBuiltInOAuthClients
 * instead of process.env (which every agent command inherits); the Google, Microsoft and Slack sign-ins use them.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { BUILT_IN_OAUTH_CLIENT_NAMES, builtInOAuthClient, setBuiltInOAuthClients } from '../built-in-clients.ts'
import { isGoogleOAuthConfigured, prepareGoogleOAuth } from '../google-oauth.ts'
import { isMicrosoftOAuthConfigured, prepareMicrosoftOAuth } from '../microsoft-oauth.ts'
import { isSlackOAuthConfigured, prepareSlackOAuth } from '../slack-oauth.ts'

const HOSTED = 'https://app.nexgile.example/api/v1/oauth/source-callback'

describe('built-in OAuth clients given by the host (WEB-16)', () => {
  afterEach(() => setBuiltInOAuthClients({}))

  it('keeps only the five names, and only non-empty values', () => {
    setBuiltInOAuthClients({ SLACK_OAUTH_CLIENT_ID: 'slack-id', SLACK_OAUTH_CLIENT_SECRET: '', OTHER_SECRET: 'x', GOOGLE_OAUTH_CLIENT_ID: undefined })
    expect(builtInOAuthClient('SLACK_OAUTH_CLIENT_ID')).toBe('slack-id')
    expect(builtInOAuthClient('SLACK_OAUTH_CLIENT_SECRET')).toBe('')
    expect(builtInOAuthClient('GOOGLE_OAUTH_CLIENT_ID')).toBe('')
    expect(BUILT_IN_OAUTH_CLIENT_NAMES).toEqual(['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'MICROSOFT_OAUTH_CLIENT_ID', 'SLACK_OAUTH_CLIENT_ID', 'SLACK_OAUTH_CLIENT_SECRET'])
  })

  it('the three providers sign in with the host\'s values, which never reach process.env', () => {
    setBuiltInOAuthClients({
      GOOGLE_OAUTH_CLIENT_ID: 'g-id', GOOGLE_OAUTH_CLIENT_SECRET: 'g-secret',
      MICROSOFT_OAUTH_CLIENT_ID: 'ms-id',
      SLACK_OAUTH_CLIENT_ID: 's-id', SLACK_OAUTH_CLIENT_SECRET: 's-secret',
    })
    expect(isGoogleOAuthConfigured()).toBe(true)
    expect(isMicrosoftOAuthConfigured()).toBe(true)
    expect(isSlackOAuthConfigured()).toBe(true)

    const google = prepareGoogleOAuth({ service: 'gmail', callbackUrl: HOSTED })
    expect(new URL(google.authUrl).searchParams.get('client_id')).toBe('g-id')
    expect(google.clientSecret).toBe('g-secret')
    expect(new URL(google.authUrl).searchParams.get('redirect_uri')).toBe(HOSTED)

    const microsoft = prepareMicrosoftOAuth({ service: 'outlook', callbackUrl: HOSTED })
    expect(new URL(microsoft.authUrl).searchParams.get('client_id')).toBe('ms-id')

    const slack = prepareSlackOAuth({ service: 'full', callbackUrl: HOSTED })
    expect(new URL(slack.authUrl).searchParams.get('client_id')).toBe('s-id')
    expect(slack.clientSecret).toBe('s-secret')

    for (const name of BUILT_IN_OAUTH_CLIENT_NAMES) expect(process.env[name] ?? '').not.toBe(builtInOAuthClient(name))
  })

  it('a source\'s own Google client still wins over the built-in one', () => {
    setBuiltInOAuthClients({ GOOGLE_OAUTH_CLIENT_ID: 'g-id', GOOGLE_OAUTH_CLIENT_SECRET: 'g-secret' })
    const own = prepareGoogleOAuth({ service: 'gmail', callbackUrl: HOSTED, clientId: 'own-id', clientSecret: 'own-secret' })
    expect(new URL(own.authUrl).searchParams.get('client_id')).toBe('own-id')
    expect(own.clientSecret).toBe('own-secret')
  })
})
