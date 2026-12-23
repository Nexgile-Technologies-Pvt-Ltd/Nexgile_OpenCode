/**
 * TRC-3: at the end of a sync, before the files that are gone are withdrawn: what became of their originals. A listing only
 * says that they are not there any more, and a folder that was closed to the connection looks like one that was deleted.
 *
 * The answers make the words better, and what people are asked; the withdrawal does not wait for them. So at most
 * `ASKED_FILES` originals are asked for, for `ASKED_MS`, and a source that asks for time, or does not answer, is not
 * asked again: the files left have no reason. A connection that may not read the source at all any more ends the run, as
 * at any other call: then nothing is withdrawn.
 */
import type { KnowledgeWithdrawalReason } from '@nexgile/platform-client'
import { ConnectorError, type SourceReader } from '../connectors/connector.ts'
import type { GoneOriginal } from '../sync-withdrawal.ts'

export const ASKED_FILES = 200
export const ASKED_AT_ONCE = 4
export const ASKED_MS = 20_000

export async function whyGone(reader: SourceReader, gone: readonly GoneOriginal[], signal: AbortSignal, ms = ASKED_MS): Promise<Map<string, KnowledgeWithdrawalReason>> {
  const why = new Map<string, KnowledgeWithdrawalReason>()
  if (!reader.whyGone) return why
  const until = AbortSignal.any([signal, AbortSignal.timeout(ms)])
  // a source that does not even notice that nobody waits any more
  const over = new Promise<never>((_, reject) => until.addEventListener('abort', () => reject(until.reason), { once: true }))
  over.catch(() => undefined)
  let next = 0
  let noAnswer = false
  const ask = async (): Promise<void> => {
    while (!noAnswer && !until.aborted && next < gone.length) {
      const original = gone[next++]!
      try {
        const reason = await Promise.race([reader.whyGone!(original, { signal: until }), over])
        if (reason !== null) why.set(original.externalId, reason)
      } catch (err) {
        if (!until.aborted && err instanceof ConnectorError && (err.code === 'unauthorized' || err.code === 'place_gone')) throw err
        noAnswer = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(ASKED_AT_ONCE, gone.length) }, ask))
  return why
}
