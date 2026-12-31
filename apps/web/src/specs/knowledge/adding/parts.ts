/**
 * EAS-4: a large file goes in parts, so that one that stopped goes on where it stopped: after a cut, after Stop, and also when the page was
 * closed and the person chooses the same file again. The server says which parts it has; the others go one after another, and no more of the
 * file is in memory than the part that is on its way.
 */
import { OBJECT_PART_TYPE, type PlatformClient } from '@nexgile/platform-client'
import { bytesOf } from '../../../host/files/file-gone'
import type { UploadFile } from '../../../host/files/signed-request'
import { codeOf } from '../../../shell/errors'

/** How often a part that arrived damaged, or an upload that the storage forgot, is begun again before the file is given up. */
const AGAIN = 3

const hex = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')

export interface PartsOptions {
  signal: AbortSignal
  /** How a question is asked: it waits for the network and the sign-in, and throws what does not pass by itself. */
  ask: <T>(question: () => Promise<T>) => Promise<T>
  onProgress: (sent: number, total: number) => void
}

export async function sendInParts(client: Pick<PlatformClient, 'call'>, params: { orgId: string; objectId: string }, file: UploadFile, { signal, ask, onProgress }: PartsOptions): Promise<void> {
  for (let tries = 1; ; tries++) {
    const { partBytes, parts, here } = await ask(() => client.call('objects.parts', { params }, { signal }))
    const from = (part: number) => Math.min(file.size, (part - 1) * partBytes)
    const arrived = new Set(here)
    let sent = here.reduce((sum, part) => sum + from(part + 1) - from(part), 0)
    onProgress(sent, file.size)
    try {
      for (let part = 1; part <= parts; part++) {
        if (arrived.has(part)) continue
        const bytes = await bytesOf(file.slice(from(part), from(part + 1)))
        const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes))
        await ask(() => client.call('objects.part', { params: { ...params, part }, query: { sha256 } }, { rawBody: { contentType: OBJECT_PART_TYPE, bytes }, signal }))
        sent += from(part + 1) - from(part)
        onProgress(sent, file.size)
      }
      return
    } catch (error) {
      // `conflict`: the storage does not have what was sent of it any more
      if (tries === AGAIN || (codeOf(error) !== 'checksum_mismatch' && codeOf(error) !== 'conflict')) throw error
    }
  }
}
