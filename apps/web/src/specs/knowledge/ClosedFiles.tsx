/**
 * SRC-6 (#908), SRC-7 (#910): the files of a source that nobody here can read. Only people who manage connections see them, by
 * name with the reason and what opens them, and can do nothing with them here. On the row of a source all of them, and on
 * the settings page "Files nobody can read" those of one reason (`settings/pages/UnreadFilesPage.tsx`).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeClosedFiles, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { closedKey, closedTodo } from './readers-model'
import { sourceProblem } from './sources-model'

const PAGE = 50

type Listed = KnowledgeClosedFiles['items']

interface Source {
  id: string
  name: string
  kind: string
}
interface Asked {
  source: Source
  orgId: string
  count: number
  client: Pick<PlatformClient, 'call'>
}

export function ClosedFiles(p: Asked) {
  const { t, i18n } = useTranslation()
  if (p.count === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-knowledge-closed={p.count}>
      <ClosedToggle
        {...p}
        said={<span>{t('specs.knowledge.readers.closed', { count: p.count, number: formatNumber(p.count, { locale: i18n.language || 'en' }) })}</span>}
        show={{ words: t('specs.knowledge.sources.show'), label: t('specs.knowledge.readers.closed.showOf', { source: p.source.name }) }}
        hide={{ words: t('specs.knowledge.sources.hide'), label: t('specs.knowledge.readers.closed.hideOf', { source: p.source.name }) }}
      />
    </div>
  )
}

/** A line with a button that shows the files below it. `reason`: only those with it, whose words the line has. */
export function ClosedToggle({ said, show, hide, ...p }: Asked & { reason?: string; said: React.ReactNode; show: { words: string; label: string }; hide: { words: string; label: string } }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { words, label } = open ? hide : show
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm">
        {said}
        <button
          type="button"
          className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-expanded={open}
          aria-controls={`${id}-closed`}
          aria-label={label}
          onClick={() => setOpen((v) => !v)}
          data-knowledge-closed-toggle=""
        >
          {words}
        </button>
      </div>
      <div id={`${id}-closed`} className={open ? 'flex min-w-0 flex-col gap-2' : 'hidden'}>
        {open && <ClosedList {...p} />}
      </div>
    </>
  )
}

function ClosedList({ source, orgId, count, reason, client }: Asked & { reason?: string }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<{ items: Listed; next: string | null } | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  /** An answer to what was asked before the number changed, or before the list went, is not shown. */
  const turn = useRef(0)

  const read = async (from: Listed, cursor?: string) => {
    const mine = ++turn.current
    setBusy(true)
    setProblem(null)
    try {
      const page = await client.call('specs.knowledgeConnections.closedFiles', { params: { orgId, sourceId: source.id }, query: { limit: PAGE, ...(reason ? { reason } : {}), ...(cursor ? { cursor } : {}) } })
      if (mine === turn.current) setFiles({ items: [...from, ...page.items], next: page.nextCursor })
    } catch (error) {
      if (mine === turn.current) setProblem(sourceProblem(error))
    }
    if (mine === turn.current) setBusy(false)
  }
  const again = useRef(read)
  again.current = read
  useEffect(() => {
    void again.current([])
    return () => {
      turn.current += 1
    }
  }, [count])

  return (
    <>
      {files && files.items.length > 0 && (
        <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-label={t('specs.knowledge.readers.closed.list')} data-knowledge-closed-list="">
          {files.items.map((file) => {
            const todo = closedTodo(file.reason, source.kind)
            return (
              <li key={file.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-knowledge-closed-reason={file.reason}>
                <span className="min-w-0 break-words font-medium">{file.name}</span>
                {!reason && <span className="break-words">{t(closedKey(file.reason))}</span>}
                {!reason && <span className="break-words text-secondary">{t(todo.key, { right: todo.right })}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {!files && !problem && <SkeletonRows rows={2} label={t('specs.knowledge.loading')} />}
      {files?.next && (
        <div>
          <SecondaryButton onClick={() => void read(files.items, files.next!)} disabled={busy} data-knowledge-closed-more="">
            {t(busy ? 'specs.knowledge.loading' : 'specs.knowledge.files.more')}
          </SecondaryButton>
        </div>
      )}
      <SpecsProblemNotice problem={problem} onRetry={() => void read([])} />
    </>
  )
}
