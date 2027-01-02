/** What of a choice on this computer is sent to the service (USE-9): a packed file as it is, and of a folder only what belongs to a map. */
import { describe, expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { archiveOf } from '@nexgile/agent-spec/as-file'
import { COMPANY_MAP_FILE_LIMITS as L } from '@nexgile/platform-client'
import { packed } from '../pack'

type Files = Parameters<typeof packed>[0]['files']
export const chosen = (path: string, content: string | Uint8Array, size?: number): Files[number] => {
  const parts = path.split('/')
  const file = new File([content as BlobPart], parts.at(-1)!)
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size })
  return { file, path: parts.length > 1 ? parts.slice(0, -1) : null }
}
const pack = (...files: Files) => packed({ files, hidden: 0 })
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const ZIP = archiveOf(new Map([['company-map.yaml', new TextEncoder().encode('name: x\n')]]), 'zip')
const TAR = archiveOf(new Map([['company-map.yaml', new TextEncoder().encode('name: x\n')]]), 'tar.gz')

describe('one packed file', () => {
  test('goes as it is, and by what it is', async () => {
    for (const [name, bytes, contentType] of [['map.zip', ZIP, 'application/zip'], ['map.tar.gz', TAR, 'application/gzip'], ['MAP.TGZ', TAR, 'application/gzip'], ['really-a-tar.zip', TAR, 'application/gzip'], ['empty.zip', new Uint8Array(), 'application/zip']] as const) {
      expect(await pack(chosen(name, bytes))).toEqual({ bytes: new Uint8Array(bytes), contentType, name, others: 0 })
    }
  })
  test('too large a one is not read at all', async () => {
    expect(await pack(chosen('map.zip', ZIP, L.archiveBytes))).toMatchObject({ name: 'map.zip' })
    expect(await pack(chosen('map.zip', ZIP, L.archiveBytes + 1))).toEqual({ why: 'too_large' })
  })
  test('one that goes away while it is read', async () => {
    const gone = chosen('map.zip', ZIP)
    Object.defineProperty(gone.file, 'slice', { value: () => ({ arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }) })
    expect(await pack(gone)).toEqual({ why: 'not_readable' })
  })
})

describe('a folder', () => {
  test('sends the files of the map under their own paths, and nothing else', async () => {
    const out = await pack(chosen('shop/README.md', '# Our shop'), chosen('shop/.env.local', 'KEY=1'), chosen('shop/company-map.yaml', 'name: x\n'), chosen('shop/ontology/metrics/größe.yaml', 'title: Größe\n'), chosen('shop/src/ontology.ts', 'x'), chosen('shop/ontology/actions/refund/steps.yaml', 'a: 1\n'))
    if ('why' in out) throw new Error(out.why)
    const inIt = unzipSync(out.bytes)
    expect(Object.keys(inIt).sort()).toEqual(['shop/company-map.yaml', 'shop/ontology/actions/refund/steps.yaml', 'shop/ontology/metrics/größe.yaml'])
    expect(text(inIt['shop/ontology/metrics/größe.yaml']!)).toBe('title: Größe\n')
    expect([out.contentType, out.name, out.others]).toEqual(['application/zip', 'shop', 3])
  })
  test('the head with the other ending is the head, too', async () => {
    expect(await pack(chosen('a/company-map.yml', ''))).toMatchObject({ name: 'a', others: 0 })
  })
  test('without a file of a map, and with nothing', async () => {
    expect(await pack(chosen('shop/README.md', 'x'), chosen('shop/not-ontology/a.yaml', 'x'))).toEqual({ why: 'no_map' })
    expect(await pack()).toEqual({ why: 'no_map' })
    expect(await pack(chosen('turnover.yaml', 'title: x'))).toEqual({ why: 'no_map' })
  })
  test('too many files and too large ones', async () => {
    expect(await pack(chosen('a/ontology/a.yaml', 'x', L.unpackedBytes), chosen('a/ontology/b.yaml', 'x', 1))).toEqual({ why: 'too_large' })
    const one = chosen('a/ontology/a.yaml', 'x')
    expect(await packed({ files: Array.from({ length: L.archiveEntries + 1 }, () => one), hidden: 0 })).toEqual({ why: 'too_large' })
  })
  test('one file that cannot be read stops all of them', async () => {
    const gone = chosen('a/ontology/a.yaml', 'x')
    Object.defineProperty(gone.file, 'slice', { value: () => ({ arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }) })
    expect(await pack(chosen('a/ontology/b.yaml', 'x'), gone)).toEqual({ why: 'not_readable' })
  })
})
