/**
 * The worker that hashes a picked file for an upload (WEB-14, `hash.ts`): it gets the `File`
 * (a handle, not its bytes), reads it in 8 MiB slices and answers progress, then the SHA-256.
 */
/// <reference lib="webworker" />
import { FileGone } from './file-gone'
import { hashBlob, type HashReply, type HashRequest } from './hash'

self.onmessage = (event: MessageEvent<HashRequest>) => {
  const reply = (message: HashReply) => self.postMessage(message)
  hashBlob(event.data.file, { onProgress: (done, total) => reply({ type: 'progress', done, total }) })
    .then(sha256 => reply({ type: 'done', sha256 }))
    .catch((error: unknown) => reply({ type: 'error', message: error instanceof Error ? error.message : String(error), gone: error instanceof FileGone }))
}
