/** QAL-1: who sent a link, for the pages that somebody sees before they sign in. */
import { describe, expect, test } from 'bun:test'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, type Answer } from '../../shell/__tests__/fake-fetch'
import { readSender, senderWords } from '../link-sender'

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_6'
const SENDER = { orgName: 'Rain & Lamps', inviterName: 'Rosa Berg' }

async function read(answer: Answer) {
  const { fetch, requests } = fakeFetch(async () => answer)
  const unauthorized: string[] = []
  const state = await readSender(createWebPlatformClient({ onUnauthorized: (url) => void unauthorized.push(url ?? ''), fetch }), TOKEN)
  return { state, requests, unauthorized }
}

describe('readSender', () => {
  test('sends the token in the body alone, and answers who it was', async () => {
    const { state, requests } = await read({ status: 200, body: SENDER })
    expect(state).toEqual({ status: 'known', sender: SENDER })
    expect(requests.map(({ method, path, body }) => [method, path, body])).toEqual([['POST', '/api/v1/invitations/sender', { token: TOKEN }]])
  })
  test('a link that is used, taken back or too old is gone; anything else is not known, and the page goes on without it', async () => {
    expect((await read(errorAnswer(404, 'not_found'))).state).toEqual({ status: 'gone' })
    for (const answer of [errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '12' }), errorAnswer(400, 'validation_failed'), { status: 200, body: { nonsense: true } }]) {
      expect((await read(answer)).state).toEqual({ status: 'unknown' })
    }
  })
})

test('each link has its words, with and without a name; long names are cut', () => {
  expect((['invite', 'guest', 'step'] as const).map((kind) => senderWords(kind, SENDER))).toEqual([
    { key: 'web.invite.from', values: { name: 'Rosa Berg', org: 'Rain & Lamps' } },
    { key: 'web.guest.invite.from', values: { name: 'Rosa Berg', org: 'Rain & Lamps' } },
    { key: 'web.setupStep.from', values: { name: 'Rosa Berg', org: 'Rain & Lamps' } },
  ])
  expect(senderWords('invite', { ...SENDER, inviterName: null })).toEqual({ key: 'web.invite.fromOrg', values: { org: 'Rain & Lamps' } })
  expect(senderWords('invite', { ...SENDER, inviterName: 'R'.repeat(200) }).values.name!.length).toBeLessThanOrEqual(81)
})

test('the link of the first owner was sent by nobody, whatever else the answer says (CTL-10)', () => {
  expect(senderWords('invite', { orgName: 'Acme Works', inviterName: null, isFirstOwner: true })).toEqual({ key: 'web.invite.first.from', values: { org: 'Acme Works' } })
})
