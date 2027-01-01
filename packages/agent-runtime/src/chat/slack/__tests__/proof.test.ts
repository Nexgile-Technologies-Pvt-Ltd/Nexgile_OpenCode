/** Whether Slack sent an event. The first example is that of Slack's own document. */
import { describe, expect, test } from 'bun:test'
import { DEV_SLACK_APP, slackSignature } from '../../../../../../infra/dev/fake-apps.ts'
import { greets } from '../index.ts'
import { checkEvent, signatureOf } from '../proof.ts'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const SECRET = DEV_SLACK_APP.signingSecret
const NOW = new Date('2027-01-04T09:00:00.000Z')
const event = (body: string, { time = String(NOW.getTime() / 1000), signature = signatureOf(SECRET, time, bytes(body)) }: { time?: string; signature?: string } = {}) => ({ headers: new Headers({ 'x-slack-request-timestamp': time, 'x-slack-signature': signature }), body: bytes(body) })

describe('the signature', () => {
  test('of the example of Slack, and of the made-up Slack', () => {
    // https://docs.slack.dev/authentication/verifying-requests-from-slack
    const body = 'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c'
    expect(signatureOf('8f742231b10e8888abcd99yyyzzz85a5', '1531420618', bytes(body))).toBe('v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503')
    expect(signatureOf(SECRET, '1', bytes('ä'))).toBe(slackSignature(SECRET, '1', 'ä'))
  })

  test('right, and wrong in every part', () => {
    expect(checkEvent(event('{}'), SECRET, NOW)).toBe('right')
    expect(checkEvent(event('{}'), `${SECRET}x`, NOW)).toBe('wrong')
    expect(checkEvent({ ...event('{}'), body: bytes('{ }') }, SECRET, NOW)).toBe('wrong')
    for (const signature of ['', 'v0=', 'v1=0', signatureOf(SECRET, '1', bytes('{}')), `${signatureOf(SECRET, String(NOW.getTime() / 1000), bytes('{}'))}0`]) expect(checkEvent(event('{}', { signature }), SECRET, NOW)).toBe('wrong')
    expect(checkEvent({ headers: new Headers(), body: bytes('{}') }, SECRET, NOW)).toBe('wrong')
    for (const time of ['', 'now', '1e9', '-1', ' 1', '99999999999999']) expect([time, checkEvent(event('{}', { time }), SECRET, NOW)]).toEqual([time, 'wrong'])
  })

  test('five minutes in both directions, and not a second more', () => {
    const at = (s: number) => checkEvent(event('{}', { time: String(NOW.getTime() / 1000 + s) }), SECRET, NOW)
    expect([at(-301), at(-300), at(300), at(301)]).toEqual(['old', 'right', 'right', 'old'])
  })
})

test('the question that Slack asks an address before it knows it is answered with its own word, and with nothing that could be a page', () => {
  const ask = (body: string) => greets({ headers: new Headers(), body: bytes(body) })
  expect(ask('{"token":"x","challenge":"3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P","type":"url_verification"}')).toBe('3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P')
  for (const body of ['', '[]', '{', '{"type":"url_verification"}', '{"type":"url_verification","challenge":""}', '{"type":"url_verification","challenge":7}', '{"type":"url_verification","challenge":"<script>"}', `{"type":"url_verification","challenge":"${'a'.repeat(501)}"}`, `{"type":"url_verification","challenge":"a"}${' '.repeat(10_001)}`, '{"type":"event_callback","challenge":"abc"}']) expect([body.slice(0, 60), ask(body)]).toEqual([body.slice(0, 60), null])
})
