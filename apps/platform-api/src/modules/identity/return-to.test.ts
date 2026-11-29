/** PLT-03: `returnTo` never sends a person to another site (open redirects through the sign-in). */
import { describe, expect, test } from 'bun:test'
import { safeReturnTo } from './return-to.ts'

describe('safeReturnTo', () => {
  test('local paths of the web app are kept, with their query and fragment', () => {
    for (const path of ['/', '/o/acme-dev/agents', '/api/v1/me', '/o/acme/specs/42?tab=history#c-3', '/a/b/../c', '/%2F%2Fevil.example', '/o/acme/é']) {
      expect(safeReturnTo(path)).toBe(path)
    }
  })

  test('the four attacks of the acceptance criteria go to /', () => {
    expect(safeReturnTo('//evil.example')).toBe('/')
    expect(safeReturnTo('https://evil.example')).toBe('/')
    expect(safeReturnTo('/\\evil.example')).toBe('/')
    expect(safeReturnTo('javascript:alert(1)')).toBe('/')
  })

  test('other ways browsers turn a path into another site go to /', () => {
    for (const value of [
      '///evil.example',
      '\\\\evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r\n/evil.example',
      '/ /evil.example',
      '/\u0000/evil.example',
      '/ /evil.example',
      '/ ',
      '/\u0085x',
      '/\u007f',
      'http:/evil.example',
      'HTTPS://evil.example',
      ' /o/acme',
      'o/acme',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example/%2e%2e',
      '/\\/evil.example',
      '/x\\y',
    ]) {
      expect(safeReturnTo(value)).toBe('/')
    }
  })

  test('nothing, an empty value and a value over 2,048 characters go to /; 2,048 is kept', () => {
    expect(safeReturnTo(undefined)).toBe('/')
    expect(safeReturnTo(null)).toBe('/')
    expect(safeReturnTo('')).toBe('/')
    const max = `/${'a'.repeat(2047)}`
    expect(max.length).toBe(2048)
    expect(safeReturnTo(max)).toBe(max)
    expect(safeReturnTo(`${max}a`)).toBe('/')
  })
})
