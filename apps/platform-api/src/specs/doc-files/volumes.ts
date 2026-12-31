/**
 * BIG-1: a large PDF in volumes. The maker (`doc-files/pdf.ts`) needs about 1.2 MB of memory for each KB of text and may have
 * 1 GB, so a PDF of 200 features of twelve requirements was refused as too large. A volume holds {@link VOLUME_BYTES} of text; the
 * file is a zip of them then. A Word file is written as it is read and is always one. Pure.
 */
import { Zip, ZipPassThrough } from 'fflate'
import type { CombinedPart } from '../repo-sync/combined.ts'

/** Bytes of text in one PDF: some 700 MB for its maker, which leaves room for pictures, comments and sources. */
export const VOLUME_BYTES = 400_000

/** The parts in their order, in as few volumes as hold them. A spec stays together, and one that is larger is a volume of its own. */
export function inVolumes(parts: readonly CombinedPart[], bytesOf: ReadonlyMap<string, number>, most = VOLUME_BYTES): CombinedPart[][] {
  const volumes: CombinedPart[][] = [[]]
  let bytes = 0
  for (const part of parts) {
    const own = part.documents.reduce((n, d) => n + (bytesOf.get(d.id) ?? 0), 0)
    if (bytes > 0 && bytes + own > most) {
      volumes.push([])
      bytes = 0
    }
    volumes.at(-1)!.push(part)
    bytes += own
  }
  return volumes
}

/** The same file each time, as the PDFs in it are. */
const STILL = '1980-01-01T00:00:00'

/** `shop-requirements-03.pdf` of twelve. */
export const volumeName = (name: string, number: number, all: number): string => `${name}-${String(number).padStart(String(all).length, '0')}.pdf`

/** Writes the volumes into one zip, one after the other: a PDF is compressed already. */
export async function zipVolumes(name: string, volumes: readonly string[], to: string): Promise<void> {
  const out = Bun.file(to).writer()
  let failed: Error | null = null
  const zip = new Zip((error, chunk) => {
    if (error) failed = error
    else out.write(chunk)
  })
  for (const [i, path] of volumes.entries()) {
    const entry = new ZipPassThrough(volumeName(name, i + 1, volumes.length))
    entry.mtime = STILL
    zip.add(entry)
    for await (const chunk of Bun.file(path).stream()) {
      entry.push(chunk)
      await out.flush()
    }
    entry.push(new Uint8Array(0), true)
  }
  zip.end()
  await out.end()
  if (failed) throw failed
}
