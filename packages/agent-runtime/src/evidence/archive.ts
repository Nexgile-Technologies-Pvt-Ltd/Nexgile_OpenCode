/** An archive of files for an auditor, piece by piece, so that a long one needs no memory. Its last file has the digest of each of the others, as `sha256sum --check` reads them. */
import { createHash } from 'node:crypto'
import { Zip, ZipDeflate } from 'fflate'

export interface Archive {
  add(name: string, texts: AsyncIterable<string> | Iterable<string>): AsyncGenerator<Uint8Array>
  end(): AsyncGenerator<Uint8Array>
}

/** `at`: the time that each file of it has. */
export function archiveOf(at: Date): Archive {
  const encoder = new TextEncoder()
  const digests: string[] = []
  let ready: Uint8Array[] = []
  const zip = new Zip((error, piece) => {
    if (error) throw error
    ready.push(piece)
  })
  const out = (): Uint8Array[] => {
    const pieces = ready
    ready = []
    return pieces
  }
  async function* add(name: string, texts: AsyncIterable<string> | Iterable<string>): AsyncGenerator<Uint8Array> {
    const file = new ZipDeflate(name, { level: 6 })
    file.mtime = at
    zip.add(file)
    const digest = createHash('sha256')
    let text = ''
    const push = (isLast: boolean): void => {
      const bytes = encoder.encode(text)
      digest.update(bytes)
      file.push(bytes, isLast)
      text = ''
    }
    for await (const one of texts) {
      text += one
      if (text.length >= 64 * 1024) {
        push(false)
        yield* out()
      }
    }
    push(true)
    yield* out()
    digests.push(`${digest.digest('hex')}  ${name}\n`)
  }
  return {
    add,
    async *end() {
      yield* add('SHA256SUMS', [digests.join('')])
      zip.end()
      yield* out()
    },
  }
}
