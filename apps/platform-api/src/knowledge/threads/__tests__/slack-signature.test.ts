/** SRC-13 (#916): that a message is from Slack (https://docs.slack.dev/authentication/verifying-requests-from-slack). */
import { expect, test } from 'bun:test'
import { headerProblem, isSignedWith, slackSignature } from '../slack/signature.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
/** The example of Slack's page. */
const SECRET = '8f742231b10e8888abcd99yyyzzz85a5' // gitleaks:allow: a test value, not a secret (OPS-05)
const TIME = '1531420618'
const BODY = 'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c'
const SIGNATURE = 'v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503'

test("Slack's own example", () => {
  expect(slackSignature(SECRET, TIME, bytes(BODY))).toBe(SIGNATURE)
  expect(isSignedWith(SECRET, TIME, SIGNATURE, bytes(BODY))).toBe(true)
  expect(isSignedWith(SECRET, TIME, SIGNATURE.toUpperCase().replace('V0', 'v0'), bytes(BODY))).toBe(true)
})

test('another secret, another time, another letter: not from Slack', () => {
  expect(isSignedWith(`${SECRET}0`, TIME, SIGNATURE, bytes(BODY))).toBe(false)
  expect(isSignedWith(SECRET, '1531420619', SIGNATURE, bytes(BODY))).toBe(false)
  expect(isSignedWith(SECRET, TIME, SIGNATURE, bytes(`${BODY} `))).toBe(false)
  expect(isSignedWith(SECRET, TIME, SIGNATURE.slice(0, -1), bytes(BODY))).toBe(false)
})

test('the headers without a secret', () => {
  const now = Number(TIME) * 1000
  for (const [time, signature, at, problem] of [
    [TIME, SIGNATURE, now, null],
    [TIME, SIGNATURE, now + 300_000, null],
    [TIME, SIGNATURE, now + 301_000, 'too_old'],
    [TIME, SIGNATURE, now - 301_000, 'too_old'],
    [null, SIGNATURE, now, 'missing'],
    [TIME, null, now, 'missing'],
    ['', SIGNATURE, now, 'missing'],
    ['now', SIGNATURE, now, 'malformed'],
    [TIME, SIGNATURE.replace('v0', 'v1'), now, 'malformed'],
    [TIME, 'v0=abc', now, 'malformed'],
  ] as const) expect([time, signature, at, headerProblem(time, signature, at)]).toEqual([time, signature, at, problem])
})
