/** EAS-6: a table of verdicts as its page keeps it: the rows of one number at a time, read again when somebody grades or changes a rule, and while its verdicts are being written. */
import { useCallback, useState } from 'react'
import type { VerdictFile, VerdictFileRow, VerdictFileView, VerdictRowShow } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { useLongList, type LongListState } from '../../components/use-long-list'
import { useProjectEventsOf } from '../../design-docs/links-store'
import type { SpecsClient } from '../../hooks/useSpecsProject'

export interface VerdictFileParams {
  orgId: string
  projectId: string
  sampleId: string
  fileId: string
}

/** What others say of the rules, and the documents that the rules stand in. */
const RELEVANT: ReadonlySet<string> = new Set(['rule_sample', 'rule_check', 'document'])
/** So often the page looks how far the verdicts are written, and so often otherwise. */
const WRITING_MS = 2_000
const RESTING_MS = 60_000

export type VerdictRowsPage = { items: VerdictFileRow[]; nextCursor: string | null; file: VerdictFile }
const pageOf = ({ file, rows, nextCursor }: VerdictFileView): VerdictRowsPage => ({ file, items: rows, nextCursor: nextCursor === null ? null : String(nextCursor) })

export interface VerdictFileRead {
  file: VerdictFile | null
  rows: LongListState<VerdictRowsPage>
  /** The rows are those of this number, and not of the one before. */
  isAnswer: boolean
  /** Reads the rows again, as many as there are. */
  refresh(): Promise<void>
  loadMore(): void
  retry(): void
  /** An answer to a change: its numbers are shown at once, and the rows are read again. */
  put(file: VerdictFile): Promise<void>
}

export function useVerdictFile(client: Pick<SpecsClient, 'call'>, params: VerdictFileParams, show: VerdictRowShow): VerdictFileRead {
  const { orgId, projectId, fileId } = params
  const { list, isAnswer, last, reads } = useLongList<VerdictFileRow, VerdictRowsPage>({
    of: `${fileId}:${show}`,
    read: async (cursor) => pageOf(await client.call('specs.ruleSamples.file', { params, query: { show, ...(cursor ? { cursor: Number(cursor) } : {}) } })),
    keyOf: (row) => row.id,
    keeps: true,
  })
  const [newer, setNewer] = useState<VerdictFile | null>(null)
  const file = newer ?? last?.file ?? null
  const refresh = useCallback(() => reads.refresh(), [reads])
  const put = useCallback(
    async (next: VerdictFile) => {
      setNewer(next)
      await reads.refresh()
      setNewer((now) => (now === next ? null : now))
    },
    [reads],
  )
  useProjectEventsOf(orgId, projectId, (event) => RELEVANT.has(event.objectType), () => void refresh())
  usePeriodicRefresh(() => void refresh(), (file?.waiting ?? 0) > 0 ? WRITING_MS : RESTING_MS)
  return { file, rows: list, isAnswer, refresh, loadMore: () => void reads.loadMore(), retry: () => void reads.load(), put }
}
