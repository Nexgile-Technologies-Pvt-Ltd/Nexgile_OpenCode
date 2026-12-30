import { describe, expect, test } from 'bun:test'
import { fits, knownTo, LIBRARY_RELEASES, librariesFor, libraryFor, libraryLines, type LibraryRelease } from '../index.ts'

/** As it is drawn for the page "For programs". */
const RELEASES: readonly LibraryRelease[] = [{ version: '1.8.0' }, { version: '1.7.2' }, { version: '1.7.0' }, { version: '1.6.1', wrong: 'It loses the key when it tries again.' }]

describe('a library goes with the Runtime of its number, the one before and the one after', () => {
  for (const [library, runtime, does] of [
    ['1.8.0', '1.8.0', true], ['1.8.3', '1.8.0', true], ['1.8.0', '1.7.9', true], ['1.8.0', '1.9.0', true], ['1.8.0', '1.9.0-rc.1', true],
    ['1.8.0', '1.6.9', false], ['1.8.0', '1.10.0', false], ['1.8.0', '2.8.0', false], ['1.8.0', 'dev', false], ['', '1.8.0', false],
  ] as const) test(`${library || 'nothing'} and ${runtime}: ${does}`, () => expect(fits(library, runtime)).toBe(does))
})

test('the table has each line of versions once, and each version that is marked as wrong', () => {
  expect(libraryLines(RELEASES)).toEqual([
    { library: '1.8', runtimes: ['1.7', '1.9'], state: 'newest' },
    { library: '1.7', runtimes: ['1.6', '1.8'], state: 'supported' },
    { library: '1.6.1', runtimes: null, state: 'wrong', why: 'It loses the key when it tries again.' },
  ])
  // 1.10 is newer than 1.9, in whichever order they were written down
  expect(libraryLines([{ version: '1.9.4' }, { version: '1.10.0' }, { version: '1.0.0' }]).map(({ library, runtimes, state }) => [library, runtimes, state])).toEqual([
    ['1.10', ['1.9', '1.11'], 'newest'], ['1.9', ['1.8', '1.10'], 'supported'], ['1.0', ['1.0', '1.1'], 'supported'],
  ])
  // the newest is wrong: the one before is the newest to take
  expect(libraryLines([{ version: '1.8.0', wrong: 'It is wrong.' }, { version: '1.7.0' }]).map(({ library, state }) => [library, state])).toEqual([['1.8.0', 'wrong'], ['1.7', 'newest']])
})

describe('the version to install', () => {
  test('is the newest good one that goes with the Runtime', () => {
    expect(libraryFor('1.8.0', RELEASES)).toBe('1.8.0')
    expect(libraryFor('1.6.0', RELEASES)).toBe('1.7.2')
    expect(libraryFor('1.9.0-rc.1', RELEASES)).toBe('1.8.0')
    expect(libraryFor(null, RELEASES)).toBe('1.8.0')
    expect(libraryFor('1.8.0', [{ version: '1.8.0', wrong: 'It is wrong.' }, { version: '1.7.0' }])).toBe('1.7.0')
  })

  test('is none when none goes with it, and when none is at the registries', () => {
    expect(libraryFor('1.4.0', RELEASES)).toBeNull()
    expect(libraryFor('1.8.0', [])).toBeNull()
    expect(libraryFor(null, [{ version: '1.8.0', wrong: 'It is wrong.' }])).toBeNull()
  })
})

describe('a Runtime', () => {
  test('knows that the libraries of its own release are there, which its list cannot say yet', () => {
    expect(knownTo('1.9.0', RELEASES).map(({ version }) => version)).toEqual(['1.9.0', '1.8.0', '1.7.2', '1.7.0', '1.6.1'])
    expect(librariesFor('1.9.0', RELEASES)).toMatchObject({ runtime: '1.9', version: '1.9.0', isAtRegistries: true, lines: [{ library: '1.9', state: 'newest' }, { library: '1.8', state: 'supported' }, { library: '1.7' }, { library: '1.6.1' }] })
    // a repair of an older line, built from an older list
    expect(librariesFor('1.7.3', [{ version: '1.7.2' }, { version: '1.7.0' }])).toMatchObject({ version: '1.7.3', lines: [{ library: '1.7', state: 'newest' }] })
  })

  test('says nothing of its own release when that is a preview, older than the first of the list, marked as wrong, or when the list is empty', () => {
    expect(knownTo('1.9.0-rc.1', RELEASES)).toHaveLength(4)
    expect(knownTo('1.5.0', RELEASES)).toHaveLength(4)
    expect(knownTo('1.6.1', RELEASES).find(({ version }) => version === '1.6.1')!.wrong).toBe('It loses the key when it tries again.')
    expect(librariesFor('1.9.0', [])).toEqual({ runtime: '1.9', version: null, isAtRegistries: false, lines: [] })
  })

  test('that no release has made gets the newest', () => {
    for (const runtime of ['0.0.0', '0.0.0-dev', 'dev', null]) expect(librariesFor(runtime, RELEASES)).toEqual({ runtime: null, version: '1.8.0', isAtRegistries: true, lines: libraryLines(RELEASES) })
  })
})

test('our own list has versions that a registry takes, each once, the newest first', () => {
  const versions = LIBRARY_RELEASES.map(({ version }) => version)
  expect(versions.filter((version) => !/^\d+\.\d+\.\d+$/.test(version))).toEqual([])
  expect(new Set(versions).size).toBe(versions.length)
  expect(librariesFor(null).lines.length).toBeLessThanOrEqual(versions.length)
})
