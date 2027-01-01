/** NXT-1: the form for a person's own account in a connected system. */
import { describe, expect, test } from 'bun:test'
import { OUTSIDE_ACTION_RIGHTS, OutsideActionAccountBody, PlatformApiError, type KnowledgeConnectionKind } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { accountBody, accountProblem, accountProblems, accountStateKey, emptyAccount, rightsOf, takesEmail, withoutToken, type AccountForm } from '../account-model'

const NOW = new Date('2026-12-23T09:00:00.000Z')
const TOKEN = 'made-up-token-of-a-test'
const form = (over: Partial<AccountForm> = {}): AccountForm => ({ ...emptyAccount(), token: TOKEN, ...over })
const KINDS = Object.keys(OUTSIDE_ACTION_RIGHTS) as KnowledgeConnectionKind[]
const refusal = (status: number, code: string, details: unknown) => new PlatformApiError({ status, code, message: 'No', details, requestId: 'x' } as never)

describe('what it asks for', () => {
  test("Atlassian's cloud takes the address too, and nobody else", () => {
    expect(KINDS.filter(takesEmail).sort()).toEqual(['confluence_cloud', 'jira_cloud'])
    expect(accountProblems(form(), 'jira_cloud', NOW).email).toEqual({ key: 'specs.outsideActions.account.emailMissing' })
    expect(accountProblems(form({ email: 'editor@acme.test' }), 'jira_cloud', NOW)).toEqual({})
    for (const kind of KINDS.filter((k) => !takesEmail(k))) expect([kind, accountProblems(form(), kind, NOW)]).toEqual([kind, {}])
  })

  test('without a token, and with a day that is over, nothing is sent', () => {
    expect(accountProblems(form({ token: ' ' }), 'azure_devops', NOW).token).toEqual({ key: 'specs.outsideActions.account.tokenMissing' })
    expect(accountProblems(form({ ends: '2026-12-01' }), 'azure_devops', NOW).ends).toBeDefined()
    expect(accountProblems(form({ ends: '2027-06-01' }), 'azure_devops', NOW)).toEqual({})
  })

  test('the rights that its token needs, except in a Data Center, where it has those of its account', () => {
    for (const kind of KINDS) expect([kind, rightsOf(kind).length > 0]).toEqual([kind, !kind.endsWith('_datacenter')])
    expect(rightsOf('sharepoint' as KnowledgeConnectionKind)).toEqual([])
  })
})

test('what is sent: the address only where it counts, and no spaces around the token', () => {
  expect(OutsideActionAccountBody.parse(accountBody(form({ token: ` ${TOKEN} `, email: ' editor@acme.test ' }), 'jira_cloud'))).toMatchObject({ credential: { token: TOKEN, email: 'editor@acme.test' } })
  expect(accountBody(form({ email: 'editor@acme.test' }), 'azure_devops')).toEqual({ credential: { token: TOKEN }, expiresAt: null })
})

test('after an answer the token is out of the form', () => {
  expect(withoutToken(form({ email: 'editor@acme.test' }))).toEqual({ email: 'editor@acme.test', token: '', ends: '' })
})

test("a token of somebody else's account is refused at its field; a connection that rests says so", () => {
  expect(accountProblem(refusal(409, 'conflict', { reason: 'not_yours' }), 'jira_cloud').fieldProblems).toEqual({ token: { key: 'specs.outsideActions.refused.notYours' } })
  expect(accountProblem(refusal(409, 'conflict', { reason: 'connection_paused' }), 'jira_cloud').key).toBe('specs.outsideActions.reason.connectionPausedAccount')
  for (const key of ['specs.outsideActions.refused.notYours', 'specs.outsideActions.reason.connectionPausedAccount', 'specs.outsideActions.account.tokenMissing', 'specs.outsideActions.account.emailMissing']) expect(en(key)).not.toBe(key)
})

test('each state of an account has words', () => {
  for (const state of ['needed', 'valid', 'ended'] as const) expect(en(accountStateKey({ state }))).not.toMatch(/^specs\./)
})
