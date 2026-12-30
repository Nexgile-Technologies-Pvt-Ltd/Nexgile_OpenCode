/** BIG-1: how a large PDF is divided into volumes, and the zip that holds them. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import type { CombinedEntry, CombinedPart } from '../../repo-sync/combined.ts'
import { inVolumes, VOLUME_BYTES, volumeName, zipVolumes } from '../volumes.ts'

const entry = (id: string, specId: string | null = null): CombinedEntry => ({ id, specId, kind: specId ? 'requirements' : 'feature', title: id, name: id, revision: 1, approved: false })
const feature = (id: string): CombinedPart => ({ spec: null, documents: [entry(id)] })
const spec = (id: string, documents: readonly string[]): CombinedPart => ({ spec: { id, title: id, gated: false }, documents: documents.map((d) => entry(d, id)) })
const names = (volumes: readonly CombinedPart[][]) => volumes.map((v) => v.flatMap((p) => p.documents.map((d) => d.id)).join(' '))

describe('the volumes of a PDF', () => {
  const bytes = new Map([['a', 40], ['b', 60], ['c', 1], ['d', 250], ['e', 30], ['r', 50], ['s', 40], ['t', 20]])
  test('as many documents as fit, in their order; one that is larger stands alone', () => {
    expect(names(inVolumes(['a', 'b', 'c', 'd', 'e'].map(feature), bytes, 100))).toEqual(['a b', 'c', 'd', 'e'])
    expect(names(inVolumes(['a', 'b'].map(feature), bytes, 100))).toEqual(['a b'])
    expect(inVolumes([], bytes, 100)).toEqual([[]])
  })
  test('the documents of a spec stay together, also when they are more than a volume holds', () => {
    expect(names(inVolumes([feature('a'), spec('one', ['r', 's']), feature('c'), spec('two', ['d', 't']), feature('e')], bytes, 100))).toEqual(['a', 'r s c', 'd t', 'e'])
  })
  test('a document whose size is not known counts as empty, and nothing is lost', () => {
    const many = Array.from({ length: 1_000 }, (_, i) => feature(`f${i}`))
    const volumes = inVolumes(many, new Map(many.map((p, i) => [p.documents[0]!.id, i % 7 === 0 ? 0 : 4_500])))
    expect(volumes.flat()).toEqual(many)
    for (const v of volumes) expect(v.length * 4_500).toBeLessThan(VOLUME_BYTES * 1.2)
    expect(names(inVolumes(['x', 'a', 'y', 'b'].map(feature), bytes, 100))).toEqual(['x a y b'])
  })
  test('their names stand in order in a list of files', () => {
    expect([volumeName('shop', 1, 9), volumeName('shop', 3, 12), volumeName('shop', 12, 12)]).toEqual(['shop-1.pdf', 'shop-03.pdf', 'shop-12.pdf'])
  })
})

describe('the zip of the volumes', () => {
  let folder = ''
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'nexgile-volumes-'))
  })
  afterAll(() => rm(folder, { recursive: true, force: true }))
  test('holds each file as it is, and is the same file each time', async () => {
    const large = new Uint8Array(3_000_000).map((_, i) => i % 251)
    await Bun.write(join(folder, 'one'), large)
    await Bun.write(join(folder, 'two'), 'a small one')
    const zip = async (to: string) => {
      await zipVolumes('shop', [join(folder, 'one'), join(folder, 'two')], join(folder, to))
      return Bun.file(join(folder, to)).bytes()
    }
    const [first, second] = [await zip('a.zip'), await zip('b.zip')]
    const files = unzipSync(first)
    expect(Object.keys(files)).toEqual(['shop-1.pdf', 'shop-2.pdf'])
    expect(Bun.hash(files['shop-1.pdf']!)).toBe(Bun.hash(large))
    expect(strFromU8(files['shop-2.pdf']!)).toBe('a small one')
    expect(Bun.hash(second)).toBe(Bun.hash(first))
  })
  test('a volume that is not there fails', async () => {
    await expect(zipVolumes('shop', [join(folder, 'nowhere')], join(folder, 'c.zip'))).rejects.toThrow()
  })
})
