/**
 * A large file goes in parts (EAS-4, SHW-8), so that one that stopped goes on where it stopped: after a cut, after Pause or Stop, and also
 * when the page was closed and comes back. The server says which parts it has and only the others are sent, a few at the same time. No more
 * of the file is in memory than the parts that are on their way.
 */
import { OBJECT_PART_TYPE, type PlatformClient } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { bytesOf } from './file-gone'
import type { UploadFile } from './signed-request'

/** How often a part that arrived damaged, or an upload that the storage forgot, is begun again before the file is given up. */
const AGAIN = 3

const hex = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')

/** What has arrived of a file. */
export interface PartsSent {
  sent: number
  total: number
  /** Parts that have arrived, of all. */
  here: number
  parts: number
}

export interface PartsOptions {
  signal: AbortSignal
  /** How a question is asked: it waits for the network and the sign-in, and throws what does not pass by itself. It may give the question a signal that ends sooner. */
  ask: <T>(question: (signal?: AbortSignal) => Promise<T>) => Promise<T>
  onProgress: (sent: number, total: number, state: PartsSent) => void
  /** Parts that are on their way at the same time; one after another without it. */
  atOnce?: number
  /** A part goes a second time, because the line was gone. */
  onAgain?: (part: number) => void
}

export async function sendInParts(client: Pick<PlatformClient, 'call'>, params: { orgId: string; objectId: string }, file: UploadFile, { signal, ask, onProgress, atOnce = 1, onAgain }: PartsOptions): Promise<void> {
  for (let tries = 1; ; tries++) {
    const { partBytes, parts, here } = await ask((soon) => client.call('objects.parts', { params }, { signal: soon ?? signal }))
    const from = (part: number) => Math.min(file.size, (part - 1) * partBytes)
    const state: PartsSent = { sent: here.reduce((sum, part) => sum + from(part + 1) - from(part), 0), total: file.size, here: here.length, parts }
    const tell = () => onProgress(state.sent, state.total, { ...state })
    tell()
    const arrived = new Set(here)
    const left = Array.from({ length: parts }, (_, index) => index + 1).filter((part) => !arrived.has(part))
    // One that fails ends the others too: nothing of a file that is given up is still sent
    const others = new AbortController()
    const until = AbortSignal.any([signal, others.signal])
    const one = async (part: number) => {
      // Read once for its sum. The browser reads it again while it is sent: bytes of the page's own would be copied then, and the page stands still meanwhile
      const slice = file.slice(from(part), from(part + 1))
      const sha256 = hex(await crypto.subtle.digest('SHA-256', await bytesOf(slice)))
      let times = 0
      await ask(async (soon) => {
        until.throwIfAborted()
        if (times++ > 0) {
          // A file that went away meanwhile looks like a line that is gone
          await bytesOf(slice.slice(0, 1))
          until.throwIfAborted()
          onAgain?.(part)
        }
        return client.call('objects.part', { params: { ...params, part }, query: { sha256 } }, { rawBody: { contentType: OBJECT_PART_TYPE, file: slice }, signal: soon ? AbortSignal.any([until, soon]) : until })
      })
      state.sent += from(part + 1) - from(part)
      state.here++
      tell()
    }
    const sender = async () => {
      for (let part = left.shift(); part !== undefined; part = left.shift()) await one(part)
    }
    try {
      await Promise.all(Array.from({ length: Math.min(atOnce, Math.max(1, left.length)) }, sender))
      return
    } catch (error) {
      others.abort()
      signal.throwIfAborted()
      // `conflict`: the storage does not have what was sent of it any more
      if (tries === AGAIN || (codeOf(error) !== 'checksum_mismatch' && codeOf(error) !== 'conflict')) throw error
    }
  }
}
