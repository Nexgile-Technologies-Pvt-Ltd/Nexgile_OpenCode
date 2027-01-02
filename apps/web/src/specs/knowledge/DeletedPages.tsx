/** KNW-2: what was deleted together in the last 30 days, with the way back; below it what only the person saw (KNW-3), which nobody else is told of. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { KNOWLEDGE_DELETED_DAYS, type KnowledgeDeletion } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { formatDate, formatShortDateTime } from '../../settings/format'
import { useMoreAgain } from '../../shell/kept-place'
import { EmptyWays } from '../components/EmptyWays'
import { PageBar } from '../components/PageBar'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LIST } from '../components/specs-styles'
import { InFrame } from '../editor/DocumentFrame'
import { knowledgePath } from '../paths'
import { OnlyYouSign } from './private/OnlyYouSign'
import type { SpecsProblem } from '../specs-errors'
import type { KnowledgeWhere } from './KnowledgeMiddle'
import { countsWords, treeProblem } from './pages-model'
import { kindIcon } from './tree-look'

type Listed = { state: 'loading' } | { state: 'failed'; problem: SpecsProblem } | { state: 'ready'; items: readonly KnowledgeDeletion[]; nextCursor: string | null; isMore: boolean }

/** What was deleted in a place; null: the person is not told, or has no such place. `round`: with another value it may be another list by now. */
function useDeletions(client: KnowledgeWhere['client'], orgId: string, name: string, placeId: string | null, round: unknown): { listed: Listed | null; show(): Promise<void>; more(): Promise<void> } {
  const [listed, setListed] = useState<Listed>({ state: 'loading' })
  const turn = useRef(0)
  const read = useCallback((cursor?: string) => client.call('specs.knowledge.tree.deleted', { params: { orgId, placeId: placeId! }, query: cursor ? { cursor } : {} }), [client, orgId, placeId])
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
    if (placeId !== null) void show()
    return () => {
      turn.current += 1
    }
  }, [show, round, placeId])
  const more = async () => {
    if (listed.state !== 'ready' || listed.nextCursor === null || listed.isMore) return
    const mine = turn.current
    setListed({ ...listed, isMore: true })
    const page = await read(listed.nextCursor).catch(() => null)
    if (mine !== turn.current) return
    const had = new Set(listed.items.map(({ id }) => id))
    setListed(page ? { state: 'ready', items: [...listed.items, ...page.items.filter(({ id }) => !had.has(id))], nextCursor: page.nextCursor, isMore: false } : { ...listed, isMore: false })
  }
  const isReady = listed.state === 'ready'
  useMoreAgain(`deleted-${name}`, isReady ? listed.items.length : null, isReady && listed.nextCursor !== null && !listed.isMore ? () => void more() : null)
  return { listed: placeId === null ? null : listed, show, more }
}

export function DeletedPages({ where, areaId, round, restoring, onRestore, onPurge }: {
  where: KnowledgeWhere
  /** What the person keeps for themselves; null: nothing yet. */
  areaId: string | null
  round: unknown
  /** What is being brought back. */
  restoring: string | null
  onRestore(deletion: KnowledgeDeletion, isPrivate: boolean): void
  /** Asks before it is deleted for good. */
  onPurge(deletion: KnowledgeDeletion, isPrivate: boolean): void
}) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const locale = i18n.language || 'en'
  const { client, orgId, projectId, canManage } = where
  const ours = useDeletions(client, orgId, 'ours', canManage ? projectId : null, round)
  const own = useDeletions(client, orgId, 'own', areaId, round)
  const row = (deletion: KnowledgeDeletion, isPrivate: boolean) => {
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
          <SecondaryButton onClick={() => onRestore(deletion, isPrivate)} disabled={restoring !== null} aria-label={isBusy ? undefined : t('specs.knowledge.pages.restoreOf', { name })} data-knowledge-restore="">{t(isBusy ? 'specs.knowledge.pages.restoring' : 'specs.knowledge.pages.restore')}</SecondaryButton>
          <SecondaryButton onClick={() => onPurge(deletion, isPrivate)} disabled={restoring !== null} aria-label={t('specs.knowledge.pages.purgeOf', { name })} data-knowledge-purge="">{t('specs.knowledge.pages.purge')}</SecondaryButton>
        </div>
      </li>
    )
  }
  const title = t('specs.knowledge.pages.deleted.title')
  const list = ({ listed, show, more }: ReturnType<typeof useDeletions>, isPrivate: boolean) => (
    <>
      {listed?.state === 'loading' && !isPrivate && <SkeletonRows rows={4} label={t('specs.knowledge.loading')} />}
      {listed?.state === 'failed' && <SpecsProblemNotice problem={listed.problem} onRetry={() => void show()} />}
      {listed?.state === 'ready' && listed.items.length > 0 && (
        <>
          <ul {...(isPrivate ? { 'aria-labelledby': 'deleted-only-you' } : { 'aria-label': title })} className={SPECS_LIST}>{listed.items.map((deletion) => row(deletion, isPrivate))}</ul>
          {listed.nextCursor !== null && <SecondaryButton className="self-start" onClick={() => void more()} disabled={listed.isMore}>{t(listed.isMore ? 'specs.knowledge.loading' : 'specs.knowledge.tree.more')}</SecondaryButton>}
        </>
      )}
    </>
  )
  const both = [ours.listed, own.listed].filter((listed) => listed !== null)
  const isNone = both.length > 0 && both.every((listed) => listed.state === 'ready' && listed.items.length === 0)
  const hasSome = both.some((listed) => listed.state === 'ready' && listed.items.length > 0)
  const hasOwn = own.listed !== null && (own.listed.state === 'failed' || (own.listed.state === 'ready' && own.listed.items.length > 0))
  return (
    <>
      <InFrame part="bar"><PageBar headingRef={where.headingRef} title={title} /></InFrame>
      <div className="flex min-w-0 flex-col gap-3 font-sans text-foreground" data-knowledge-deleted-page={(ours.listed ?? own.listed)?.state}>
        {both.length === 0 && <p className="text-label">{who('specs.knowledge.pages.deleted.cannot')}</p>}
        {isNone && (
          <EmptyWays icon={Trash2} heading={t('specs.knowledge.pages.deleted.none')} sentence={t('specs.knowledge.pages.deleted.intro', { count: KNOWLEDGE_DELETED_DAYS })} main={{ label: t('specs.knowledge.page.gone.back'), href: knowledgePath(where.orgSlug, where.projectKey) }} />
        )}
        {hasSome && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.pages.deleted.intro', { count: KNOWLEDGE_DELETED_DAYS })}</p>}
        {list(ours, false)}
        {hasOwn && (
          <section aria-labelledby="deleted-only-you" className="mt-3 flex min-w-0 flex-col gap-3" data-knowledge-deleted-own="">
            <h2 id="deleted-only-you" className="text-label font-semibold"><OnlyYouSign /></h2>
            {list(own, true)}
          </section>
        )}
      </div>
    </>
  )
}
