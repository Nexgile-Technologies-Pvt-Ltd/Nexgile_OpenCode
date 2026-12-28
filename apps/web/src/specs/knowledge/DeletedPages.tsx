/** KNW-2: what was deleted together in the last 30 days, with the way back. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { KNOWLEDGE_DELETED_DAYS, type KnowledgeDeletion } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { formatDate, formatShortDateTime } from '../../settings/format'
import { EmptyWays } from '../components/EmptyWays'
import { PageBar } from '../components/PageBar'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LIST } from '../components/specs-styles'
import { InFrame } from '../editor/DocumentFrame'
import { knowledgePath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import { countsWords, treeProblem } from './pages-model'
import { kindIcon } from './tree-look'

type Listed = { state: 'loading' } | { state: 'failed'; problem: SpecsProblem } | { state: 'ready'; items: readonly KnowledgeDeletion[]; nextCursor: string | null; isMore: boolean }

export function DeletedPages({ where, back, round, restoring, onRestore, onPurge }: {
  where: KnowledgeWhere
  /** Where one goes from an empty list; without it to the start of Knowledge. */
  back?: { label: string; href: string } | undefined
  /** Another value: the list may be another one by now. */
  round: unknown
  /** What is being brought back. */
  restoring: string | null
  onRestore(deletion: KnowledgeDeletion): void
  /** Asks before it is deleted for good. */
  onPurge(deletion: KnowledgeDeletion): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { client, orgId, projectId, canManage } = where
  const [listed, setListed] = useState<Listed>({ state: 'loading' })
  const turn = useRef(0)
  const read = useCallback((cursor?: string) => client.call('specs.knowledge.tree.deleted', { params: { orgId, placeId: projectId }, query: cursor ? { cursor } : {} }), [client, orgId, projectId])
  const show = useCallback(async () => {
    const mine = ++turn.current
    try {
      const page = await read()
      if (mine === turn.current) setListed({ state: 'ready', ...page, isMore: false })
    } catch (error) {
      if (mine === turn.current) setListed((now) => (now.state === 'ready' ? now : { state: 'failed', problem: treeProblem(error) }))
    }
  }, [read])
  useEffect(() => {
    if (canManage) void show()
    return () => {
      turn.current += 1
    }
  }, [show, round, canManage])
  const more = async () => {
    if (listed.state !== 'ready' || listed.nextCursor === null || listed.isMore) return
    const mine = turn.current
    setListed({ ...listed, isMore: true })
    const page = await read(listed.nextCursor).catch(() => null)
    if (mine !== turn.current) return
    const had = new Set(listed.items.map(({ id }) => id))
    setListed(page ? { state: 'ready', items: [...listed.items, ...page.items.filter(({ id }) => !had.has(id))], nextCursor: page.nextCursor, isMore: false } : { ...listed, isMore: false })
  }
  const row = (deletion: KnowledgeDeletion) => {
    const { id, name, kind, counts, deletedBy, deletedAt, goneAt } = deletion
    const Icon = kindIcon({ kind, contentType: null })
    const isBusy = restoring === id
    return (
      <li key={id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-label-sm" data-knowledge-deletion={id}>
        <Icon aria-hidden="true" className="size-4 shrink-0 text-foreground/70" />
        <div className="flex min-w-0 flex-1 basis-60 flex-col">
          <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
          <span className="text-foreground/70">
            {countsWords(t, counts)}. {t(deletedBy ? 'specs.knowledge.pages.deleted.by' : 'specs.knowledge.pages.deleted.at', { person: deletedBy?.name, when: formatShortDateTime(deletedAt, locale) })} {t('specs.knowledge.pages.deleted.until', { day: formatDate(goneAt, locale) })}
          </span>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <SecondaryButton onClick={() => onRestore(deletion)} disabled={restoring !== null} aria-label={isBusy ? undefined : t('specs.knowledge.pages.restoreOf', { name })} data-knowledge-restore="">{t(isBusy ? 'specs.knowledge.pages.restoring' : 'specs.knowledge.pages.restore')}</SecondaryButton>
          <SecondaryButton onClick={() => onPurge(deletion)} disabled={restoring !== null} aria-label={t('specs.knowledge.pages.purgeOf', { name })} data-knowledge-purge="">{t('specs.knowledge.pages.purge')}</SecondaryButton>
        </div>
      </li>
    )
  }
  const title = t('specs.knowledge.pages.deleted.title')
  return (
    <>
      <InFrame part="bar"><PageBar headingRef={where.headingRef} title={title} /></InFrame>
      <div className="flex min-w-0 flex-col gap-3 font-sans text-foreground" data-knowledge-deleted-page={listed.state}>
        {!canManage && <p className="text-label">{t('specs.knowledge.pages.deleted.cannot')}</p>}
        {canManage && listed.state === 'loading' && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
        {listed.state === 'failed' && <SpecsProblemNotice problem={listed.problem} onRetry={() => void show()} />}
        {listed.state === 'ready' && listed.items.length === 0 && (
          <EmptyWays icon={Trash2} heading={t('specs.knowledge.pages.deleted.none')} sentence={t('specs.knowledge.pages.deleted.intro', { count: KNOWLEDGE_DELETED_DAYS })} main={back ?? { label: t('specs.knowledge.page.gone.back'), href: knowledgePath(where.orgSlug, where.projectKey) }} />
        )}
        {listed.state === 'ready' && listed.items.length > 0 && (
          <>
            <p className="text-label-sm text-foreground/70">{t('specs.knowledge.pages.deleted.intro', { count: KNOWLEDGE_DELETED_DAYS })}</p>
            <ul aria-label={title} className={SPECS_LIST}>{listed.items.map(row)}</ul>
            {listed.nextCursor !== null && <SecondaryButton className="self-start" onClick={() => void more()} disabled={listed.isMore}>{t(listed.isMore ? 'specs.knowledge.loading' : 'specs.knowledge.tree.more')}</SecondaryButton>}
          </>
        )}
      </div>
    </>
  )
}
