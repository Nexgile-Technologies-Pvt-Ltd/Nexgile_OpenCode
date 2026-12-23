/**
 * A running export read until it ends (SPC-13): the export dialog and a new repository from a template (SCP-9) wait for
 * the pull request with it. A failed read that may pass is tried again; after `EXPORT_POLL_LIMIT_MS` the export may
 * still end, and the answer says that it takes longer than usual.
 */
import type { SpecExport } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { exportOutcome, repoProblem, type RepoProblem } from './model'

export const EXPORT_POLL_MS = 1_500
export const EXPORT_POLL_LIMIT_MS = 5 * 60_000

export type ExportEnd = { kind: 'pullRequest'; number: number; url: string; updated: boolean; export: SpecExport } | { kind: 'failed'; problem: RepoProblem }

/** Calls `onEnd` once; the function it answers stops it. */
export function followExport(client: SpecsClient, orgId: string, exportId: string, onEnd: (end: ExportEnd) => void, o: { everyMs?: number; limitMs?: number } = {}): () => void {
  const { everyMs = EXPORT_POLL_MS, limitMs = EXPORT_POLL_LIMIT_MS } = o
  const started = Date.now()
  let live = true
  let timer: ReturnType<typeof setTimeout>
  const end = (value: ExportEnd) => {
    live = false
    onEnd(value)
  }
  const read = async () => {
    try {
      const e = await client.call('specs.exports.get', { params: { orgId, exportId } })
      if (!live) return
      const outcome = exportOutcome(e)
      if (outcome.kind === 'pullRequest') return end({ ...outcome, export: e })
      if (outcome.kind === 'failed') return end({ kind: 'failed', problem: outcome.problem })
    } catch (error) {
      if (!live) return
      const problem = repoProblem(error)
      if (!problem.retryable) return end({ kind: 'failed', problem })
    }
    if (Date.now() - started > limitMs) return end({ kind: 'failed', problem: { key: 'specs.repo.export.slow', retryable: true } })
    timer = setTimeout(() => void read(), everyMs)
  }
  timer = setTimeout(() => void read(), everyMs)
  return () => {
    live = false
    clearTimeout(timer)
  }
}
