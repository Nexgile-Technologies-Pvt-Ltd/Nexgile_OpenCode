import { describe, expect, it } from 'bun:test'
import { createAgentError, cloudConnectionError, keyProxyRefusalReason, parseError, sharedConnectionError } from '../errors.ts'
import { mapSDKErrorToTypedError } from '../claude-agent/errors.ts'
import type { ClaudeAgent } from '../claude-agent.ts'

describe('parseError proxy interception handling', () => {
  it('maps interceptor proxy marker message to proxy_error', () => {
    const message = 'Received an unexpected HTML error page (HTTP 400) instead of a JSON API response. This may be caused by your network proxy (http://example.com:8080). Check your proxy settings in Settings > Network.'
    const parsed = parseError(new Error(message))

    expect(parsed.code).toBe('proxy_error')
    expect(parsed.message).toBe(message)
  })

  it('maps raw Cloudflare HTML error page to proxy_error with sanitized message', () => {
    const rawHtml = `<html>
<head><title>400 Bad Request</title></head>
<body>
<center><h1>400 Bad Request</h1></center>
<hr><center>cloudflare</center>
</body>
</html>`

    const parsed = parseError(new Error(rawHtml))

    expect(parsed.code).toBe('proxy_error')
    expect(parsed.message).toContain('unexpected HTML error page')
    expect(parsed.message).toContain('HTTP 400')
    expect(parsed.message.toLowerCase()).toContain('proxy settings')
    expect(parsed.message.toLowerCase()).not.toContain('<html')
    expect(parsed.originalError).toBe(rawHtml)
  })

  it('does not remap regular 401 auth errors as proxy_error', () => {
    const parsed = parseError(new Error('401 Unauthorized'))

    expect(parsed.code).toBe('invalid_api_key')
  })
})

describe('parseError tool-support classification', () => {
  // Regression for the misclassification in the screenshot: an Anthropic
  // cache_control TTL ordering error mentioning `tools` in its hint string
  // was being labeled "Model Does Not Support Tools". It's an invalid_request,
  // not a tool-support refusal.
  const CACHE_CONTROL_ORDERING_ERROR =
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"system.0.cache_control.ttl: ' +
    'a ttl=\'1h\' cache_control block must not come after a ttl=\'5m\' cache_control block. ' +
    'Note that blocks are processed in the following order: `tools`, `system`, `messages`."}}'

  it('does NOT classify cache_control TTL ordering errors as model_no_tool_support', () => {
    const parsed = parseError(new Error(CACHE_CONTROL_ORDERING_ERROR))
    expect(parsed.code).not.toBe('model_no_tool_support')
  })

  it('classifies cache_control TTL ordering errors as invalid_request', () => {
    const parsed = parseError(new Error(CACHE_CONTROL_ORDERING_ERROR))
    expect(parsed.code).toBe('invalid_request')
  })

  it('still classifies explicit tool-support refusals as model_no_tool_support', () => {
    const cases = [
      'No endpoints found that support tool use for this model',
      'The model gpt-3.5-turbo-instruct does not support tools',
      'tool_use is not supported by this model',
      'function calling not available on this endpoint',
    ]
    for (const message of cases) {
      const parsed = parseError(new Error(message))
      expect(parsed.code).toBe('model_no_tool_support')
    }
  })
})

describe('parseError: a credential the cloud\'s key proxy says the provider refused (RUN-23)', () => {
  const REASON = 'Google refused the connection\'s service account key (invalid_grant: Invalid JWT Signature.). The key may have been deleted or its account disabled: paste a current key in the connection.'
  const body = JSON.stringify({ type: 'error', error: { type: 'key_proxy', code: 'credential_refused', message: REASON } })

  it('shows the proxy\'s reason as invalid credentials, with no retry (not a network error, not a token to refresh)', () => {
    // As the Pi SDK passes it on (the body, after the status the proxy answers it with)
    for (const text of [body, `403 ${body}`, `API Error: 403 ${body}`]) {
      const parsed = parseError(new Error(text))
      expect(parsed.code, text).toBe('invalid_credentials')
      expect(parsed.message).toBe(REASON)
      expect(parsed.canRetry).toBe(false)
      expect(parsed.originalError).toBe(text)
    }
  })

  it('reads the reason with escapes, and nothing from other key proxy answers or a lookalike', () => {
    expect(keyProxyRefusalReason(JSON.stringify({ type: 'key_proxy', code: 'credential_refused', message: 'say "no" \\ then \u00e9' }))).toBe('say "no" \\ then \u00e9')
    expect(keyProxyRefusalReason(JSON.stringify({ error: { type: 'key_proxy', code: 'wrong_process' } }))).toBeNull()
    expect(keyProxyRefusalReason(JSON.stringify({ type: 'key_proxy', code: 'credential_refused', message: ' ' }))).toBeNull()
    expect(keyProxyRefusalReason('credential_refused: connection reset')).toBeNull()
    expect(parseError(new Error(JSON.stringify({ error: { type: 'key_proxy', code: 'wrong_process' } }))).code).not.toBe('invalid_credentials')
  })
})

describe('the Claude backend: a credential the cloud\'s key proxy refused (RUN-23)', () => {
  const REASON = 'Microsoft Entra ID refused the connection\'s service principal (invalid_client: AADSTS7000222: The provided client secret keys are expired.). Its client secret may have expired or been deleted: paste a current one in the connection.'
  // What mapSDKErrorToTypedError reads of the agent: its key proxy grant, then the CLI's debug log and captured error
  const agent = (grant: { refusal?: () => string | null } | null) => ({
    keyGrant: grant ? { grant } : null,
    parseApiErrorFromDebugLog: async () => null,
    getCapturedApiErrorForSession: () => null,
    lastTurnHadAttachments: false,
  }) as unknown as ClaudeAgent

  it('names the grant\'s reason as invalid credentials, with no retry, in place of the CLI\'s authentication failure', async () => {
    const { error } = await mapSDKErrorToTypedError.call(agent({ refusal: () => REASON }), 'authentication_failed')
    expect(error.code).toBe('invalid_credentials')
    expect(error.message).toBe(REASON)
    expect(error.canRetry).toBe(false)
  })

  it('maps the CLI\'s error as before with no refusal, no grant (the desktop) or a grant that cannot say', async () => {
    for (const grant of [{ refusal: () => null }, null, {}]) {
      const { error } = await mapSDKErrorToTypedError.call(agent(grant), 'authentication_failed')
      expect(error.code).toBe('invalid_api_key')
    }
  })
})

describe('sharedConnectionError', () => {
  it('tells the person who can repair the organisation\'s key or account, and sends nobody to their own settings', () => {
    for (const code of ['billing_error', 'invalid_api_key', 'invalid_credentials', 'expired_oauth_token', 'data_policy_error'] as const) {
      const shared = sharedConnectionError(createAgentError(code, 'raw'))
      expect(shared).toMatchObject({ code, title: createAgentError(code).title, originalError: 'raw' })
      expect(shared.message).toContain('ask an organisation admin to repair it')
      expect(shared.message).not.toMatch(/Your (account|API key|session)/)
      expect(shared.actions.map(action => action.action)).toEqual(['retry'])
    }
  })

  it('keeps the reason the key proxy names', () => {
    const refused = parseError(new Error('{"type":"error","error":{"type":"key_proxy","code":"credential_refused","message":"The service account key was revoked."}}'))
    expect(sharedConnectionError(refused).message).toStartWith('The service account key was revoked. Your organisation shares this connection')
  })

  it('leaves every other error as it is', () => {
    const limited = createAgentError('rate_limited')
    expect(sharedConnectionError(limited)).toBe(limited)
  })
})

describe('cloudConnectionError', () => {
  it('does not send a person in the cloud to their own internet connection', () => {
    const error = createAgentError('network_error', 'Stream ended without finish_reason')
    expect(error.message).toContain('VPN')
    const inCloud = cloudConnectionError(error)
    expect(inCloud.message).not.toMatch(/VPN|your internet/i)
    expect(inCloud).toMatchObject({ code: 'network_error', originalError: 'Stream ended without finish_reason', actions: error.actions })
    const limited = createAgentError('rate_limited')
    expect(cloudConnectionError(limited)).toBe(limited)
  })
})
