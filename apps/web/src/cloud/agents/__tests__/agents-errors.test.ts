/**
 * WEB-04: the words for each refused or failed call on the Agents pages, from `code`, `status` and `details`, never
 * from the English message.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { apart } from '../../../shell/display'
import { agentsProblem, QUOTA_OTHER_KEY, quotaProblem } from '../agents-errors'

function apiError(status: number, code: string, details?: unknown, extra: { retryAfterSeconds?: number; requestId?: string } = {}) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, details, routeId: 'workspaces.start', requestId: extra.requestId, retryAfterSeconds: extra.retryAfterSeconds })
}

describe('agentsProblem', () => {
  test('a 404 on a workspace action: gone', () => {
    expect(agentsProblem(apiError(404, 'not_found'), { onWorkspace: true })).toEqual({ key: 'cloud.workspace.gone', gone: true })
  })

  test('a 404 elsewhere is unexpected, with the reference', () => {
    expect(agentsProblem(apiError(404, 'not_found', undefined, { requestId: 'req_9' }))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_9' } })
  })

  test("the client's own not_found (no such route, status 0) is not a gone workspace", () => {
    expect(agentsProblem(apiError(0, 'not_found'), { onWorkspace: true }).gone).toBeUndefined()
  })

  test('403 feature_disabled (OPS-16): web.flags.disabled; any other 403: cloud.common.notAllowed', () => {
    expect(agentsProblem(apiError(403, 'feature_disabled', { flag: 'cloud.runner.wake' }), { onWorkspace: true })).toEqual({ key: 'web.flags.disabled' })
    expect(agentsProblem(apiError(403, 'forbidden'))).toEqual({ key: 'cloud.common.notAllowed' })
    expect(agentsProblem(apiError(403, 'not_member'))).toEqual({ key: 'cloud.common.notAllowed' })
  })

  test('403 repository_rights (CTL-5): closed for this person, and at which Git host, which may have an odd name', () => {
    const at = (host: string) => apiError(403, 'forbidden', { reason: 'repository_rights', closed: { why: 'no_access', provider: 'gitlab', baseUrl: 'https://git.example', host } })
    expect(agentsProblem(at('git.example'), { onWorkspace: true })).toEqual({ key: 'cloud.rights.closedHere', values: { host: apart('git.example') } })
    expect(agentsProblem(at('a\u202eb')).values!.host).toBe(apart('a\u202eb'))
    expect(agentsProblem(apiError(403, 'forbidden', { reason: 'repository_rights' }))).toEqual({ key: 'cloud.common.notAllowed' })
  })

  test('403 workspace_suspended (OPS-13) on a start says the workspace is suspended, not that the person may not', () => {
    expect(agentsProblem(apiError(403, 'workspace_suspended'), { onWorkspace: true })).toEqual({ key: 'cloud.errors.workspaceSuspended' })
  })

  test('402 quota_exceeded: which limit, its number, and the usage link', () => {
    expect(agentsProblem(apiError(402, 'quota_exceeded', { limitKey: 'workspaces.max', limit: 2, used: 6, resetsAt: null }))).toEqual({
      key: 'cloud.agents.quota.workspaces',
      values: { limit: 2, used: 6, limitKey: 'workspaces.max' },
      usageLink: true,
    })
    expect(agentsProblem(apiError(402, 'quota_exceeded', { limitKey: 'runners.running.max', limit: 2, used: 2 }))).toMatchObject({ key: 'cloud.agents.quota.running', values: { limit: 2, used: 2 }, usageLink: true })
    expect(agentsProblem(apiError(402, 'quota_exceeded', { limitKey: 'runner.seconds.monthly', limit: 7200, used: 7300, resetsAt: '2027-01-01T00:00:00.000Z' }))).toEqual({ key: 'cloud.agents.quota.runnerTime', usageLink: true })
  })

  test('a quota this build does not know, or one without its number, gets the generic words (never the raw key alone)', () => {
    expect(quotaProblem(apiError(402, 'quota_exceeded', { limitKey: 'storage.bytes', limit: 10 }))).toMatchObject({ key: QUOTA_OTHER_KEY, usageLink: true })
    expect(quotaProblem(apiError(402, 'quota_exceeded', { limitKey: 'workspaces.max' }))).toMatchObject({ key: QUOTA_OTHER_KEY })
    expect(quotaProblem(apiError(402, 'quota_exceeded'))).toEqual({ key: QUOTA_OTHER_KEY, values: { limit: 0, used: 0, limitKey: '' }, usageLink: true })
    expect(quotaProblem(apiError(402, 'quota_exceeded', { limitKey: '__proto__', limit: 1 }))).toMatchObject({ key: QUOTA_OTHER_KEY })
    expect(quotaProblem(apiError(402, 'quota_exceeded', { limitKey: 'toString', limit: 1 }))).toMatchObject({ key: QUOTA_OTHER_KEY })
  })

  test('503 capacity_full (OPS-13) on a start, a wake or a create: cloud.capacity.full, not an unexpected error', () => {
    const full = apiError(503, 'capacity_full', { max: 2, retryAfterSeconds: 60 }, { retryAfterSeconds: 60, requestId: 'req_7' })
    expect(agentsProblem(full, { onWorkspace: true })).toEqual({ key: 'cloud.capacity.full' })
    expect(agentsProblem(full)).toEqual({ key: 'cloud.capacity.full' })
    // another 503 stays unexpected, with its reference
    expect(agentsProblem(apiError(503, 'unavailable', undefined, { requestId: 'req_8' }))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_8' } })
  })

  test('400 confirm_mismatch: the delete dialog words', () => {
    expect(agentsProblem(apiError(400, 'confirm_mismatch'), { onWorkspace: true })).toEqual({ key: 'cloud.workspace.delete.mismatch' })
  })

  test('429: the wait, from Retry-After, else 30 s', () => {
    expect(agentsProblem(apiError(429, 'rate_limited', undefined, { retryAfterSeconds: 12 }))).toEqual({ key: 'web.common.rateLimited', values: { seconds: 12 } })
    expect(agentsProblem(apiError(429, 'rate_limited'))).toEqual({ key: 'web.common.rateLimited', values: { seconds: 30 } })
  })

  test('network and timeout: offline', () => {
    expect(agentsProblem(apiError(0, 'network'))).toEqual({ key: 'cloud.common.offline' })
    expect(agentsProblem(apiError(0, 'timeout'))).toEqual({ key: 'cloud.common.offline' })
  })

  test("the client's own input check (status 0) is unexpected, not offline", () => {
    expect(agentsProblem(apiError(0, 'validation_failed')).key).toBe('web.common.unexpected')
  })

  test('401s are the session’s to show: silent', () => {
    expect(agentsProblem(apiError(401, 'unauthenticated'))).toMatchObject({ silent: true })
    expect(agentsProblem(apiError(401, 'reauth_required'))).toMatchObject({ silent: true })
  })

  test('5xx and anything else: unexpected, with the request id when there is one', () => {
    expect(agentsProblem(apiError(500, 'internal', undefined, { requestId: 'req_1' }))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_1' } })
    expect(agentsProblem(apiError(503, 'unavailable'))).toEqual({ key: 'web.common.unexpected' })
    expect(agentsProblem(new Error('boom'))).toEqual({ key: 'web.common.unexpected' })
    expect(agentsProblem('a string')).toEqual({ key: 'web.common.unexpected' })
    expect(agentsProblem(null)).toEqual({ key: 'web.common.unexpected' })
  })
})
