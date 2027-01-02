/**
 * SPC-16 step 6a: the sentence of every error code SPC-01 lists, and of the platform's own failures. The page shows
 * the code's sentence (never the server's English `message`), with Retry where a retry can work.
 */
import { describe, expect, test } from 'bun:test'
import { ERROR_CODES } from '@nexgile/platform-client'
import { WorkItemTitle } from '@nexgile/platform-client/schemas/specs-work-items'
import { CreateWorkItemPhaseBody } from '@nexgile/platform-client/schemas/specs-views'
import { specsProblem, SPECS_CODE_KEYS } from '../specs-errors'
import { en } from './fixtures'

const error = (status: number, code: string, extra: Record<string, unknown> = {}) => ({ status, code, message: `${code} in English`, requestId: 'req_1', ...extra })

describe('specsProblem', () => {
  test.each([
    ['key_taken', 409, 'specs.project.errors.keyTaken', 'key'],
    ['key_locked', 409, 'specs.project.errors.keyLocked', 'key'],
    ['invalid_key', 422, 'specs.project.errors.invalidKey', 'key'],
    ['key_reserved', 422, 'specs.project.errors.keyReserved', 'key'],
    ['invalid_name', 422, 'specs.project.errors.invalidName', 'name'],
    ['last_owner', 409, 'specs.project.errors.lastOwner', undefined],
    ['not_org_member', 422, 'specs.project.errors.notOrgMember', undefined],
    ['limit_reached', 422, 'specs.project.errors.limitReached', undefined],
  ])('%s: its sentence, under its field', (code, status, key, field) => {
    const problem = specsProblem(error(status, code))
    expect(problem.key).toBe(key)
    expect(problem.field).toBe(field as 'key' | 'name' | undefined)
    expect(problem.retryable).toBeUndefined()
  })

  test('letters that the app uses itself: what for, where the page knows it', () => {
    expect(specsProblem(error(422, 'key_reserved', { details: { key: 'CR', means: 'change_request' } }))).toEqual({ key: 'specs.project.errors.keyOfChangeRequests', values: { key: 'CR' }, field: 'key' })
    expect(specsProblem(error(422, 'key_reserved', { details: { key: 'NEW', means: 'something_later' } }))).toEqual({ key: 'specs.project.errors.keyReserved', field: 'key' })
  })

  test('a name over the limit is said to be too long, at the name, not to be one thing too many', () => {
    expect(specsProblem(error(422, 'limit_reached', { details: { limit: 'title_chars', max: 200 } }))).toEqual({ key: 'specs.project.newSpec.nameTooLong', values: { max: 200 }, field: 'name' })
  })

  test('a refusal that the page has no words for says why, and not that something went wrong', () => {
    // JSY-5: a file that proves an entry of a document's history is not deleted
    expect(specsProblem(error(409, 'file_is_proof', { details: { entries: 1 } }))).toEqual({ key: 'specs.pastVersions.errors.fileIsProof' })
    for (const [code, { status, i18nKey }] of Object.entries(ERROR_CODES)) {
      const { key, values } = specsProblem(error(status, code))
      if (i18nKey.startsWith('specs.') && status !== 403 && status !== 404 && !en(i18nKey).includes('{{')) expect([code, key.startsWith('specs.project.errors.unexpected')]).toEqual([code, false])
      // no sentence waits for a value that nobody gives
      expect([code, [...en(key).matchAll(/\{\{(\w+)\}\}/g)].filter(([, name]) => !Object.hasOwn(values ?? {}, name!)).length]).toEqual([code, 0])
    }
  })

  test('every SPC-01 code has the key ERROR_CODES names, and an English sentence', () => {
    for (const [code, key] of Object.entries(SPECS_CODE_KEYS)) {
      expect((ERROR_CODES as Record<string, { i18nKey: string }>)[code]?.i18nKey).toBe(key)
      expect(en(key)).not.toBe(key)
    }
  })

  test('the last owner: "A project needs at least one owner."', () => {
    expect(en(specsProblem(error(409, 'last_owner')).key).startsWith('A project needs at least one owner.')).toBe(true)
  })

  test('forbidden (403) and not_found (404): read the project again, or it is gone', () => {
    expect(specsProblem(error(403, 'forbidden'))).toEqual({ key: 'specs.project.errors.forbidden', notAllowed: true })
    expect(specsProblem(error(404, 'not_found'))).toEqual({ key: 'specs.project.errors.notFound', gone: true })
  })

  test('SRC-6.3: a copied file whose source did not say in time who may open it: the source is named, and it can be tried again', () => {
    const problem = specsProblem(error(503, 'unavailable', { details: { reason: 'readers_not_checked', source: 'Rules of the clinic' } }))
    expect(problem).toEqual({ key: 'specs.knowledge.readers.notChecked', values: { source: 'Rules of the clinic' }, retryable: true })
    expect(en(problem.key, problem.values)).toBe('Rules of the clinic did not answer just now, so we could not check whether you may still open this. Try again in a moment.')
    expect(specsProblem(error(503, 'unavailable', { details: { reason: 'readers_not_checked', source: null } }))).toEqual({ key: 'specs.knowledge.readers.notCheckedAny', retryable: true })
  })

  test('503 unavailable, 429, offline and timeouts can be retried', () => {
    expect(specsProblem(error(503, 'unavailable'))).toEqual({ key: 'specs.project.errors.unavailable', retryable: true })
    expect(specsProblem({ status: 503 })).toEqual({ key: 'specs.project.errors.unavailable', retryable: true })
    expect(specsProblem(error(429, 'rate_limited', { retryAfterSeconds: 12.2 }))).toEqual({ key: 'specs.project.errors.rateLimited', values: { seconds: 13 }, retryable: true })
    expect(specsProblem({ code: 'network' })).toEqual({ key: 'specs.project.errors.offline', retryable: true })
    expect(specsProblem({ code: 'timeout' })).toEqual({ key: 'specs.project.errors.offline', retryable: true })
    expect(en('specs.project.errors.unavailable')).toBe('Specs are not available right now. Try again in a moment.')
  })

  test('a name whose file a system design document has: the sentence names that kind, under the name', () => {
    expect(specsProblem(error(409, 'name_taken', { details: { name: 'tech' } }))).toEqual({ key: 'specs.productDocs.errors.nameTaken', field: 'name' })
    expect(specsProblem(error(409, 'name_taken', { details: { name: 'design-overview', by: 'system_design' } }))).toEqual({ key: 'specs.productDocs.errors.nameOfDesign', field: 'name' })
    expect(en('specs.productDocs.errors.nameOfDesign')).toBe('A system design document of this project is exported to this file. Choose another name.')
  })

  test('a refusal with a reason that no page has words for is never "Something went wrong"', () => {
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'phase_name_taken' } }))).toEqual({ key: 'specs.views.phases.nameTaken' })
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'a_new_reason' } }))).toEqual({ key: 'specs.project.errors.conflict' })
  })

  test('conflicts: a spec name taken (with the suggested name), a repository already connected', () => {
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'slug_taken', suggestedSlug: 'dark-mode-toggle-2' } }))).toEqual({ key: 'specs.project.errors.specNameTaken', field: 'name', suggestedSlug: 'dark-mode-toggle-2' })
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'repository_connected' } }))).toEqual({ key: 'specs.project.errors.repositoryConnected' })
  })

  test('validation: the key or the name field, else the text in general', () => {
    expect(specsProblem(error(400, 'validation_failed', { details: [{ path: 'body.key', message: 'x' }] }))).toEqual({ key: 'specs.project.errors.invalidKey', field: 'key' })
    expect(specsProblem(error(400, 'validation_failed', { details: [{ path: 'body.name', message: 'x' }] }))).toEqual({ key: 'specs.project.errors.invalidText', field: 'name' })
    expect(specsProblem(error(400, 'validation_failed', { details: [{ path: 'body.description', message: 'x' }] }))).toEqual({ key: 'specs.project.errors.invalidText' })
    // `?release=01a2aa95-2cc6` in the address of the Scope board: nobody typed a text
    expect(specsProblem(error(400, 'validation_failed', { details: [{ path: 'query.releaseId', message: 'Invalid UUID' }] }))).toEqual({ key: 'specs.project.errors.notFound', gone: true })
  })

  // the schemas themselves, so that other words of theirs (or of zod) fail here and not on the screen
  test('validation: a text over its limit is said to be too long, with the limit', () => {
    const refused = (path: string, result: { success: boolean; error?: { issues: Array<{ message: string }> } }) => error(0, 'validation_failed', { details: result.error!.issues.map(i => ({ path, message: i.message })) })
    expect(specsProblem(refused('name', CreateWorkItemPhaseBody.safeParse({ name: 'x'.repeat(101) })))).toEqual({ key: 'specs.project.errors.tooLong', values: { max: 100 }, field: 'name' })
    expect(specsProblem(refused('body.title', WorkItemTitle.safeParse('y'.repeat(301))))).toEqual({ key: 'specs.project.errors.tooLong', values: { max: 300 } })
    expect(specsProblem(refused('body.title', WorkItemTitle.safeParse('y'.repeat(5000))))).toEqual({ key: 'specs.project.errors.tooLong', values: { max: 300 } })
    expect(specsProblem(refused('body.title', WorkItemTitle.safeParse('a\u0007b')))).toEqual({ key: 'specs.project.errors.invalidText' })
  })

  test('a 401 or a suspension is the session\'s: nothing shown', () => {
    expect(specsProblem(error(401, 'unauthenticated')).silent).toBe(true)
    expect(specsProblem(error(403, 'org_suspended')).silent).toBe(true)
  })

  test('the flag off, and anything else (with the request id when there is one)', () => {
    expect(specsProblem(error(403, 'feature_disabled'))).toEqual({ key: 'specs.project.errors.disabled' })
    expect(specsProblem(error(403, 'feature_disabled', { details: { flag: 'specs.enabled' } }))).toEqual({ key: 'specs.project.errors.disabled' })
    expect(specsProblem(error(403, 'feature_disabled', { details: { flag: 'specs.urgent_fixes' } }))).toEqual({ key: 'web.flags.disabled' })
    expect(specsProblem(error(500, 'internal'))).toEqual({ key: 'specs.project.errors.unexpectedWithId', values: { requestId: 'req_1' }, retryable: true })
    expect(specsProblem(new Error('boom'))).toEqual({ key: 'specs.project.errors.unexpected', retryable: true })
    expect(specsProblem(error(418, 'teapot', { requestId: '' }))).toEqual({ key: 'specs.project.errors.unexpected', retryable: false })
  })

  // #1327: a refused sign-in of a Git connection read "Someone changed something here at the same time"
  test('a Git host that refuses or does not answer is named, on every page', () => {
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'azure_devops_access_unavailable', cause: 'token_refused' } }))).toEqual({ key: 'specs.repo.errors.azureDevOpsAccessUnavailable' })
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'repository_removed', provider: 'gitlab' } }))).toEqual({ key: 'specs.repo.errors.repositoryRemovedGitLab' })
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'installation_suspended' } }))).toEqual({ key: 'specs.repo.errors.installationSuspended' })
    expect(specsProblem(error(503, 'unavailable', { details: { reason: 'github_unavailable' } }))).toEqual({ key: 'specs.repo.errors.githubUnavailable', retryable: true })
    expect(specsProblem(error(503, 'unavailable', { details: { reason: 'relay_unavailable' } }))).toEqual({ key: 'specs.repo.errors.relayUnavailable', retryable: true })
    // what is not the host's stays as it was
    expect(specsProblem(error(409, 'conflict', { details: { reason: 'something_new' } }))).toEqual({ key: 'specs.project.errors.conflict' })
    expect(specsProblem(error(503, 'unavailable'))).toEqual({ key: 'specs.project.errors.unavailable', retryable: true })
  })

  test('the English message of the server is never the sentence', () => {
    for (const status of [400, 403, 404, 409, 422, 429, 500, 503]) {
      const problem = specsProblem(error(status, 'whatever'))
      expect(en(problem.key, problem.values)).not.toContain('in English')
    }
  })
})
