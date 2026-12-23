/**
 * SRC-6 (#908): the files of a source that nobody can read, because it is not known who may. Only people who manage
 * connections see them, by name with the reason, and can do nothing with them here.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeClosedFiles, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { closedKey } from './readers-model'
import { sourceProblem } from './sources-model'

const PAGE = 50

type Listed = KnowledgeClosedFiles['items']

export function ClosedFiles({ source, orgId, count, client }: { source: { id: string; name: string }; orgId: string; count: number; client: Pick<PlatformClient, 'call'> }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<{ items: Listed; next: string | null } | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  /** An answer to what was asked before the number changed, or before the row went, is not shown. */
  const turn = useRef(0)

  const read = async (from: Listed, cursor?: string) => {
    const mine = ++turn.current
    setBusy(true)
    setProblem(null)
    try {
      const page = await client.call('specs.knowledgeConnections.closedFiles', { params: { orgId, sourceId: source.id }, query: { limit: PAGE, ...(cursor ? { cursor } : {}) } })
      if (mine === turn.current) setFiles({ items: [...from, ...page.items], next: page.nextCursor })
    } catch (error) {
      if (mine === turn.current) setProblem(sourceProblem(error))
    }
    if (mine === turn.current) setBusy(false)
  }
  const again = useRef(read)
  again.current = read
  useEffect(() => {
    if (open) void again.current([])
    return () => {
      turn.current += 1
    }
  }, [open, count])

  if (count === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-knowledge-closed={count}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm">
        <span>{t('specs.knowledge.readers.closed', { count, number: formatNumber(count, { locale: i18n.language || 'en' }) })}</span>
        <button
          type="button"
          className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-expanded={open}
          aria-controls={`${id}-closed`}
          aria-label={t(open ? 'specs.knowledge.readers.closed.hideOf' : 'specs.knowledge.readers.closed.showOf', { source: source.name })}
          onClick={() => setOpen((v) => !v)}
          data-knowledge-closed-toggle=""
        >
          {t(open ? 'specs.knowledge.sources.hide' : 'specs.knowledge.sources.show')}
        </button>
      </div>
      <div id={`${id}-closed`} className={open ? 'flex min-w-0 flex-col gap-2' : 'hidden'}>
        {open && files && files.items.length > 0 && (
          <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-label={t('specs.knowledge.readers.closed.list')} data-knowledge-closed-list="">
            {files.items.map((file) => (
              <li key={file.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-knowledge-closed-reason={file.reason}>
                <span className="min-w-0 break-words font-medium">{file.name}</span>
                <span className="break-words">{t(closedKey(file.reason))}</span>
              </li>
            ))}
          </ul>
        )}
        {open && !files && !problem && <SkeletonRows rows={2} label={t('specs.knowledge.loading')} />}
        {open && files?.next && (
          <div>
            <SecondaryButton onClick={() => void read(files.items, files.next!)} disabled={busy} data-knowledge-closed-more="">
              {t(busy ? 'specs.knowledge.loading' : 'specs.knowledge.files.more')}
            </SecondaryButton>
          </div>
        )}
        {open && <SpecsProblemNotice problem={problem} onRetry={() => void read([])} />}
      </div>
    </div>
  )
}
