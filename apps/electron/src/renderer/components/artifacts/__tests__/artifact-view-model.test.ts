import { describe, expect, it } from 'bun:test'
import {
  artifactSourceLanguage,
  readableIpcError,
  ARTIFACT_VIEW_MAX_BYTES,
  artifactContentState,
  artifactFileName,
  artifactTime,
  followedVersion,
  formatArtifactBytes,
  newerVersionBanner,
  stepVersion,
} from '../artifact-view-model'
import { applyArtifactChange } from '../../../hooks/useArtifacts'
import type { ArtifactConfig } from '@nexgile/core/types'

const v = (n: number, sizeBytes = 10) => ({ n, sizeBytes })

describe('artifact viewer states (ART-16 #249)', () => {
  it('deleted wins, then not found, then loading', () => {
    expect(artifactContentState({ deleted: true, found: true, version: v(1), read: 'loaded', hasRenderer: true }).kind).toBe('deleted')
    expect(artifactContentState({ deleted: false, found: false, version: null, read: null, hasRenderer: true }).kind).toBe('not-found')
    expect(artifactContentState({ deleted: false, found: null, version: null, read: null, hasRenderer: true }).kind).toBe('loading')
  })

  it('a version over 5 MB is too large to show, even with a renderer', () => {
    const state = artifactContentState({ deleted: false, found: true, version: v(2, ARTIFACT_VIEW_MAX_BYTES + 1), read: null, hasRenderer: true })
    expect(state).toEqual({ kind: 'too-large', version: 2, sizeBytes: ARTIFACT_VIEW_MAX_BYTES + 1 })
    expect(artifactContentState({ deleted: false, found: true, version: v(2, ARTIFACT_VIEW_MAX_BYTES), read: 'loaded', hasRenderer: true }).kind).toBe('ready')
  })

  it('a missing version file is unreadable; an unknown type shows its state; otherwise ready', () => {
    expect(artifactContentState({ deleted: false, found: true, version: v(3), read: 'unreadable', hasRenderer: true })).toEqual({ kind: 'unreadable', version: 3 })
    expect(artifactContentState({ deleted: false, found: true, type: 'whiteboard', version: v(1), read: 'loaded', hasRenderer: false })).toEqual({ kind: 'unknown-type', type: 'whiteboard' })
    expect(artifactContentState({ deleted: false, found: true, version: v(1), read: null, hasRenderer: true }).kind).toBe('loading')
    expect(artifactContentState({ deleted: false, found: true, version: v(1), read: 'loaded', hasRenderer: true }).kind).toBe('ready')
  })

  it('the banner shows only when the person chose an older version', () => {
    expect(newerVersionBanner(null, 4)).toBeNull()
    expect(newerVersionBanner(1, 2)).toBe(2)
    expect(newerVersionBanner(2, 2)).toBeNull()
  })

  it('arrows clamp to 1..current, and choosing the latest follows the latest again', () => {
    expect(stepVersion(1, -1, 3)).toBe(1)
    expect(stepVersion(3, 1, 3)).toBe(3)
    expect(stepVersion(2, 1, 3)).toBe(3)
    expect(followedVersion(3, 3)).toBeNull()
    expect(followedVersion(2, 3)).toBe(2)
  })

  it('file names are safe on every OS', () => {
    expect(artifactFileName('Launch plan', 'md')).toBe('Launch plan.md')
    expect(artifactFileName('a/b\\c:d*e?"f<g>h|i', 'html')).toBe('a b c d e f g h i.html')
    expect(artifactFileName('   ', 'txt')).toBe('artifact.txt')
  })

  it('sizes and times', () => {
    expect(formatArtifactBytes(820)).toBe('820 B')
    expect(formatArtifactBytes(14 * 1024)).toBe('14 KB')
    expect(formatArtifactBytes(5.2 * 1024 * 1024)).toBe('5.2 MB')
    expect(artifactTime('2026-11-19T10:00:00.000Z')).toBe(Date.parse('2026-11-19T10:00:00.000Z'))
    expect(artifactTime(5)).toBe(5)
    expect(artifactTime('not a date')).toBe(0)
  })
})

describe('the artifacts list follows the artifacts:changed push', () => {
  const a = (id: string, name = id) => ({ id, name }) as ArtifactConfig
  it('replaces in place, adds new ones first, removes deleted, and re-reads when the event carries no record', () => {
    const list = [a('one'), a('two')]
    expect(applyArtifactChange(list, { id: 'two', version: 2, change: 'renamed', artifact: a('two', 'Renamed') })?.map(x => x.name)).toEqual(['one', 'Renamed'])
    expect(applyArtifactChange(list, { id: 'three', version: 1, change: 'created', artifact: a('three') })?.map(x => x.id)).toEqual(['three', 'one', 'two'])
    expect(applyArtifactChange(list, { id: 'one', version: 1, change: 'deleted' })?.map(x => x.id)).toEqual(['two'])
    expect(applyArtifactChange(list, { id: 'one', version: 2, change: 'updated' })).toBeNull()
  })
})

describe('the Code view and errors the main process gives (ART-68)', () => {
  it('gives an app the Preview / Code switch in TSX, and no other type', () => {
    expect(artifactSourceLanguage('app')).toBe('tsx')
    for (const type of ['html', 'code', 'doc', 'slides', undefined]) expect(artifactSourceLanguage(type)).toBeNull()
  })

  it("drops Electron's prefix from an error, keeping the message as written", () => {
    const build = 'The app does not build:\nLine 5, column 51: Unexpected closing "buton" tag'
    expect(readableIpcError(new Error(`Error invoking remote method 'artifacts:update': Error: ${build}`))).toBe(build)
    expect(readableIpcError(new Error('stale_base'))).toBe('stale_base')
    expect(readableIpcError('plain')).toBe('plain')
  })
})
