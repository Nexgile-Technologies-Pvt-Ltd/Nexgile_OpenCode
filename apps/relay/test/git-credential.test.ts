/** RPO-9 (#983): an answer of a Git server that repeats the relay's credential does not leave the network, however it is written and cut. */
import { describe, expect, test } from 'bun:test'
import { SecretSearch } from '../src/git/credential.ts'
import { GitFailure } from '../src/git/failure.ts'

const TOKEN = 'glpat-Ab+c/d_1234567890=Z'
const bytes = (text: string) => new TextEncoder().encode(text)
/** What comes out when `whole` arrives in pieces of `size`; `found` when the search ended it. */
function passed(whole: Uint8Array, size: number, secrets: string[] = [TOKEN]): { out: string; found: boolean } {
  const search = new SecretSearch(secrets)
  const out: Uint8Array[] = []
  try {
    for (let at = 0; at < whole.byteLength; at += size) out.push(Uint8Array.from(search.pass(whole.subarray(at, at + size))))
    out.push(search.rest())
    return { out: Buffer.concat(out).toString('latin1'), found: false }
  } catch (err) {
    if (!(err instanceof GitFailure)) throw err
    expect([err.word, err.why]).toEqual(['wrong_answer', 'credential_in_answer'])
    return { out: Buffer.concat(out).toString('latin1'), found: true }
  }
}

describe('the credential in an answer', () => {
  const basic = (user: string) => Buffer.from(`${user}:${TOKEN}`).toString('base64')
  test.each<[string, string]>([
    ['as it is', TOKEN],
    ['in an address', encodeURIComponent(TOKEN)],
    ['in base64', Buffer.from(TOKEN).toString('base64')],
    ['in base64 for an address', Buffer.from(TOKEN).toString('base64url')],
    // the user before it moves the letters by one, two or no byte
    ['in the header that Git sends (oauth2)', basic('oauth2')],
    ['in the header that Git sends (a)', basic('a')],
    ['in the header that Git sends (ab)', basic('ab')],
  ])('%s is found, in pieces of any size, and no part of it was passed on', (_, written) => {
    const whole = bytes(`before ${written} after`)
    for (let size = 1; size <= whole.byteLength; size++) {
      const { out, found } = passed(whole, size)
      expect([size, found]).toEqual([size, true])
      // the user before it is no secret
      expect('before '.startsWith(out) || out.length <= 'before '.length + 12).toBe(true)
      expect(out).not.toContain(written.slice(-8))
    }
  })

  test('any other answer comes out as it went in', () => {
    const almost = bytes(`${TOKEN.slice(0, -1)}! ${TOKEN.slice(0, 5)} ${TOKEN.slice(3)} ${'glpat-'.repeat(40)}`)
    for (const size of [1, 2, 3, 7, 16, 64, 1000]) expect(passed(almost, size)).toEqual({ out: Buffer.from(almost).toString('latin1'), found: false })
    const noise = crypto.getRandomValues(new Uint8Array(60_000))
    expect(passed(noise, 4096)).toEqual({ out: Buffer.from(noise).toString('latin1'), found: false })
    expect(passed(new Uint8Array(), 10)).toEqual({ out: '', found: false })
  })

  test('the beginning of it at the very end is passed on once the answer is over', () => {
    expect(passed(bytes(`end ${TOKEN.slice(0, 10)}`), 4)).toEqual({ out: `end ${TOKEN.slice(0, 10)}`, found: false })
  })

  test('a header with it, and a text that is too short to look for', () => {
    expect(() => new SecretSearch([TOKEN]).check(`Basic ${basic('oauth2')}`)).toThrow(GitFailure)
    expect(() => new SecretSearch([TOKEN]).check('application/json')).not.toThrow()
    expect(passed(bytes('abc abc'), 2, ['abc'])).toEqual({ out: 'abc abc', found: false })
  })
})
