/**
 * A work item in the side sheet beside its list (WRK-1, behind `useNewScreens()`), with everything that its page has: what the row
 * knows shows at once, and the rest (`WorkItemContent`) as soon as the server answers.
 *
 * - The sheet stays while the person goes from item to item; only what is in it is drawn anew. What was begun in each of them is
 *   kept (`item-memory.ts`) until the sheet closes, which asks once.
 * - A change that is refused after the person went on is said here, or above the list when the sheet is closed by then, with the way
 *   back to it.
 * - An item of another project ("My work", or a link that somebody sent) reads that project itself: its rights, people and phases.
 * - `stray`: the list keeps the item in its row although a change put it elsewhere (`TableStore.hold`), and the sheet says so.
 */
import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, WorkItemDetail, WorkItemListItem } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows } from '../components/parts'
import { SideSheet } from '../components/SideSheet'
import { closeSheet, openSheet, type SheetRef } from '../components/sheet-address'
import { useSpecsProject, type SpecsClient } from '../hooks/useSpecsProject'
import { ITEM_KEY_PATTERN, workItemPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { projectKeyOf } from '../views/cells'
import type { Stray } from '../views/model/sections'
import { workItemProblem } from './errors'
import { useMemoriesNow, type ItemMemories, type LeftBehind } from './item-memory'
import { ItemLinksContext, itemSheet } from './ItemLink'
import { statusLabel } from './statuses'
import { useItemLookups, type ItemLookups } from './use-item-lookups'
import { WorkItemContent, type ItemParts, type WorkItemContentProps } from './WorkItemContent'

export interface ItemSheetProps {
  /** The item that is open; null: none. */
  itemKey: string | null
  /** What was begun in the items of the list (`useItemMemories`). */
  memories: ItemMemories
  org: CurrentOrg
  client: SpecsClient
  /** The project of the list with what the list knows of it; null: a list of several projects. */
  project: SpecProjectDetail | null
  lookups: ItemLookups | null
  /** The item as its row has it: null when the list does not show it. */
  row: WorkItemListItem | null
  before: SheetRef | null
  after: SheetRef | null
  stray?: Stray | null
  /** The item was read or changed here: its row shows it. */
  onRead?(item: WorkItemDetail): void
  /** Something of the list's project changed, such as its statuses. A list that hears of it itself leaves this out. */
  onProjectChanged?(): void
  /** The item is not there any more, or not for this person. */
  onGone?(key: string): void
}

/** What the content says of the item to the sheet around it. */
interface Report {
  key: string
  is: 'loading' | 'ready' | 'missing' | 'failed'
  problem: SpecsProblem | null
  item: WorkItemDetail | null
}

const STRAY_WORDS: Record<Stray, string> = { filter: 'specs.workItems.sheet.strayFilter', place: 'specs.workItems.sheet.strayPlace' }

export function ItemSheet(props: ItemSheetProps) {
  const { itemKey, memories, org, client, project, row, onGone } = props
  const { t } = useTranslation()
  const { isBegun, refused } = useMemoriesNow(memories)
  const [last, setReport] = useState<Report | null>(null)
  const [deleted, setDeleted] = useState<{ key: string; next: SheetRef | null } | null>(null)
  const onReport = useCallback((next: Report) => setReport((was) => (was && was.key === next.key && was.is === next.is && was.item === next.item ? was : next)), [])
  // Somebody typed or cut the address: the platform would answer that this is no key
  const isKey = itemKey !== null && ITEM_KEY_PATTERN.test(itemKey)
  const report = last?.key === itemKey ? last : null
  const isMissing = !isKey || report?.is === 'missing'
  useLayoutEffect(() => {
    if (itemKey !== null && isMissing) onGone?.(itemKey)
    // Said once for each item
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, isMissing])

  const left = refused.filter(({ key }) => key !== itemKey)
  const behind = left.length > 0 && <Behind left={left} memories={memories} />
  if (itemKey === null) return behind || null

  const known = report?.item ?? row
  const itemsProject = projectKeyOf(itemKey)
  const content: Omit<ContentProps, 'project' | 'lookups'> = {
    org, itemKey, client, row, memories, onReport,
    ...(props.onRead ? { onRead: props.onRead } : {}),
    onDeleted: () => {
      // At once: the question before leaving would still count what was begun in it
      flushSync(() => {
        memories.of(itemKey).forget()
        setDeleted({ key: itemKey, next: props.after ?? props.before })
      })
      closeSheet()
      onGone?.(itemKey)
    },
  }
  return (
    <SideSheet
      sheet={itemSheet(itemKey)}
      startWidth="wide"
      is={isMissing ? 'missing' : report?.problem ? { problem: report.problem, onRetry: () => setReport(null) } : 'ready'}
      title={
        <>
          <span className="text-muted-foreground">{itemKey}</span>
          {known?.status && <span className="ms-2 inline-flex items-center rounded-full bg-accent-tint px-2 py-0.5 text-label-sm font-medium text-accent" data-sheet-status={known.status}>{statusLabel(t, { status: known.status, statusName: known.statusName ?? null })}</span>}
          <span className="sr-only"> {known?.title}</span>
        </>
      }
      before={props.before}
      after={props.after}
      openFull={workItemPath(org.slug, itemsProject, itemKey)}
      isUnsaved={isBegun}
      keepsText
      {...(deleted?.key === itemKey ? { focusNext: deleted.next } : {})}
      onClose={() => memories.forget()}
    >
      <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-5" aria-busy={report?.is !== 'ready'} data-item-sheet-text={report?.is ?? 'loading'}>
        {behind}
        {props.stray && <Notice tone="info"><span data-item-stray={props.stray}>{t(STRAY_WORDS[props.stray])}</span></Notice>}
        {known?.title !== undefined && <h3 className="text-xl font-semibold tracking-tight wrap-anywhere" data-item-sheet-title="" {...nameProps(known.title, 300)} />}
        <ItemLinksContext.Provider value="sheet">
          {project && props.lookups && project.key === itemsProject ? <Content key={itemKey} {...content} project={project} lookups={props.lookups} {...(props.onProjectChanged ? { onProjectChanged: props.onProjectChanged } : {})} /> : <OfOtherProject key={itemsProject} {...content} projectKey={itemsProject} />}
        </ItemLinksContext.Provider>
      </div>
    </SideSheet>
  )
}

interface ContentProps extends Omit<WorkItemContentProps, 'children' | 'memory'> {
  memories: ItemMemories
  onReport(report: Report): void
}

function Content({ memories, onReport, ...props }: ContentProps) {
  return (
    <WorkItemContent {...props} memory={memories.of(props.itemKey)}>
      {(parts) => <InSheet itemKey={props.itemKey} parts={parts} onReport={onReport} />}
    </WorkItemContent>
  )
}

function InSheet({ itemKey: key, parts: { item, is, buttons, body }, onReport }: { itemKey: string; parts: ItemParts; onReport(report: Report): void }) {
  const { t } = useTranslation()
  const [state, problem] = typeof is === 'object' ? (['failed', is.problem] as const) : [is, null]
  useLayoutEffect(() => {
    onReport({ key, is: state, problem, item })
    // A problem comes with its state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onReport, key, state, item])
  return (
    <>
      {item && buttons}
      {body}
      {is === 'loading' && <SkeletonRows rows={6} label={t('specs.workItems.page.loading')} />}
    </>
  )
}

function OfOtherProject({ projectKey, ...content }: Omit<ContentProps, 'project' | 'lookups'> & { projectKey: string }) {
  const { t } = useTranslation()
  const { state } = useSpecsProject(content.org.orgId, projectKey, content.client)
  const { itemKey: key, onReport } = content
  useLayoutEffect(() => {
    if (state.status === 'notFound') onReport({ key, is: 'missing', problem: null, item: null })
    if (state.status === 'error') onReport({ key, is: 'failed', problem: workItemProblem(state.error), item: null })
  }, [state, key, onReport])
  if (state.status === 'ready') return <WithLookups {...content} project={state.project} />
  return <SkeletonRows rows={6} label={t('specs.workItems.page.loading')} />
}

function WithLookups(content: Omit<ContentProps, 'lookups'>) {
  const { lookups, reload } = useItemLookups(content.client, content.org.orgId, content.project)
  return <Content key={content.itemKey} {...content} lookups={lookups} onProjectChanged={reload} />
}

/** The items whose last change was refused while the person was elsewhere. */
export function Behind({ left, memories }: { left: readonly LeftBehind[]; memories: ItemMemories }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col gap-2">
      {left.map(({ key, problem }) => (
        <li key={key} className="flex flex-col gap-2 rounded-md border border-border p-2" data-item-left-behind={key}>
          <Notice>{t('specs.workItems.sheet.leftBehind', { key })} {t(problem.key, problem.values)}</Notice>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton className="!px-3 text-label-sm" onClick={() => openSheet(itemSheet(key))}>{t('specs.workItems.sheet.backTo', { key })}</SecondaryButton>
            <SecondaryButton className="!px-3 text-label-sm" onClick={() => memories.of(key).forget()} aria-label={t('specs.workItems.sheet.giveUp', { key })}>{t('specs.workItems.page.discard')}</SecondaryButton>
          </div>
        </li>
      ))}
    </ul>
  )
}
