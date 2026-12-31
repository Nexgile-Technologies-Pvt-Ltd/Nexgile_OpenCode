/** PRQ-6: what the platform reads of a push before it passes it on, and what a Git server's no means. */
import { describe, expect, test } from 'bun:test'
import { readCommands, refusalOf } from '../host-git.ts'

const NONE = '0'.repeat(40)
const OLD = '1'.repeat(40)
const NEW = '2'.repeat(40)
const line = (text: string) => (Buffer.byteLength(text) + 4).toString(16).padStart(4, '0') + text
const push = (...lines: string[]) => new TextEncoder().encode(`${lines.map(line).join('')}0000PACK…`)

describe('the commands of a push', () => {
  test('are read with what each does, a name that is not ASCII too', () => {
    expect(readCommands(push(`${OLD} ${NEW} refs/heads/main\0 report-status side-band-64k`, `${NONE} ${NEW} refs/heads/büro\n`, `${OLD} ${NONE} refs/tags/v1`))).toEqual({
      commands: [
        { ref: 'refs/heads/main', isNew: false, isGone: false },
        { ref: 'refs/heads/büro', isNew: true, isGone: false },
        { ref: 'refs/tags/v1', isNew: false, isGone: true },
      ],
    })
  })

  test('of a shallow clone and of SHA-256 are read', () => {
    const long = 'a'.repeat(64)
    expect(readCommands(push(`shallow ${OLD}\n`, `${long} ${long} refs/heads/x\0`))).toEqual({ commands: [{ ref: 'refs/heads/x', isNew: false, isGone: false }] })
    expect(readCommands(new TextEncoder().encode('0000'))).toEqual({ commands: [] })
  })

  test('cut off anywhere before their end ask for more, and never give half of them', () => {
    const whole = push(`${OLD} ${NEW} refs/heads/main\0 report-status`, `${OLD} ${NEW} refs/heads/other`)
    const end = whole.length - Buffer.byteLength('PACK…')
    for (let at = 0; at < end; at++) expect(readCommands(whole.slice(0, at))).toBe('more')
    expect(readCommands(whole.slice(0, end))).toMatchObject({ commands: { length: 2 } })
    // a view into a larger buffer, as a stream gives it
    const padded = new Uint8Array(whole.length + 7)
    padded.set(whole, 7)
    expect(readCommands(padded.subarray(7))).toMatchObject({ commands: { length: 2 } })
  })

  test('that say anything else are not passed on', () => {
    expect(readCommands(push(`push-cert\0 report-status`))).toBeNull()
    expect(readCommands(push(`${OLD} ${NEW}refs/heads/main`))).toBeNull()
    expect(readCommands(push(`${OLD} main refs/heads/main`))).toBeNull()
    expect(readCommands(new TextEncoder().encode('0001'))).toBeNull()
    expect(readCommands(new TextEncoder().encode('0004'))).toBeNull()
    expect(readCommands(new TextEncoder().encode('zzzz'))).toBeNull()
    expect(readCommands(new TextEncoder().encode('+0a5'))).toBeNull()
  })
})

test('a refusal says what helps', () => {
  const plain = new Headers()
  expect(refusalOf(401, plain, '')).toBe('ended')
  expect(refusalOf(403, new Headers({ 'x-github-sso': 'required; url=https://github.example/sso' }), '')).toBe('sso')
  expect(refusalOf(403, plain, "remote: The 'acme' organization has enabled or enforced SAML SSO.")).toBe('sso')
  expect(refusalOf(403, plain, 'Write access to repository not granted.')).toBe('rights')
  expect(refusalOf(404, plain, '')).toBe('missing')
  expect([200, 302, 422, 500, 503].map((status) => refusalOf(status, plain, 'SAML SSO'))).toEqual([null, null, null, null, null])
})
