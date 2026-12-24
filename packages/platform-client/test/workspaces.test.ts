/** The parts of a workspace's settings and secrets that people type (PLT-07, PLT-09). */
import { describe, expect, test } from 'bun:test'
import { PutSecretBody } from '../src/schemas/secrets.ts'
import { TimeZone } from '../src/schemas/workspaces.ts'

describe('TimeZone', () => {
  test('is kept in the spelling of the time zone database, which a workspace\'s commands need', () => {
    expect(TimeZone.parse('europe/berlin')).toBe('Europe/Berlin')
    expect(TimeZone.parse('AMERICA/NEW_YORK')).toBe('America/New_York')
    expect(TimeZone.parse('utc')).toBe('UTC')
  })

  test('a name spelled as it should be stays as it is, an older one too', () => {
    for (const zone of ['Europe/Berlin', 'Asia/Kolkata', 'Asia/Calcutta', 'US/Pacific', 'UTC']) expect(TimeZone.parse(zone)).toBe(zone)
  })

  test('refuses what is no zone', () => {
    for (const zone of ['', 'Mars/Phobos', '+05:00', 'x'.repeat(65)]) expect(TimeZone.safeParse(zone).success).toBe(false)
  })
})

describe('PutSecretBody', () => {
  test('refuses a NUL character, with which no command could start; lines, quotes and emoji are fine', () => {
    expect(PutSecretBody.safeParse({ kind: 'env', value: 'a\0b' }).error?.issues[0]?.message).toBe('must not contain a NUL character')
    expect(PutSecretBody.safeParse({ kind: 'env', value: 'a\nb "c" $(d) \u{1F680}' }).success).toBe(true)
  })
})
