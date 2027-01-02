import type { FileSink } from 'bun'

/**
 * Bytes for the input of a process. What does not go into the pipe at once is a promise, whatever its type says. When the process has just died it fails, `flush` knows nothing of it, and a promise that
 * fails unheard ends the whole program. Whoever waits for this one hears that the process is gone, or hears it from the process itself.
 */
export async function writeTo(into: FileSink, bytes: Uint8Array | string): Promise<void> {
  void Promise.resolve(into.write(bytes)).catch(() => {})
  await into.flush()
}
