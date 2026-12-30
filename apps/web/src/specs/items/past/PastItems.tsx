/**
 * PAS-2: the items of the past work, one quiet line each: the title, the feature it made (a press on it, and one on the right name, corrects
 * it), that it is done, what it was written from and when. The rows, their keys, choosing several and the menu are `RowList`'s.
 */
import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRightLeft, CircleCheck, FolderInput, List, Pencil, Split, Trash2, Undo2 } from 'lucide-react'
import type { PastWorkItem } from '@nexgile/platform-client'
import { formatDate } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import type { RowAction, RowWords } from '../../components/ListRow'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { RowList } from '../../components/RowList'
import { openSheet } from '../../components/sheet-address'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { workItemPath } from '../../paths'
import { FeatureCell } from './FeatureCell'
import { ITEM_SHEET, mayCorrect, pastWorkProblem, seenOf, sourceBrief, sourceWords, type PastShow } from './model'
import { usePastItems, type FeatureChoice, type PastParams, type Send } from './use-past-work'

/** What can be done with one item, in a dialog of the page. */
export type ItemTask = 'rename' | 'feature' | 'move' | 'divide'

export interface ItemsPlace {
  orgSlug: string
  projectKey: string
  client: SpecsClient
  params: PastParams
  round: number
  /** The rights and what is under way: nobody corrects while it is read. */
  canCorrect: boolean
  features: readonly FeatureChoice[] | null
  askFeatures(): void
  /** What is chosen, over all phases; the items themselves with the version that was seen are in `known`. */
  chosen: ReadonlySet<string>
  onChosen(chosen: ReadonlySet<string>): void
  known: MutableRefObject<Map<string, PastWorkItem>>
  send: Send
  onTask(task: ItemTask, items: readonly PastWorkItem[]): void
  onSaid(words: string): void
  onRefused(problem: ReturnType<typeof pastWorkProblem>): void
}

const DONE = 'inline-flex items-center rounded-md border border-transparent bg-success-tint px-1.5 py-0.5 text-label-sm font-medium text-success'

/** A refused action of a row: the row says why. */
class Refused extends Error {
  constructor(readonly problem: ReturnType<typeof pastWorkProblem>) {
    super(problem.key)
  }
}
const problemOf = (error: unknown) => (error instanceof Refused ? error.problem : pastWorkProblem(error))

export function PastItems({ place, which, label, labelledBy }: { place: ItemsPlace; which: { phase: string } | { show: Exclude<PastShow, ''> }; label?: string; labelledBy?: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { list, reads } = usePastItems(place.client, place.params, which, place.round)
  const latest = useRef(place)
  latest.current = place
  const items = list.status === 'ready' ? list.page.items : null
  const { known, canCorrect, features, askFeatures } = place
  useEffect(() => {
    for (const item of items ?? []) known.current.set(item.id, item)
  }, [items, known])

  const correct = useCallback(async (change: Parameters<Send>[0], said?: string) => {
    const problem = await latest.current.send(change)
    if (problem) throw new Refused(problem)
    if (said) latest.current.onSaid(said)
  }, [])

  const rowOf = useCallback((item: PastWorkItem): RowWords => {
    const { orgSlug, projectKey, onTask } = latest.current
    const open = () => openSheet({ kind: ITEM_SHEET, id: item.id })
    const seen = seenOf(item)
    const canChange = canCorrect && mayCorrect(item)
    const actions: (RowAction | false)[] = [
      { id: 'sources', label: t('specs.pastWork.item.sources'), icon: List, run: open },
      canChange && { id: 'rename', label: t('specs.pastWork.item.rename'), icon: Pencil, run: () => onTask('rename', [item]) },
      canChange && { id: 'feature', label: t('specs.pastWork.item.feature'), icon: ArrowRightLeft, run: () => onTask('feature', [item]) },
      canChange && { id: 'move', label: t('specs.pastWork.item.move'), icon: FolderInput, run: () => onTask('move', [item]) },
      canChange && item.sourcesTotal > 1 && { id: 'divide', label: t('specs.pastWork.item.divide'), icon: Split, run: () => onTask('divide', [item]) },
      canChange && { id: 'take-out', label: t('specs.pastWork.item.takeOut'), icon: Trash2, danger: true, apart: true, run: () => correct({ change: 'take_out', items: [seen] }, t('specs.pastWork.said.takenOut', { count: 1 })) },
      canCorrect && item.takenOut && { id: 'put-back', label: t('specs.pastWork.item.putBack'), icon: Undo2, run: () => correct({ change: 'put_back', items: [seen] }, t('specs.pastWork.said.putBack', { count: 1 })) },
    ]
    const criteria = item.requirement && item.requirement.criteria > 0 ? t('specs.pastWork.item.criteria', { count: item.requirement.criteria, done: item.requirement.withCode }) : null
    const sources = sourceWords(item, t, locale)
    const day = formatDate(item.to, { locale })
    const row = {
      id: item.id,
      name: item.workItem ? `${item.workItem.key} ${item.title}` : item.title,
      told: [item.feature?.name, sources, day, criteria].filter(Boolean).join(', '),
      symbol: <CircleCheck />,
      chips: [
        <FeatureCell key="feature" item={item} canChange={canChange} features={features} onAsk={askFeatures} onChoose={async (feature) => {
          const problem = await latest.current.send({ change: 'feature', items: [seen], feature })
          if (problem) latest.current.onRefused(problem)
        }} />,
        <span key="done" className="flex min-w-0 items-center gap-1">
          <span className={DONE}>{t('specs.workItems.status.done')}</span>
          {criteria && <span className="hidden rounded-md bg-foreground/5 px-1.5 py-0.5 text-label-sm @2xl:inline" data-past-criteria="">{criteria}</span>}
        </span>,
      ],
      facts: [sourceBrief(item, t, locale), day] as const,
      brief: day,
      actions: actions.filter((a) => a !== false),
    } as const
    return item.workItem ? { ...row, href: workItemPath(orgSlug, projectKey, item.workItem.key) } : { ...row, onOpen: open }
  }, [t, locale, canCorrect, features, askFeatures, correct])

  const canChoose = canCorrect && (items ?? []).some(mayCorrect)
  const choosing = useMemo(() => (canChoose ? { chosen: place.chosen, onChosen: place.onChosen } : {}), [canChoose, place.chosen, place.onChosen])
  if (list.status === 'loading') return <SkeletonRows rows={3} label={t('specs.pastWork.loadingItems')} />
  if (list.status === 'error') return <SpecsProblemNotice problem={pastWorkProblem(list.error, locale)} onRetry={() => void reads.load()} />
  const { page, loadingMore, moreError } = list
  if (page.items.length === 0) return <p className="px-2.5 py-2 text-label-sm text-muted-foreground" data-past-none="">{t('specs.pastWork.noItems')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <RowList items={page.items} rowOf={rowOf} {...(labelledBy ? { labelledBy } : { label: label ?? '' })} {...choosing} problemOf={problemOf} className="past-rows" />
      {moreError !== null && moreError !== undefined && <SpecsProblemNotice problem={pastWorkProblem(moreError, locale)} onRetry={() => void reads.loadMore()} />}
      {page.nextCursor !== null && <SecondaryButton className="self-start" disabled={loadingMore} onClick={() => void reads.loadMore()} data-past-more="">{t(loadingMore ? 'specs.pastWork.loadingItems' : 'specs.pastWork.more')}</SecondaryButton>}
    </div>
  )
}
