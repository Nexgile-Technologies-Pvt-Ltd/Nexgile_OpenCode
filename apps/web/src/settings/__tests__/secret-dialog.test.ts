/**
 * WEB-07 step 6: the Add secret and Replace value dialog's state and calls (`secret-form.ts`), on the real platform
 * client against a recorded `fetch`. Replace asks before it sends; Add sends `If-None-Match: *` and a 412 keeps the
 * typed value; the value is emptied after a save and when the dialog closes, kept after a failure; every error code
 * has its words; and the crash reporter never receives the value, only codes and the request id.
 */
import { describe, expect, test } from 'bun:test'
import type { SecretMeta } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../shell/__tests__/fake-fetch'
import { reportSettingsProblem, settingsReportOf } from '../settings-crash'
import {
  deleteSecret,
  initialSecretForm,
  saveSecret,
  secretFormChecks,
  secretFormReducer,
  submitIntent,
  type SecretFormAction,
  type SecretFormState,
} from '../pages/secret-form'
import type { SecretScope } from '../pages/secret-rules'

const VALUE = 'e2e-secret-0123456789abcdef01234567'
const WS = '00000000-0000-4000-8000-0000000002a1'
const ORG: SecretScope = { kind: 'org' }
const WORKSPACE: SecretScope = { kind: 'workspace', workspaceId: WS }
const NOW = new Date(2026, 11, 1, 12, 0)
const base = `/api/v1/orgs/${IDS.acme}`

const meta = (overrides: Partial<SecretMeta> = {}): SecretMeta => ({
  id: '00000000-0000-4000-8000-0000000005a1',
  name: 'DEPLOY_TOKEN',
  kind: 'env',
  shareWithWorkspaces: false,
  forBuilds: false,
  valueHint: '4567',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: null,
  expiresAt: null,
  ...overrides,
})

function run(state: SecretFormState, ...actions: SecretFormAction[]): SecretFormState {
  return actions.reduce(secretFormReducer, state)
}

function harness(handler: (request: RecordedRequest) => Answer) {
  const { fetch, requests } = fakeFetch(handler)
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  client.setCsrfToken('csrf-token-1')
  const captured: unknown[] = []
  const reporter = { captureException: (...args: unknown[]) => void captured.push(args) }
  const reported: unknown[] = []
  const deps = {
    client,
    orgId: IDS.acme,
    report: (error: unknown) => {
      reported.push(error)
      reportSettingsProblem(error, 'secrets', reporter)
    },
  }
  return { deps, requests, captured, reported }
}

const input = (overrides: Partial<Parameters<typeof saveSecret>[1]> = {}) => ({
  scope: ORG,
  mode: 'add' as const,
  name: 'DEPLOY_TOKEN',
  kind: 'env' as const,
  value: VALUE,
  share: false,
  expires: '',
  ...overrides,
})

describe('the form', () => {
  test('typing a name upper-cases it; messages for a broken rule show at once, "required" once the field was left', () => {
    let state = run(initialSecretForm(), { type: 'name', text: 'deploy_token', kind: 'env' })
    expect(state.name).toBe('DEPLOY_TOKEN')
    const ctx = { mode: 'add' as const, kind: 'env' as const, taken: [], now: NOW }
    expect(secretFormChecks(state, ctx)).toMatchObject({ name: null, value: null, valid: false })
    state = run(state, { type: 'touch', field: 'value' })
    expect(secretFormChecks(state, ctx).value).toEqual({ key: 'web.settings.secrets.valueRequired' })
    state = run(state, { type: 'name', text: '1token', kind: 'env' })
    expect(secretFormChecks(state, ctx).name).toEqual({ key: 'web.settings.secrets.nameRule' })
    state = run(state, { type: 'name', text: 'anthropic_api_key', kind: 'env' }, { type: 'value', value: VALUE })
    expect(secretFormChecks(state, ctx)).toMatchObject({ name: null, providerWarning: true, valid: true })
  })

  test('Save with a problem shows every field\'s message and sends nothing', () => {
    const state = initialSecretForm()
    const ctx = { mode: 'add' as const, kind: 'env' as const, taken: [], now: NOW }
    expect(submitIntent(state, secretFormChecks(state, ctx), 'add')).toBe('show-problems')
    const shown = secretFormChecks(run(state, { type: 'touch', field: 'all' }), ctx)
    expect([shown.name?.key, shown.value?.key, shown.expires]).toEqual(['web.settings.secrets.nameRequired', 'web.settings.secrets.valueRequired', null])
  })

  test('Replace asks first: the first Save confirms, the second sends; Back returns with the value kept', () => {
    const ctx = { mode: 'replace' as const, kind: 'env' as const, taken: ['DEPLOY_TOKEN'], now: NOW }
    let state = run(initialSecretForm(meta()), { type: 'value', value: VALUE })
    expect(state.name).toBe('DEPLOY_TOKEN')
    // The fixed name is in the list, which is no problem on Replace
    expect(secretFormChecks(state, ctx).valid).toBe(true)
    expect(submitIntent(state, secretFormChecks(state, ctx), 'replace')).toBe('confirm')
    state = run(state, { type: 'confirm' })
    expect(submitIntent(state, secretFormChecks(state, ctx), 'replace')).toBe('save')
    state = run(state, { type: 'back' })
    expect([state.step, state.value]).toEqual(['edit', VALUE])
    state = run(state, { type: 'saving' })
    expect(submitIntent(state, secretFormChecks(state, ctx), 'replace')).toBe('wait')
  })

  test('Replace starts from the row: its sharing and expiry day', () => {
    const state = initialSecretForm(meta({ shareWithWorkspaces: true, expiresAt: new Date(2027, 0, 15).toISOString() }))
    expect([state.share, state.expires, state.value]).toEqual([true, '2027-01-15', ''])
  })

  test('the value is emptied after a save and when the dialog closes, and kept after a failure', () => {
    const typed = run(initialSecretForm(), { type: 'name', text: 'NPM_TOKEN', kind: 'env' }, { type: 'value', value: VALUE }, { type: 'saving' })
    const failed = run(typed, { type: 'failed', problem: { key: 'web.common.unexpectedWithId', values: { requestId: 'req_1' } } })
    expect([failed.value, failed.name, failed.step]).toEqual([VALUE, 'NPM_TOKEN', 'edit'])
    expect(run(failed, { type: 'reset' }).value).toBe('')
    expect(run(typed, { type: 'reset' })).toEqual(initialSecretForm())
  })

  test('a server word under a field goes when that field changes', () => {
    const ctx = { mode: 'add' as const, kind: 'env' as const, taken: [], now: NOW }
    let state = run(initialSecretForm(), { type: 'name', text: 'DEPLOY_TOKEN', kind: 'env' }, { type: 'value', value: VALUE })
    state = run(state, { type: 'failed', problem: { key: 'web.settings.secrets.nameExists', field: 'name' } })
    expect(secretFormChecks(state, ctx).name).toEqual({ key: 'web.settings.secrets.nameExists' })
    state = run(state, { type: 'value', value: `${VALUE}x` })
    expect(secretFormChecks(state, ctx).name).toEqual({ key: 'web.settings.secrets.nameExists' })
    state = run(state, { type: 'name', text: 'DEPLOY_TOKEN_2', kind: 'env' })
    expect(secretFormChecks(state, ctx).name).toBeNull()
  })
})

describe('saving', () => {
  test('Add: PUT …/secrets/:name with If-None-Match: * and the CSRF token; the body carries the value, kind and sharing', async () => {
    const { deps, requests } = harness(() => ({ status: 201, body: { secret: meta() } }))
    const outcome = await saveSecret(deps, input({ share: true, expires: '2027-01-15' }))
    expect(outcome).toEqual({ ok: true, secret: meta() })
    expect(requests[0]).toMatchObject({
      method: 'PUT',
      path: `${base}/secrets/DEPLOY_TOKEN`,
      body: { value: VALUE, kind: 'env', shareWithWorkspaces: true, expiresAt: new Date(2027, 0, 15).toISOString() },
    })
    expect(requests[0]!.headers['if-none-match']).toBe('*')
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
  })

  test('Add without an expiry sends none; a workspace\'s tab never sends sharing', async () => {
    const { deps, requests } = harness(() => ({ status: 201, body: { secret: meta({ name: 'NPM_TOKEN' }) } }))
    await saveSecret(deps, input({ scope: WORKSPACE, name: 'NPM_TOKEN', share: true }))
    expect(requests[0]).toMatchObject({ method: 'PUT', path: `${base}/workspaces/${WS}/secrets/NPM_TOKEN`, body: { value: VALUE, kind: 'env' } })
    expect(Object.keys(requests[0]!.body as object).sort()).toEqual(['kind', 'value'])
  })

  test('"Also for builds" (MCH-3) is sent only where it was asked, and never of a workspace\'s secret', async () => {
    const { deps, requests } = harness(() => ({ status: 201, body: { secret: meta() } }))
    await saveSecret(deps, input({ forBuilds: true }))
    await saveSecret(deps, input({ mode: 'replace', forBuilds: false }))
    await saveSecret(deps, input({}))
    await saveSecret(deps, input({ scope: WORKSPACE, forBuilds: true }))
    expect(requests.map(r => (r.body as { forBuilds?: boolean }).forBuilds)).toEqual([true, false, undefined, undefined])
    expect(run(initialSecretForm(meta({ forBuilds: true })), { type: 'forBuilds', on: false }).forBuilds).toBe(false)
    expect([initialSecretForm(meta({ forBuilds: true })).forBuilds, initialSecretForm().forBuilds]).toEqual([true, false])
  })

  test('Replace: PUT without If-None-Match, keeping the row\'s kind; a cleared expiry is sent as null', async () => {
    const { deps, requests } = harness(() => ({ status: 200, body: { secret: meta({ name: 'npm.token', kind: 'git_token' }) } }))
    await saveSecret(deps, input({ mode: 'replace', name: 'npm.token', kind: 'git_token' }))
    expect(requests[0]!.headers['if-none-match']).toBeUndefined()
    expect(requests[0]).toMatchObject({ method: 'PUT', path: `${base}/secrets/npm.token`, body: { value: VALUE, kind: 'git_token', shareWithWorkspaces: false, expiresAt: null } })
  })

  test('a value over 64 KiB is refused by the client\'s own check before anything is sent', async () => {
    const { deps, requests, reported } = harness(() => ({ status: 201, body: { secret: meta() } }))
    const outcome = await saveSecret(deps, input({ value: `${'€'.repeat(21_845)}aa` }))
    expect(requests).toHaveLength(0)
    expect(outcome).toMatchObject({ ok: false, problem: { fieldProblems: { value: { key: 'web.settings.secrets.valueRefused' } } } })
    expect(reported).toHaveLength(0)
  })

  test('delete: DELETE …/secrets/:name for either scope', async () => {
    const { deps, requests } = harness(() => ({ status: 204 }))
    expect(await deleteSecret(deps, ORG, 'DEPLOY_TOKEN')).toEqual({ ok: true })
    expect(await deleteSecret(deps, WORKSPACE, 'NPM_TOKEN')).toEqual({ ok: true })
    expect(requests.map(r => [r.method, r.path])).toEqual([
      ['DELETE', `${base}/secrets/DEPLOY_TOKEN`],
      ['DELETE', `${base}/workspaces/${WS}/secrets/NPM_TOKEN`],
    ])
    expect(requests.every(r => r.headers['x-csrf-token'] === 'csrf-token-1')).toBe(true)
  })
})

describe('error codes', () => {
  const cases: Array<[string, SecretScope, Answer, Record<string, unknown>]> = [
    ['412: the name exists, under Name', ORG, errorAnswer(412, 'precondition_failed', { reason: 'secret_exists' }), { key: 'web.settings.secrets.nameExists', field: 'name' }],
    ['402 secrets_per_org: 500', ORG, errorAnswer(402, 'quota_exceeded', { limit: 'secrets_per_org', max: 500 }), { key: 'web.settings.secrets.limitReached', values: { max: 500 } }],
    ['402 secrets_per_workspace: 200', WORKSPACE, errorAnswer(402, 'quota_exceeded', { limit: 'secrets_per_workspace', max: 200 }), { key: 'web.settings.secrets.limitReached', values: { max: 200 } }],
    ['429: the wait', ORG, errorAnswer(429, 'rate_limited', undefined, { 'Retry-After': '17' }), { key: 'web.common.rateLimited', values: { seconds: 17 }, retryAfterSeconds: 17 }],
    ['403: not allowed', WORKSPACE, errorAnswer(403, 'forbidden'), { key: 'web.settings.notAllowed', notAllowed: true }],
    ['404 on a workspace\'s tab: the workspace is gone', WORKSPACE, errorAnswer(404, 'not_found'), { key: 'cloud.workspace.gone', gone: true }],
    ['500: the request id', ORG, errorAnswer(500, 'internal'), { key: 'web.common.unexpectedWithId', values: { requestId: 'req_test_1' } }],
  ]
  for (const [name, scope, answer, problem] of cases) {
    test(name, async () => {
      const { deps, reported } = harness(() => answer)
      const outcome = await saveSecret(deps, input({ scope }))
      expect(outcome).toEqual({ ok: false, problem: problem as never })
      // Only the unexpected one is reported
      expect(reported).toHaveLength(answer.status === 500 ? 1 : 0)
    })
  }
})

describe('the crash reporter', () => {
  test('a failed save is reported with codes, the request id and the page only: the value is nowhere in it', async () => {
    const { deps, captured } = harness(() => errorAnswer(500, 'internal'))
    const name = 'CRASH_TEST'
    await saveSecret(deps, input({ name }))
    expect(captured).toHaveLength(1)
    const [error, context] = captured[0] as [Error, { tags: Record<string, string>; extra: Record<string, string> }]
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('Settings page secrets: internal (500)')
    expect(context).toEqual({ tags: { area: 'settings', page: 'secrets' }, extra: { requestId: 'req_test_1' } })
    const everything = JSON.stringify([error.message, error.stack ?? '', context])
    expect(everything).not.toContain(VALUE)
    expect(everything).not.toContain(name)
  })

  test('whatever the error carries, the report keeps codes only', () => {
    const report = settingsReportOf(Object.assign(new Error(`failed with ${VALUE}`), { code: 'internal', status: 500, body: { value: VALUE } }), 'secrets')
    expect(JSON.stringify(report)).not.toContain(VALUE)
    expect(report).toEqual({ message: 'Settings page secrets: internal (500)', tags: { area: 'settings', page: 'secrets' }, extra: {} })
  })
})
