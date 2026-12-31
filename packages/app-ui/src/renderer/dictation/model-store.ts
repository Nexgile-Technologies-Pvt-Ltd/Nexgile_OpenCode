/** The files of the speech models on this computer (EVR-3): in the browser's cache, by their sum, until somebody removes them. */
import { dictationModelFiles, type DictationDevice, type DictationModelFile, type DictationModelId } from '@nexgile/shared/dictation'

const MODEL_CACHE = 'nexgile-dictation-models'
// No such address is ever asked: it is the name of a file in the cache, which takes none that begins with the desktop app's file://
const PLACE = 'https://dictation-model.invalid/'

const placeOf = (file: DictationModelFile, part?: number): string => `${PLACE}${file.sha256}${part === undefined ? '' : `/${part}`}`

const hexOf = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')

const storage = async (): Promise<Cache | null> => {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(MODEL_CACHE)
  } catch {
    return null
  }
}

/** Whether every file of the model is on this computer. */
export async function isModelHere(model: DictationModelId, device: DictationDevice): Promise<boolean> {
  const cache = await storage()
  if (!cache) return false
  const found = await Promise.all(dictationModelFiles(model, device).map((file) => cache.match(placeOf(file))))
  return found.every(Boolean)
}

/** Takes the models off this computer. */
export async function removeModels(): Promise<void> {
  await caches.delete(MODEL_CACHE).catch(() => false)
}

/** One file, from the cache or in parts from its addresses; each part that arrived stays, so an interrupted download goes on where it was. */
export async function modelFile(file: DictationModelFile, addresses: readonly string[], onBytes: (count: number) => void): Promise<Blob> {
  const cache = await storage()
  const whole = await cache?.match(placeOf(file))
  if (whole) {
    onBytes(file.bytes)
    return whole.blob()
  }
  const parts: Blob[] = []
  for (const [part, address] of addresses.entries()) {
    const kept = await cache?.match(placeOf(file, part))
    if (kept) {
      const blob = await kept.blob()
      onBytes(blob.size)
      parts.push(blob)
      continue
    }
    const answer = await fetch(address, { credentials: 'same-origin' })
    if (!answer.ok || !answer.body) throw new Error(`the file ${file.path} was answered with ${answer.status}`)
    const chunks: BlobPart[] = []
    const reader = answer.body.getReader()
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      chunks.push(next.value as Uint8Array<ArrayBuffer>)
      onBytes(next.value.length)
    }
    const blob = new Blob(chunks)
    parts.push(blob)
    if (addresses.length > 1) await cache?.put(placeOf(file, part), new Response(blob)).catch(() => {})
  }
  const blob = new Blob(parts)
  const forget = () => Promise.all(addresses.map((_, part) => cache?.delete(placeOf(file, part))))
  if (blob.size !== file.bytes || hexOf(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())) !== file.sha256) {
    await forget()
    throw new Error(`the file ${file.path} did not arrive whole`)
  }
  // No room for it: it is loaded all the same, and fetched again the next time
  await cache?.put(placeOf(file), new Response(blob, { headers: { 'content-length': String(blob.size) } })).catch(() => {})
  await forget()
  return blob
}
