/**
 * A work item in the side sheet beside its list (WRK-1), with everything that its page has: what the row
 * knows shows at once, and the rest (`WorkItemContent`) as soon as the server answers.
 *
 * - The sheet stays while the person goes from item to item; only what is in it is drawn anew. What was begun in each of them is
 *   kept (`item-memory.ts`) until the sheet closes, which asks once.
 * - A change that is refused after the person went on is said here, or above the list when the sheet is closed by then, with the way
 *   back to it.
 * - An item of another project ("My work", or a link that somebody sent) reads that project itself: its rights, people and phases.
 * - The code of the content is as much as the list itself. It is fetched a moment after the list, and at once when the address
 *   names an item (#2286).
 * - `stray`: the list keeps the item in its row although a change put it elsewhere (`TableStore.hold`), and the sheet says so.
 */
import { useCallback, useLayoutEffect, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, WorkItemDetail, WorkItemListItem } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { OnItsWay, partCode, SHEET_AHEAD_MS, useFetchedAhead, useOnDemand } from '../components/on-demand'
import { MoreMenu } from '../components/PageBar'
import { SkeletonRows } from '../components/parts'
import { SHEET_BUTTON, SideSheet } from '../components/SideSheet'
import { closeSheet, openSheet, type SheetRef } from '../components/sheet-address'
import { useSpecsProject, type SpecsClient } from '../hooks/useSpecsProject'
import { ITEM_KEY_PATTERN, workItemPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { projectKeyOf } from '../views/cells'
import type { Stray } from '../views/model/sections'
import { handOn } from '../components/walk/sources'
import { workItemProblem } from './errors'
import { STATE_TONES } from './item-fields'
import { useMemoriesNow, type ItemMemories, type LeftBehind } from './item-memory'
import { ItemLinksContext, itemSheet } from './ItemLink'
import { statusLabel } from './statuses'
import { useItemLookups, type ItemLookups } from './use-item-lookups'
import type { ItemParts, WorkItemContentProps } from './WorkItemContent'

const contentCode = partCode(() => import('./WorkItemContent'))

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
  /** The items of the list in their order: the page of the item goes on through them (EAS-3). */
  inOrder?: readonly Pick<WorkItemListItem, 'key' | 'title'>[]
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
  useFetchedAhead(contentCode, itemKey === null, SHEET_AHEAD_MS)
  const { isBegun, refused } = useMemoriesNow(memories)
  const [last, setReport] = useState<Report | null>(null)
  const [deleted, setDeleted] = useState<{ key: string; next: SheetRef | null } | null>(null)
  /** Where the item puts its state and its menu in the line of the sheet. */
  const [chipPlace, setChipPlace] = useState<HTMLElement | null>(null)
  const [menuPlace, setMenuPlace] = useState<HTMLElement | null>(null)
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
  const handed = props.inOrder && handOn(props.inOrder.map(({ key, title }) => ({ id: key, key, title: title ?? '' })), itemKey)
  const itemsProject = projectKeyOf(itemKey)
  const content: Omit<ContentProps, 'project' | 'lookups'> = {
    org, itemKey, client, row, memories, onReport, chipPlace, menuPlace,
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
          <span className="sr-only"> {known?.title}</span>
        </>
      }
      beside={
        <span className="flex min-w-0 shrink-[99] items-center" data-sheet-status={known?.status}>
          <span ref={setChipPlace} className="contents" />
          {/* What the row knows, until the item is there and can be changed */}
          {!report?.item && row?.status && <span className="item-state" data-tone={STATE_TONES[row.status]}><span className="truncate">{statusLabel(t, { status: row.status, statusName: row.statusName ?? null })}</span></span>}
        </span>
      }
      actions={<span ref={setMenuPlace} className="contents" />}
      before={props.before}
      after={props.after}
      openFull={workItemPath(org.slug, itemsProject, itemKey)}
      {...(handed ? { openFullState: handed } : {})}
      isUnsaved={isBegun}
      keepsText
      {...(deleted?.key === itemKey ? { focusNext: deleted.next } : {})}
      onClose={() => memories.forget()}
    >
      <div className="flex min-h-full min-w-0 flex-col gap-4 p-4 sm:p-5 [&>.item-screen]:flex-1" aria-busy={report?.is !== 'ready'} data-item-sheet-text={report?.is ?? 'loading'}>
        {behind}
        {props.stray && <Notice tone="info"><span data-item-stray={props.stray}>{t(STRAY_WORDS[props.stray])}</span></Notice>}
        {!report?.item && row?.title !== undefined && <h3 className="item-title" data-item-sheet-title="" {...nameProps(row.title, 300)} />}
        <ItemLinksContext.Provider value="sheet">
          {project && props.lookups && project.key === itemsProject ? <Content key={itemKey} {...content} project={project} lookups={props.lookups} {...(props.onProjectChanged ? { onProjectChanged: props.onProjectChanged } : {})} /> : <OfOtherProject key={itemsProject} {...content} projectKey={itemsProject} />}
        </ItemLinksContext.Provider>
      </div>
    </SideSheet>
  )
}

interface ContentProps extends Omit<WorkItemContentProps, 'children' | 'memory' | 'heading'> {
  memories: ItemMemories
  chipPlace: HTMLElement | null
  menuPlace: HTMLElement | null
  onReport(report: Report): void
}

function Content({ memories, onReport, chipPlace, menuPlace, ...props }: ContentProps) {
  const { t } = useTranslation()
  const part = useOnDemand(contentCode)
  if (!part.code) return part.problem ? <OnItsWay part={part} /> : <SkeletonRows rows={6} label={t('specs.workItems.page.loading')} />
  return (
    <part.code.WorkItemContent {...props} memory={memories.of(props.itemKey)} heading={3}>
      {(parts) => <InSheet itemKey={props.itemKey} parts={parts} onReport={onReport} chipPlace={chipPlace} menuPlace={menuPlace} />}
    </part.code.WorkItemContent>
  )
}

function InSheet({ itemKey: key, parts: { item, is, body, state: itemState, menu }, onReport, chipPlace, menuPlace }: { itemKey: string; parts: ItemParts } & Pick<ContentProps, 'onReport' | 'chipPlace' | 'menuPlace'>) {
  const { t } = useTranslation()
  const [state, problem] = typeof is === 'object' ? (['failed', is.problem] as const) : [is, null]
  useLayoutEffect(() => {
    onReport({ key, is: state, problem, item })
    // A problem comes with its state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onReport, key, state, item])
  return (
    <>
      {chipPlace && itemState && createPortal(itemState.chip, chipPlace)}
      {menuPlace && item && createPortal(<MoreMenu menu={menu} className={SHEET_BUTTON} data={{ 'data-item-menu': '' }} />, menuPlace)}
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
