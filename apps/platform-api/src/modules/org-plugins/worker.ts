/** The thread that reads a plugin (thread.ts). `{ id, given }` comes in; `{ id, ok: true, result }` goes out, or `{ id, ok: false }`: an error's own words could quote a file. */
import { checkedOrRefused, type PluginGiven } from './check.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export interface PluginCheckRequest {
  id: number
  given: PluginGiven
}

self.onmessage = ({ data: { id, given } }: MessageEvent<PluginCheckRequest>) => {
  try {
    self.postMessage({ id, ok: true, result: checkedOrRefused(given) })
  } catch {
    self.postMessage({ id, ok: false })
  }
}
