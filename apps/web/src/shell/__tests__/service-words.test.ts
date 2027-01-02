/**
 * A refusal that says nothing of what was asked, only of the service: its disk is full, its database can only be read, it is busy or starts again. Each part of
 * the app says that, and not "check your connection", "the Git host does not answer" or "something went wrong", with which nobody knows what to do.
 */
import { describe, expect, test } from 'bun:test'
import { gitAccountsProblem } from '../../account/git-account-links'
import { grantsProblem } from '../../account/oauth-grants'
import { tokenProblem } from '../../account/tokens/token-form'
import { agentsProblem } from '../../cloud/agents/agents-errors'
import { attackRefusal } from '../../cloud/attack-tests/parts'
import { dataProblem } from '../../cloud/data/words'
import { incidentProblem } from '../../cloud/incidents/problems'
import { shareProblem } from '../../cloud/previews/share-model'
import { publishProblem } from '../../cloud/published/published-model'
import { pullRequestRefusal } from '../../cloud/pull-requests/problems'
import { reviewProblem } from '../../cloud/review/review-words'
import { searchRefusal } from '../../cloud/searches/problems'
import { securityProblem } from '../../cloud/security/problems'
import { wikiRefusal } from '../../cloud/wiki/problems'
import { CONSENT_PROBLEM_KEYS, consentProblem, DEVICE_PROBLEM_KEYS, deviceProblem, problemWords } from '../../oauth/consent'
import { createOrgProblem } from '../../pages/create-org'
import { unexpected as firstRunProblem } from '../../pages/first-run/first-run'
import { acceptProblem, lookupProblem } from '../../pages/invite'
import { personalSpaceProblem } from '../../pages/personal-space'
import { waitlistProblem } from '../../pages/waitlist'
import { exportProblem } from '../../privacy/privacy-errors'
import { settingsProblem } from '../../settings/settings-errors'
import { agentProblem } from '../../specs/agent/model'
import { evidenceProblem } from '../../specs/connections/evidence'
import { specsProblem } from '../../specs/specs-errors'
import { isUnanswered, studioProblem } from '../../studio/studio-errors'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { busyWords, lastWords } from '../errors'

/** As the client hands on what the server sent. */
const refused = (status: number, code: string, reason?: string, requestId?: string) => ({ status, code, message: 'English for a developer', ...(reason && { details: { reason } }), ...(requestId && { requestId }) })

const PARTS: Record<string, (error: unknown) => { key?: string } | null> = {
  studio: studioProblem, specs: specsProblem, agent: agentProblem, evidence: evidenceProblem,
  settings: settingsProblem, accounts: gitAccountsProblem, grants: grantsProblem, token: tokenProblem, organisation: createOrgProblem, space: personalSpaceProblem, start: firstRunProblem, export: (error) => exportProblem(error, 'start'),
  cowork: agentsProblem, share: shareProblem, publish: publishProblem, review: reviewProblem, databases: dataProblem, incidents: incidentProblem, requests: pullRequestRefusal, searches: searchRefusal, findings: securityProblem, wiki: wikiRefusal, attacks: attackRefusal,
}

describe.each(Object.entries(PARTS))('%s', (_part, problemOf) => {
  test('says that the service changes nothing now, or has no room', () => {
    expect(problemOf(refused(503, 'unavailable', 'no_changes', 'req-1'))).toMatchObject({ key: 'web.common.noChanges' })
    expect(problemOf(refused(503, 'unavailable', 'disk_full', 'req-1'))).toMatchObject({ key: 'web.common.noRoom' })
  })

  test('sends nobody to their own network when the service answered', () => {
    expect(problemOf(refused(503, 'unavailable', undefined, 'req-1'))?.key).not.toBe('cloud.common.offline')
  })

  test.each(['network', 'timeout'])('never says that something went wrong here when nobody answered: %s', (code) => {
    expect(problemOf(refused(0, code))?.key ?? '').not.toMatch(/^web\.common\.unexpected/)
  })
})

test('a form that somebody fills in before they are signed in says it too', () => {
  for (const problemOf of [lookupProblem, acceptProblem, waitlistProblem, consentProblem, deviceProblem]) {
    for (const code of ['network', 'timeout']) expect(problemOf(refused(0, code))).toEqual({ kind: 'unexpected', words: { key: 'cloud.common.offline' } })
    expect(problemOf(refused(503, 'unavailable', 'no_changes', 'req-1'))).toMatchObject({ words: { key: 'web.common.noChanges' } })
  }
  expect(problemWords(CONSENT_PROBLEM_KEYS, consentProblem(refused(0, 'network')))).toEqual({ key: 'cloud.common.offline' })
  expect(problemWords(DEVICE_PROBLEM_KEYS, deviceProblem(refused(500, 'internal', undefined, 'req-1')))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req-1' } })
  expect(problemWords(CONSENT_PROBLEM_KEYS, { kind: 'rateLimited', seconds: 7 })).toEqual({ key: 'web.oauth.consent.rateLimited', values: { seconds: 7 } })
})

test('what is left has the id that support asks for, and a reason that is none of the service stays one that nobody expected', () => {
  expect(busyWords(refused(503, 'unavailable', undefined, 'req-1'))).toEqual({ key: 'cloud.errors.unavailable' })
  expect(busyWords(refused(500, 'internal', undefined, 'req-1'))).toBeNull()
  expect(lastWords(refused(503, 'unavailable', 'host_away', 'req-1'))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req-1' } })
  // another thing is full: a workspace, which has words of its own
  expect(lastWords(refused(409, 'conflict', 'disk_full', 'req-1'))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req-1' } })
  for (const code of ['network', 'timeout']) expect(lastWords(refused(0, code))).toEqual({ key: 'cloud.common.offline' })
  expect(lastWords(new Error('x'))).toEqual({ key: 'web.common.unexpected' })
  // what may change while a page is open needs no id for support
  expect(lastWords(refused(429, 'rate_limited', undefined, 'req-1'))).toEqual({ key: 'web.common.rateLimited', values: { seconds: 30 } })
  expect(lastWords(refused(403, 'feature_disabled', undefined, 'req-1'))).toEqual({ key: 'web.flags.disabled' })
  for (const key of ['web.common.noChanges', 'web.common.noRoom'] as const) expect(en[key]).toContain('You can still read everything.')
})

describe('an answer that a page of before an update cannot read', () => {
  const unread = (method: string) => ({ status: 200, code: 'invalid_response', method, message: 'English for a developer' })
  test.each(Object.keys(PARTS))('%s says that it was done, so that nobody does it again, and what helps', (part) => {
    expect(PARTS[part]!(unread('POST'))?.key).toBe('web.common.unexpectedAnswerDone')
    expect(PARTS[part]!(unread('GET'))?.key).toBe('web.common.unexpectedAnswer')
  })

  test('counts in Studio as one that got lost: the page looks whether it was done', () => {
    expect([isUnanswered(unread('PUT')), isUnanswered(unread('GET')), isUnanswered({ ...unread('PUT'), status: 500 })]).toEqual([true, false, false])
  })
})
