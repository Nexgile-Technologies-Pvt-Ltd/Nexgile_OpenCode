import { describe, expect, test } from 'bun:test'
import { ReleaseRangeSchema } from '../../schema/index.ts'
import { compareReleases, isInRange, rangeFrom } from '../index.ts'

const VERSIONS = ['0.0.3', '0.0.4', '0.1.0', '0.1.9', '0.2.0', '0.9.9', '1.0.0', '2.9.9', '3.0.0', '3.1.9', '3.2.0', '3.2.7', '3.3.0', '3.10.0', '4.0.0', '4.0.0-draft.1', '3.2.0-draft.1', '3.2.0-draft.10', '10.0.0']
const taken = (range: string) => VERSIONS.filter((version) => isInRange(version, range))

describe('a range of releases', () => {
  test.each([
    ['^3.2', ['3.2.0', '3.2.7', '3.3.0', '3.10.0']],
    ['^3.2.0', ['3.2.0', '3.2.7', '3.3.0', '3.10.0']],
    ['^3.2.1', ['3.2.7', '3.3.0', '3.10.0']],
    ['^3', ['3.0.0', '3.1.9', '3.2.0', '3.2.7', '3.3.0', '3.10.0']],
    ['~3.2', ['3.2.0', '3.2.7']],
    ['~3.2.1', ['3.2.7']],
    ['~3', ['3.0.0', '3.1.9', '3.2.0', '3.2.7', '3.3.0', '3.10.0']],
    ['3.2.0', ['3.2.0']],
    ['3.2.0-draft.1', ['3.2.0-draft.1']],
    // before 1.0 each second number may break what was there, and before 0.1 each third one
    ['^0.1', ['0.1.0', '0.1.9']],
    ['^0.1.5', ['0.1.9']],
    ['^0.0.3', ['0.0.3']],
    ['^0.0', ['0.0.3', '0.0.4']],
    ['^0', ['0.0.3', '0.0.4', '0.1.0', '0.1.9', '0.2.0', '0.9.9']],
    ['~0.1', ['0.1.0', '0.1.9']],
    ['^5', []],
    ['^1.0.0', ['1.0.0']],
  ])('%s takes %p', (range, versions) => {
    expect(ReleaseRangeSchema.safeParse(range).success).toBe(true)
    expect(taken(range)).toEqual(versions)
  })

  test.each(['', '*', 'latest', '3', '3.2', 'v3.2.0', '^3.2.0-draft.1', '>=3.2', '3.x', '^03.2', '~3.2.0.1', ' ^3.2', '^3.2 ', '^3.2 || ^4', '^-1', '3.2.0\n'])('%p is none', (range) => {
    expect(ReleaseRangeSchema.safeParse(range).success).toBe(false)
  })

  test('a word that is no version is in no range but its own', () => {
    expect(isInRange('newest', '^3')).toBe(false)
    expect(isInRange('3.2', '^3')).toBe(false)
    expect(isInRange('newest', 'newest')).toBe(true)
  })

  test('the newest one comes last, whatever the order was, and a draft before its release', () => {
    const right = ['0.0.3', '0.1.0', '3.2.0-draft.1', '3.2.0-draft.2', '3.2.0-draft.10', '3.2.0', '3.2.1', '3.10.0', '10.0.0']
    for (let turn = 0; turn < right.length; turn++) expect([...right.slice(turn), ...right.slice(0, turn)].sort(compareReleases)).toEqual(right)
    expect([...right].reverse().sort(compareReleases)).toEqual(right)
    expect(compareReleases('3.2.0', '3.2.0')).toBe(0)
  })

  test('who chooses a release on a page takes it and what keeps its promises, and of a draft this one alone', () => {
    expect(rangeFrom('3.2.0')).toBe('^3.2.0')
    expect(rangeFrom('3.3.0-draft.4')).toBe('3.3.0-draft.4')
    for (const version of VERSIONS) {
      expect([version, isInRange(version, rangeFrom(version))]).toEqual([version, true])
      expect([version, ReleaseRangeSchema.safeParse(rangeFrom(version)).success]).toEqual([version, true])
    }
  })
})
