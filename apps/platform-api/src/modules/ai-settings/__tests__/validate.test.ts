/** WEB-17: the checks platform-api adds to the route schemas of a shared AI connection. */
import { describe, expect, test } from 'bun:test'
import { AI_SETTINGS_ROUTES } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { DEV_ENDPOINT_HOSTS, connectionIssues, endpointHostsFor, last4, modelDetailsFor, refuseIssues, scopeIssues, uniqueList } from '../validate.ts'

const LOCAL = { presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://127.0.0.1:4120/v1', models: ['fake-model'] }

describe('the address exception', () => {
  test("only development and test let the local stack's fake model through", () => {
    expect(endpointHostsFor('development')).toBe(DEV_ENDPOINT_HOSTS)
    expect(endpointHostsFor('test')).toBe(DEV_ENDPOINT_HOSTS)
    expect(endpointHostsFor('staging')).toBeUndefined()
    expect(endpointHostsFor('production')).toBeUndefined()
    expect(connectionIssues(LOCAL, 'development')).toEqual([])
    expect(connectionIssues(LOCAL, 'production')).toEqual([{ path: 'body.baseUrl', message: 'cloud.ai.url.localAddress' }])
    expect(connectionIssues(LOCAL, 'staging')).toEqual([{ path: 'body.baseUrl', message: 'cloud.ai.url.localAddress' }])
    expect(Object.isFrozen(DEV_ENDPOINT_HOSTS)).toBe(true)
  })

  test('a private address is refused everywhere, the exception being exact host and port', () => {
    expect(connectionIssues({ ...LOCAL, baseUrl: 'http://10.0.0.5:4120/v1' }, 'development')).toEqual([{ path: 'body.baseUrl', message: 'cloud.ai.url.privateAddress' }])
    expect(connectionIssues({ ...LOCAL, baseUrl: 'http://127.0.0.1:4121/v1' }, 'test')).toEqual([{ path: 'body.baseUrl', message: 'cloud.ai.url.localAddress' }])
  })
})

describe('issues', () => {
  test('each problem is a body path and its reason key', () => {
    expect(connectionIssues({ presetId: 'claude-max', providerType: 'anthropic' }, 'production')).toEqual([{ path: 'body.presetId', message: 'web.settings.ai.notShareable' }])
    expect(connectionIssues({ presetId: 'deepseek', providerType: 'pi', models: ['a'], defaultModel: 'b' }, 'production')).toEqual([{ path: 'body.defaultModel', message: 'web.settings.ai.defaultModelNotListed' }])
    expect(connectionIssues({ presetId: 'deepseek', providerType: 'pi' }, 'production')).toEqual([])
  })

  test('a selected scope names at least one workspace, the whole organisation none', () => {
    expect(scopeIssues('selected', [])).toEqual([{ path: 'body.workspaceIds', message: 'web.settings.ai.chooseWorkspaces' }])
    expect(scopeIssues('selected', undefined)).toEqual([{ path: 'body.workspaceIds', message: 'web.settings.ai.chooseWorkspaces' }])
    expect(scopeIssues('selected', ['w1'])).toEqual([])
    expect(scopeIssues('all', undefined)).toEqual([])
    expect(scopeIssues('all', [])).toEqual([])
    expect(scopeIssues('all', ['w1'])).toEqual([{ path: 'body.workspaceIds', message: 'must be empty when workspaceScope is all' }])
  })

  test('refusing throws 400 validation_failed with the issues as details, nothing without issues', () => {
    expect(() => refuseIssues([])).not.toThrow()
    const issues = [{ path: 'body.baseUrl', message: 'cloud.ai.url.notHttps' }]
    let caught: unknown
    try {
      refuseIssues(issues)
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).code).toBe('validation_failed')
    expect((caught as ApiError).status).toBe(400)
    expect((caught as ApiError).details).toEqual(issues)
  })
})

describe('helpers', () => {
  test('last4 is the last four characters, never more', () => {
    expect(last4('sk-abcdefgh1234')).toBe('1234')
    expect(last4('abcd')).toBe('abcd')
    expect(last4('sk-abcdefgh1234')).toHaveLength(4)
  })

  test("details are kept of listed models only, and only on a server of the organisation's own (#1174)", () => {
    const details = { 'acme-large': { inputPrice: 0.3 }, 'acme-gone': { inputPrice: 1 }, 'acme-small': {} }
    const models = ['acme-large', 'acme-small']
    const address = 'https://llm.acme.example/v1'
    expect(modelDetailsFor({ presetId: 'custom', baseUrl: address, models }, details)).toEqual({ 'acme-large': { inputPrice: 0.3 } })
    expect(modelDetailsFor({ presetId: 'anthropic', baseUrl: address, models }, details)).toEqual({ 'acme-large': { inputPrice: 0.3 } })
    expect(modelDetailsFor({ presetId: 'anthropic', baseUrl: null, models }, details)).toEqual({})
    expect(modelDetailsFor({ presetId: 'openai', baseUrl: null, models }, details)).toEqual({})
    expect(modelDetailsFor({ presetId: 'custom', baseUrl: address, models }, undefined)).toEqual({})
  })

  test('uniqueList drops repeats in order and keeps null', () => {
    expect(uniqueList(['b', 'a', 'b', 'c', 'a'])).toEqual(['b', 'a', 'c'])
    expect(uniqueList([])).toEqual([])
    expect(uniqueList(null)).toBeNull()
  })
})

describe('the bodies the binder checks first (the issue\'s examples)', () => {
  const create = AI_SETTINGS_ROUTES['ai.connections.create'].body
  const policy = AI_SETTINGS_ROUTES['ai.policy.put'].body
  const connection = { slug: 'acme-openai', name: 'Acme OpenAI', presetId: 'openai', providerType: 'pi', apiKey: 'sk-test-12345678', workspaceScope: 'all' } // gitleaks:allow: a test value, not a secret (OPS-05)
  const unmanaged = { expectedVersion: 0, allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: true, defaultConnectionSlug: null }

  test('a 7-character key, 101 globs and a 201-character glob are refused; 8 characters, 100 globs and 200 characters pass', () => {
    expect(create.safeParse({ ...connection, apiKey: 'k'.repeat(7) }).success).toBe(false)
    expect(create.safeParse({ ...connection, apiKey: 'k'.repeat(8) }).success).toBe(true)
    const globs = (count: number, length = 3) => Array.from({ length: count }, (_, i) => `${i}`.padStart(length, 'g'))
    expect(policy.safeParse({ ...unmanaged, allowedModels: globs(101) }).success).toBe(false)
    expect(policy.safeParse({ ...unmanaged, allowedModels: globs(100) }).success).toBe(true)
    expect(policy.safeParse({ ...unmanaged, allowedMcpServers: globs(1, 201) }).success).toBe(false)
    expect(policy.safeParse({ ...unmanaged, allowedMcpServers: globs(1, 200) }).success).toBe(true)
  })

  test("the issue's addresses: http://10.0.0.5/v1 and http://localhost:1234/v1 are refused, in development too", () => {
    for (const env of ['development', 'production'] as const) {
      expect(connectionIssues({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://10.0.0.5/v1', models: ['m'] }, env)).toEqual([{ path: 'body.baseUrl', message: 'cloud.ai.url.privateAddress' }])
      expect(connectionIssues({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://localhost:1234/v1', models: ['m'] }, env)).toEqual([{ path: 'body.baseUrl', message: 'cloud.ai.url.localAddress' }])
    }
  })
})
