/**
 * ART-41 (#274): the `.nexgile-artifact` file: written and read back, and refused when damaged,
 * oversized, not a bundle, from a newer app, or holding a path that would leave its folder.
 */

import { describe, expect, it } from 'bun:test'
import { strToU8, unzipSync, zipSync } from 'fflate'
import {
  ARTIFACT_BUNDLE_LIMITS,
  ArtifactBundleError,
  artifactBundleFileName,
  artifactKitReferences,
  buildArtifactBundle,
  isClaudePublishableType,
  isSafeBundleEntryName,
  readArtifactBundle,
  type ArtifactBundleRecord,
} from '../bundle'

const RECORD: ArtifactBundleRecord = {
  shareId: '6c1f9a1e-0f53-4c2a-9a7e-1d1b6f1c2a3b',
  type: 'html',
  name: 'Launch status page',
  description: 'Where the launch stands.',
  icon: 'rocket',
  createdAt: '2026-11-20T08:00:00.000Z',
  updatedAt: '2026-11-20T09:00:00.000Z',
  version: { n: 3, createdAt: '2026-11-20T09:00:00.000Z' },
  capabilities: ['db'],
}
const CONTENT = '<!doctype html><html><head><script src="kit:chart.js"></script><link rel="stylesheet" href="kit:fonts/fraunces.css"></head><body><h1>Status</h1></body></html>'

function refusal(bytes: Uint8Array): ArtifactBundleError {
  try {
    readArtifactBundle(bytes)
  } catch (error) {
    if (error instanceof ArtifactBundleError) return error
    throw error
  }
  throw new Error('read was not refused')
}

/** A zip with the manifest and record of a good bundle plus `extra` entries. */
function zipWith(extra: Record<string, Uint8Array>): Uint8Array {
  const good = unzipSync(buildArtifactBundle({ record: RECORD, content: CONTENT, sentAt: '2026-11-20T10:00:00.000Z' }))
  return zipSync({ ...good, ...extra })
}

describe('writing and reading', () => {
  it('reads back what it wrote: the record, the content, the sender and the kit files it names', () => {
    const bytes = buildArtifactBundle({ record: RECORD, content: CONTENT, sentAt: '2026-11-20T10:00:00.000Z', from: '  Asha  ' })
    const bundle = readArtifactBundle(bytes)
    expect(bundle.record).toEqual(RECORD)
    expect(bundle.content).toBe(CONTENT)
    expect(bundle.manifest).toEqual({ format: 'nexgile-artifact', formatVersion: 1, sentAt: '2026-11-20T10:00:00.000Z', from: 'Asha', kit: ['chart.js', 'fonts/fraunces.css'] })
    expect(bundle.snapshot).toBeUndefined()
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual(['artifact.json', 'content', 'manifest.json'])
  })

  it('leaves the sender out unless given, and carries a data snapshot', () => {
    const bytes = buildArtifactBundle({ record: { ...RECORD, type: 'data' }, content: '{}', sentAt: '2026-11-20T10:00:00.000Z', snapshot: { series: { signups: [{ t: 1, v: 2 }] } } })
    const bundle = readArtifactBundle(bytes)
    expect('from' in bundle.manifest).toBe(false)
    expect(bundle.snapshot).toEqual({ series: { signups: [{ t: 1, v: 2 }] } })
  })

  it('#550: carries how many rows stayed with the sender as a count only, and drops a count that does not read', () => {
    const files = unzipSync(buildArtifactBundle({ record: { ...RECORD, rowsLeftOut: 3 }, content: CONTENT, sentAt: '2026-11-20T10:00:00.000Z' }))
    expect(readArtifactBundle(zipSync(files)).record.rowsLeftOut).toBe(3)
    for (const bad of [0, -2, 1.5, '3', null, { rows: 3 }]) {
      const record = strToU8(JSON.stringify({ ...RECORD, rowsLeftOut: bad }))
      expect(readArtifactBundle(zipSync({ ...files, 'artifact.json': record })).record).toEqual(RECORD)
    }
  })

  it('names the file after the artifact, without characters a file name cannot hold', () => {
    expect(artifactBundleFileName('Launch plan')).toBe('Launch plan.nexgile-artifact')
    expect(artifactBundleFileName('Q3: plan / "draft"')).toBe('Q3 plan draft .nexgile-artifact'.replace(' .', '.'))
  })

  it('lists kit references once each, never one that climbs out of the kit', () => {
    expect(artifactKitReferences('kit:chart.js kit:chart.js url(kit:fonts/a.woff2) kit:../secret')).toEqual(['chart.js', 'fonts/a.woff2'])
  })

  it('offers Publish to Claude for the types that draw as a page', () => {
    expect(['html', 'app', 'doc', 'svg', 'mermaid', 'slides', 'data'].every(isClaudePublishableType)).toBe(true)
    expect(['code', 'design', 'sheet', 'whiteboard'].some(isClaudePublishableType)).toBe(false)
  })
})

describe('refusing', () => {
  it('a zip with ../ paths (zip-slip), an absolute path, a drive letter or a backslash', () => {
    for (const name of ['../evil.sh', 'data/../../evil', '/etc/passwd', 'C:/evil', 'dir\\evil']) {
      expect(isSafeBundleEntryName(name)).toBe(false)
      const error = refusal(zipWith({ [name]: strToU8('x') }))
      expect(error.code).toBe('unsafe_path')
      expect(error.message).toContain('outside its folder')
    }
    expect(isSafeBundleEntryName('data/snapshot.json')).toBe(true)
  })

  it('a file over the size limit, before reading it', () => {
    const big = new Uint8Array(ARTIFACT_BUNDLE_LIMITS.maxFileBytes + 1)
    big.set([0x50, 0x4b, 0x03, 0x04])
    const error = refusal(big)
    expect(error.code).toBe('too_large')
    expect(error.message).toContain('too large to open')
  })

  it('content over a version\'s limit', () => {
    const error = refusal(buildArtifactBundle({ record: RECORD, content: 'x'.repeat(5 * 1024 * 1024 + 1), sentAt: '2026-11-20T10:00:00.000Z' }))
    expect(error.code).toBe('too_large')
  })

  it('what is not a zip, a zip that is not a bundle, and a damaged zip', () => {
    expect(refusal(strToU8('hello')).code).toBe('not_a_bundle')
    expect(refusal(zipSync({ 'notes.txt': strToU8('hi') })).code).toBe('not_a_bundle')
    const good = buildArtifactBundle({ record: RECORD, content: CONTENT, sentAt: '2026-11-20T10:00:00.000Z' })
    expect(refusal(good.subarray(0, Math.floor(good.length / 2))).code).toBe('not_a_bundle')
  })

  it('a record that does not read, a missing content, a newer format', () => {
    const files = unzipSync(buildArtifactBundle({ record: RECORD, content: CONTENT, sentAt: '2026-11-20T10:00:00.000Z' }))
    expect(refusal(zipSync({ ...files, 'artifact.json': strToU8('{"type":"nope"}') })).code).toBe('malformed')
    expect(refusal(zipSync({ ...files, 'artifact.json': strToU8('not json') })).code).toBe('malformed')
    const { content: _content, ...noContent } = files
    expect(refusal(zipSync(noContent)).message).toContain('missing its artifact or its content')
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']))
    const newer = refusal(zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify({ ...manifest, formatVersion: 2 })) }))
    expect(newer.code).toBe('unsupported')
    expect(newer.message).toContain('newer version of the app')
  })

  it('a record that tries to carry grants, owner or session ids: only the known fields are read', () => {
    const files = unzipSync(buildArtifactBundle({ record: RECORD, content: CONTENT, sentAt: '2026-11-20T10:00:00.000Z' }))
    const sneaky = { ...RECORD, capabilityGrants: { db: { allowed: true, at: 'x' } }, owner: { kind: 'session', sessionId: 's1' }, provenance: { sessionId: 's1' } }
    const bundle = readArtifactBundle(zipSync({ ...files, 'artifact.json': strToU8(JSON.stringify(sneaky)) }))
    expect(bundle.record).toEqual(RECORD)
  })
})
