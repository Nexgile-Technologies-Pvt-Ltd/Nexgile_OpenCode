/** Reads plugins beside the event loop (check.ts): while one of 50 MB is unpacked, hashed and scanned, everybody else gets an answer. */
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type ThreadRunner } from '../../specs/checks/runner.ts'
import type { CheckedPlugin, PluginChecked, PluginGiven, PluginRefusal } from './check.ts'
import type { PluginCheckRequest } from './worker.ts'

/** The largest plugin needs a tenth of it. */
const TIMEOUT_MS = 60_000

/** The files are no plugin that can be used. `words` say why, for a person. */
export class PluginRefused extends Error {
  override readonly name = 'PluginRefused'
  constructor(readonly refusal: PluginRefusal) {
    super(refusal.words)
  }
}

let threads: ThreadRunner<PluginCheckRequest, PluginChecked> | null = null

/** Not while a transaction is open. */
export async function readPlugin(given: PluginGiven): Promise<CheckedPlugin> {
  threads ??= createThreadRunner({ timeoutMs: TIMEOUT_MS, maxQueued: 32, workers: 1, createWorker: () => new Worker(new URL('./worker.ts', import.meta.url).href) })
  try {
    const result = await threads.run({ given })
    if ('refused' in result) throw new PluginRefused(result.refused)
    return result.plugin
  } catch (error) {
    if (error instanceof ChecksStopped) throw new PluginRefused({ reason: 'too_large', words: 'It took too long to read this plugin. Leave out what it does not need.' })
    if (error instanceof ChecksUnavailable) throw new ApiError('unavailable', undefined, { headers: { 'Retry-After': '5' } })
    throw error
  }
}

/** Stops it (shutdown and tests). */
export function closePluginReading(): void {
  threads?.close()
  threads = null
}
