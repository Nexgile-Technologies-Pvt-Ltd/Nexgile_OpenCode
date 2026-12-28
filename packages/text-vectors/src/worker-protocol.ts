/** What the model's process (worker.ts) and the one that starts it (embedder.ts) say to each other, a JSON object a line. */
export interface WorkerRequest {
  id: number
  text: string
}
export type WorkerAnswer = { ready: true } | { id: number; vector: string } | { id: number; error: string }

export function encodeVector(v: Float32Array): string {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64')
}
/** The vector, or null for anything that is not `length` finite numbers. */
export function decodeVector(text: unknown, length: number): Float32Array | null {
  if (typeof text !== 'string') return null
  const bytes = Buffer.from(text, 'base64')
  if (bytes.byteLength !== length * 4) return null
  const v = new Float32Array(length)
  for (let i = 0; i < length; i++) v[i] = bytes.readFloatLE(i * 4)
  return v.every(Number.isFinite) ? v : null
}

/**
 * Tokens read of one text. A passage of 1,500 characters has 300 to 500 in most scripts; the time and memory of more
 * grow faster than the text, so a passage of emoji is cut here.
 */
export const MAX_TOKENS = 1024
