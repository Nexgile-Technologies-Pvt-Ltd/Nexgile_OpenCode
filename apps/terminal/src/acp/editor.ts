/** What the engine asks the editor for: the text of a file as it stands there, saved or not, and a new text for it. */
import { RPC_ERROR, RpcError, type Peer } from './json-rpc'

/** An editor that does not answer does not hold up the agent: the file on the disk is read then */
const READS_WITHIN_MS = 10_000
const WRITES_WITHIN_MS = 30_000

async function within<T>(ms: number, ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), ms)
  try {
    return await ask(stop.signal)
  } finally {
    clearTimeout(timer)
  }
}

/** Null: the editor has no text of its own for it, cannot read it, or does not answer. */
export async function readInEditor(peer: Peer, sessionId: string, path: string): Promise<string | null> {
  try {
    const answer = await within(READS_WITHIN_MS, (signal) => peer.request<{ content?: unknown } | null>('fs/read_text_file', { sessionId, path }, signal))
    return typeof answer?.content === 'string' ? answer.content : null
  } catch {
    return null
  }
}

export async function writeInEditor(peer: Peer, sessionId: string, path: string, content: string): Promise<void> {
  try {
    await within(WRITES_WITHIN_MS, (signal) => peer.request('fs/write_text_file', { sessionId, path, content }, signal))
  } catch (error) {
    throw error instanceof RpcError && error.code === RPC_ERROR.cancelled ? new Error('The editor did not answer.') : error
  }
}
