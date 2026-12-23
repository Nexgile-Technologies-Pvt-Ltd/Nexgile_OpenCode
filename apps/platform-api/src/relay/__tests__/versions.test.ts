/** SRC-10 (#913): which versions of the relay are served, and for how long. */
import { describe, expect, test } from 'bun:test'
import { RELAY_VERSION } from '@nexgile/platform-client'
import { resolve } from 'node:path'
import { compareVersions, isServed, RELAY_RELEASES, SERVED_DAYS, standingOf, type RelayRelease } from '../versions.ts'

const RELEASES: RelayRelease[] = [
  { version: '1.0.0', releasedOn: '2026-12-23' },
  { version: '1.1.0', releasedOn: '2027-02-01' },
  { version: '1.10.0', releasedOn: '2027-03-01' },
  { version: '2.0.0', releasedOn: '2027-06-01' },
]
const day = (text: string) => Date.parse(`${text}T00:00:00Z`)

describe('how a version stands', () => {
  test('the newest: nothing is said, and it is served', () => {
    expect(standingOf('2.0.0', RELEASES)).toEqual({ newest: '2.0.0', isOld: false, endsAt: null })
  })
  test('the one before it: it is old, and works on', () => {
    const standing = standingOf('1.10.0', RELEASES)
    expect(standing).toEqual({ newest: '2.0.0', isOld: true, endsAt: null })
    expect(isServed(standing, day('2040-01-01'))).toBe(true)
  })
  test(`two versions back: until ${SERVED_DAYS} days after the release that made it so`, () => {
    const standing = standingOf('1.1.0', RELEASES)
    expect(standing.endsAt).toEqual(new Date(day('2027-06-01') + 90 * 86_400_000))
    expect(isServed(standing, day('2027-08-29'))).toBe(true)
    expect(isServed(standing, day('2027-08-30'))).toBe(false)
  })
  test('older still: from the release that made it two back, not from the newest', () => {
    expect(standingOf('1.0.0', RELEASES)).toEqual({ newest: '2.0.0', isOld: true, endsAt: new Date(day('2027-03-01') + 90 * 86_400_000) })
  })
  test('one that is between two releases, and one that is newer than this service knows', () => {
    expect(standingOf('1.0.5', RELEASES).endsAt).toEqual(new Date(day('2027-03-01') + 90 * 86_400_000))
    expect(standingOf('3.0.0', RELEASES)).toEqual({ newest: '3.0.0', isOld: false, endsAt: null })
    expect(standingOf('1.0.0', [])).toEqual({ newest: '1.0.0', isOld: false, endsAt: null })
  })
})

test('versions are compared by their numbers and not as text', () => {
  expect(['1.10.0', '1.9.9', '10.0.0', '1.9.10', '2.0.0'].toSorted(compareVersions)).toEqual(['1.9.9', '1.9.10', '1.10.0', '2.0.0', '10.0.0'])
})

test('the version of the relay in this repository is the newest release, and the one its package has', async () => {
  expect(RELAY_RELEASES.at(-1)!.version).toBe(RELAY_VERSION)
  expect([...RELAY_RELEASES].toSorted((a, b) => compareVersions(a.version, b.version))).toEqual([...RELAY_RELEASES])
  expect(((await Bun.file(resolve(import.meta.dir, '../../../../relay/package.json')).json()) as { version: string }).version).toBe(RELAY_VERSION)
})
