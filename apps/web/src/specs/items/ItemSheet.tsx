/**
 * A work item in the side sheet beside its list (UIK-2, behind `useNewScreens()`): what the row has shows at once, and what
 * the item says follows with the answer of the server. For now it is to read; everything a person can do with an item is on its page
 * (**Open as a page**), until WRK-1 brings the page's content here.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, WorkItemDetail, WorkItemListItem } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { nameProps } from '../../shell/display'
import { CommentMarkdown } from '../comments/markdown'
import { SkeletonRows } from '../components/parts'
import { SideSheet, type SheetContent } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { ITEM_KEY_PATTERN, workItemPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { projectKeyOf, type TableLookups } from '../views/cells'
import { workItemProblem } from './errors'
import { assigneeWords, PRIORITY_KEYS } from './model'
import { statusLabel } from './statuses'

export const itemSheet = (key: string): SheetRef => ({ kind: 'item', id: key })

export interface ItemSheetProps {
  sheet: SheetRef
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  lookups: TableLookups
  /** The item as its row has it: null when the list does not show it. */
  row: WorkItemListItem | null
  before: SheetRef | null
  after: SheetRef | null
}

type Read = { key: string; item: WorkItemDetail | null; problem: SpecsProblem | null; isGone: boolean; isReading: boolean }

export function ItemSheet({ sheet, org, project, client, lookups, row, before, after }: ItemSheetProps) {
  const { t } = useTranslation()
  const key = sheet.id
  const [kept, setRead] = useState<Read | null>(null)
  const read = kept?.key === key ? kept : null
  const wanted = useRef(key)
  wanted.current = key
  const load = useCallback(async () => {
    // Somebody typed or cut the address: the platform would answer that this is no key
    if (!ITEM_KEY_PATTERN.test(key)) return setRead({ key, item: null, problem: null, isGone: true, isReading: false })
    setRead((was) => (was?.key === key ? { ...was, isReading: true } : { key, item: null, problem: null, isGone: false, isReading: true }))
    let next: Partial<Read>
    try {
      next = { item: await client.call('specs.workItems.get', { params: { orgId: org.orgId, key } }), problem: null, isGone: false }
    } catch (error) {
      const problem = workItemProblem(error)
      next = problem.gone || problem.notAllowed ? { item: null, isGone: true } : { problem }
    }
    if (wanted.current === key) setRead((was) => ({ key, item: null, problem: null, isGone: false, ...was, ...next, isReading: false }))
  }, [client, org.orgId, key])
  useEffect(() => void load(), [load])
  useProjectEvents(org.orgId, project.id, () => void load())

  const item = read?.item ?? null
  // A change in the list shows here at once: its row has it before the item is read again
  const known = item && row && row.version >= item.version ? { ...item, ...row } : (item ?? row)
  let is: SheetContent = known ? 'ready' : 'loading'
  if (read?.isGone) is = 'missing'
  else if (read?.problem && !item) is = { problem: read.problem, onRetry: () => void load(), isRetrying: read.isReading }
  const phase = known?.phaseId ? lookups.phases.find((one) => one.id === known.phaseId)?.name : null
  return (
    <SideSheet
      sheet={sheet}
      startWidth="wide"
      is={is}
      title={
        <>
          <span className="text-muted-foreground">{key}</span>
          {known?.status && <span className="ms-2 inline-flex items-center rounded-full bg-accent-tint px-2 py-0.5 text-label-sm font-medium text-accent" data-sheet-status={known.status}>{statusLabel(t, { status: known.status, statusName: known.statusName ?? null })}</span>}
          <span className="sr-only"> {known?.title}</span>
        </>
      }
      before={before}
      after={after}
      openFull={workItemPath(org.slug, projectKeyOf(key), key)}
    >
      {known && (
        <div className="@container flex min-h-full flex-col">
          <div className="flex flex-1 flex-col @2xl:flex-row">
            <div className="flex min-w-0 flex-col gap-4 p-5 @2xl:flex-1" data-item-sheet-text="">
              <h3 className="text-xl font-semibold tracking-tight wrap-anywhere" {...nameProps(known.title ?? '')} />
              {item ? <ItemText item={item} /> : <SkeletonRows rows={3} />}
            </div>
            <dl className="flex shrink-0 flex-col gap-3 border-border p-5 text-label-sm max-@2xl:border-t @2xl:w-56 @2xl:border-s @2xl:bg-sunken" data-item-sheet-fields="">
              <Field name={t('specs.workItems.field.assignee')}>{(known.assigneeId && assigneeWords(known, t)) || t('specs.workItems.unassigned')}</Field>
              {known.priority && <Field name={t('specs.workItems.field.priority')}>{t(PRIORITY_KEYS[known.priority])}</Field>}
              {phase && <Field name={t('specs.workItems.field.phase')}>{phase}</Field>}
            </dl>
          </div>
        </div>
      )}
    </SideSheet>
  )
}

function ItemText({ item }: { item: WorkItemDetail }) {
  const { t } = useTranslation()
  const { purpose, acceptance, outOfScope } = item.description
  return (
    <>
      {purpose && <CommentMarkdown body={purpose} mentionLabel={(name) => name} />}
      {acceptance.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="text-label font-semibold">{t('specs.workItems.field.acceptance')}</h4>
          <CommentMarkdown body={acceptance.map((line) => `- ${line}`).join('\n')} mentionLabel={(name) => name} />
        </section>
      )}
      {outOfScope && (
        <section className="flex flex-col gap-2">
          <h4 className="text-label font-semibold">{t('specs.workItems.field.outOfScope')}</h4>
          <CommentMarkdown body={outOfScope} mentionLabel={(name) => name} />
        </section>
      )}
    </>
  )
}

const Field = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex gap-3">
    <dt className="w-20 shrink-0 text-muted-foreground">{name}</dt>
    <dd className="min-w-0 font-medium wrap-anywhere">{children}</dd>
  </div>
)
