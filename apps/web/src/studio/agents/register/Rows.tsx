/**
 * The table of all agents (LIB-1): what each one may do, who answers for it, where it works and how it is. On a narrow page each row is a card
 * with the same parts, and the words of the columns stand before them.
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileWarning, FolderClosed } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRegistryItem, StudioRegistryOwn } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { ShellLink } from '../../../shell/ShellLink'
import { studioAgentPath, studioOutsideAgentPath, studioProjectPath } from '../../paths'
import { dollars } from '../../runtimes/runtime-words'
import { keyOfItem } from './filters'
import { DOES_WORDS, nameOfItem, ownerWords, reasonWords, shareWords, STATE_WORDS, stateWords, usedWords } from './registry-words'

/** Tags that a row shows. The rest is counted. */
const MOST = 4
const MARK = 'inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-label-sm font-medium'
const CHIP = `${MARK} border border-border bg-raised`

export const DoesMark = ({ does }: { does: keyof typeof DOES_WORDS }) => {
  const { t } = useTranslation()
  return <span className={`${MARK} ${DOES_WORDS[does].look}`} data-agent-does={does}>{t(DOES_WORDS[does].label)}</span>
}
export const OtherPlatform = () => {
  const { t } = useTranslation()
  return <span className={`${MARK} shrink-0 bg-accent-tint text-accent`} data-other-platform="">{t('studio.registry.otherPlatform')}</span>
}
export const Tag = ({ children }: { children: string }) => <span dir="auto" className={`${CHIP} min-w-0 wrap-anywhere`} data-agent-tag={children}>{written(children)}</span>

export function OwnerName({ owner }: Pick<StudioRegistryItem, 'owner'>) {
  const { t } = useTranslation()
  return <span dir="auto" className={`wrap-anywhere ${owner === null ? 'font-medium text-destructive' : ''}`} data-agent-owner={owner?.kind ?? 'nobody'}>{ownerWords(t, owner)}</span>
}

/** How it is, with why there was no answer. */
export function StateMark({ item, now }: { item: Pick<StudioRegistryItem, 'state' | 'sign' | 'heardAt' | 'kind'>; now: number }) {
  const { t } = useTranslation()
  const why = item.state === 'no_answer' ? reasonWords(t, item.sign, item.kind === 'outside') : null
  return (
    <span className="flex min-w-0 flex-col" data-agent-state={item.state}>
      <span className="flex min-w-0 items-baseline gap-1.5"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${STATE_WORDS[item.state].dot}`} /><span className="min-w-0 wrap-anywhere">{stateWords(t, item, now)}</span></span>
      {why && <span className="text-label-sm text-secondary wrap-anywhere">{why}</span>}
    </span>
  )
}

function Works({ agent }: Pick<StudioRegistryOwn, 'agent'>) {
  const { t } = useTranslation()
  const { places, release } = agent
  if (places.length === 0) return <>{release ? t('studio.registry.releasedOnly', { version: release.version }) : t('studio.registry.notReleased')}</>
  const [first, ...more] = places.toSorted((a, b) => Number(a.isTest) - Number(b.isTest))
  const { runtime, area, version, isTest } = first!
  return (
    <span dir="auto" className="flex min-w-0 flex-col wrap-anywhere">
      <span>{t(isTest ? 'studio.registry.placeForTests' : 'studio.registry.place', { runtime: written(runtime.name), area, version })}</span>
      {more.length > 0 && <span className="text-label-sm text-secondary">{t('studio.agents.more', { count: more.length, number: formatNumber(more.length) })}</span>}
    </span>
  )
}
/** "partner.test", or what stands there when it is no address of the web. */
export const hostOf = (address: string): string => (/^https?:\/\//i.test(address) && URL.canParse(address) ? new URL(address).host : address)

function Use({ item, now }: { item: StudioRegistryItem; now: number }) {
  const { t } = useTranslation()
  const { use, lastUsedAt, isUnused } = item
  if (!use) return <span className="text-secondary"><span aria-hidden="true">—</span><span className="sr-only">{t('studio.registry.noNumbers')}</span></span>
  return (
    <span className="flex min-w-0 flex-col tabular-nums" data-agent-runs={use.runs}>
      <span>{t('studio.registry.runs', { count: use.runs, number: formatNumber(use.runs) })}</span>
      {use.runs > 0 && <span className="text-label-sm text-secondary">{t('studio.registry.failedAndCost', { share: shareWords(use.failed, use.runs), cost: dollars(use.costUsd) })}</span>}
      <span className={`text-label-sm ${isUnused ? 'font-medium text-info' : 'text-secondary'}`} data-agent-unused={isUnused || undefined}>{usedWords(t, lastUsedAt, now)}</span>
    </span>
  )
}

/** One part of a row. On a narrow page the word of its column stands before it; for whoever hears the page the head of the table says it. */
const Cell = ({ label, children }: { label: string; children: ReactNode }) => (
  <td role="cell" className="col-start-2 flex min-w-0 gap-2 px-0 py-0.5 text-start align-top text-label-sm @min-[56rem]:table-cell @min-[56rem]:px-2.5 @min-[56rem]:py-3">
    <span aria-hidden="true" className="w-28 shrink-0 text-secondary @min-[56rem]:hidden">{label}</span>
    <div className="min-w-0 flex-1">{children}</div>
  </td>
)
const NONE = <span className="sr-only">–</span>

export interface RowsProps {
  items: readonly StudioRegistryItem[]
  orgSlug: string
  now: number
  /** The keys of those that are chosen. Null: this person changes nothing. */
  chosen: ReadonlySet<string> | null
  onChoose(keys: readonly string[], isChosen: boolean): void
  /** The folder stands at each agent, unless all of them lie in the same one. */
  showsFolder: boolean
}

function Row({ item, orgSlug, now, chosen, onChoose, showsFolder }: Omit<RowsProps, 'items'> & { item: StudioRegistryItem }) {
  const { t } = useTranslation()
  const key = keyOfItem(item)
  const name = nameOfItem(item)
  const isOwn = item.kind === 'own'
  const about = isOwn ? item.agent.description : null
  return (
    <tr role="row" className={`grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-t border-border px-3 py-3 first:border-t-0 @min-[56rem]:table-row @min-[56rem]:px-0 ${chosen?.has(key) ? 'bg-accent-tint' : 'hover:bg-sunken'}`} data-registry-row={key} data-row-state={item.state}>
      {chosen && (
        <td role="cell" className="row-span-7 align-top @min-[56rem]:table-cell @min-[56rem]:py-3 @min-[56rem]:ps-3">
          {!item.onlyLooks && <label className="grid size-6 place-items-center max-sm:size-8"><input type="checkbox" checked={chosen.has(key)} onChange={(event) => onChoose([key], event.target.checked)} aria-label={t('studio.registry.choose', { agent: name })} className="size-4" data-choose-agent="" /></label>}
        </td>
      )}
      <th role="rowheader" scope="row" className="col-start-2 min-w-0 pb-1 text-start align-top font-normal @min-[56rem]:table-cell @min-[56rem]:px-2.5 @min-[56rem]:py-3">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <ShellLink href={isOwn ? studioAgentPath(orgSlug, item.agent.project.id, item.agent.id) : studioOutsideAgentPath(orgSlug, item.outside.id)} dir="auto" className="inline-flex min-h-6 min-w-0 items-center text-label font-semibold wrap-anywhere hover:text-accent" data-agent-name="">{name}</ShellLink>
          {!isOwn && <OtherPlatform />}
        </span>
        {isOwn && item.agent.isBroken && <span className="flex min-w-0 items-start gap-1 text-label-sm text-destructive"><FileWarning aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{t('studio.registry.broken')}</span>}
        {about && <span dir="auto" className="line-clamp-2 text-label-sm text-secondary wrap-anywhere">{written(about)}</span>}
        {!isOwn && <span dir="auto" className="block text-label-sm text-secondary wrap-anywhere">{item.outside.cardAddress ? t('studio.registry.byCard', { platform: written(item.outside.platform) }) : written(item.outside.platform)}</span>}
        {isOwn && (
          <span className="block text-label-sm text-secondary wrap-anywhere">
            {t('studio.agents.ofProject')} <ShellLink href={studioProjectPath(orgSlug, item.agent.project.id)} dir="auto" className="inline-flex min-h-6 items-center text-accent hover:text-foreground" data-agent-project={item.agent.project.id}>{written(item.agent.project.title)}</ShellLink>
          </span>
        )}
      </th>
      <Cell label={t('studio.registry.column.does')}>{isOwn && item.agent.isBroken ? NONE : <DoesMark does={isOwn ? item.agent.does : item.outside.does} />}</Cell>
      <Cell label={t('studio.registry.column.owner')}><OwnerName owner={item.owner} /></Cell>
      <Cell label={t('studio.registry.column.tags')}>
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          {item.tags.slice(0, MOST).map((tag) => <Tag key={tag}>{tag}</Tag>)}
          {item.tags.length > MOST && <span className="text-label-sm text-secondary">{t('studio.agents.more', { count: item.tags.length - MOST, number: formatNumber(item.tags.length - MOST) })}</span>}
          {item.tags.length === 0 && NONE}
        </span>
        {showsFolder && item.folder && <span className="mt-1 flex min-w-0 items-start gap-1 text-label-sm text-secondary" data-agent-folder={item.folder.id}><FolderClosed aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span className="sr-only">{t('studio.registry.folder')}</span><span dir="auto" className="min-w-0 wrap-anywhere">{written(item.folder.name)}</span></span>}
      </Cell>
      <Cell label={t('studio.registry.column.place')}>{isOwn ? <Works agent={item.agent} /> : item.outside.address ? <span dir="auto" className="wrap-anywhere">{written(hostOf(item.outside.address))}</span> : NONE}</Cell>
      <Cell label={t('studio.registry.column.state')}><StateMark item={item} now={now} /></Cell>
      <Cell label={t('studio.registry.column.days')}><Use item={item} now={now} /></Cell>
    </tr>
  )
}

const COLUMNS = [
  // the agent has what the others leave
  ['studio.registry.column.agent', ''], ['studio.registry.column.does', '@min-[56rem]:w-42'], ['studio.registry.column.owner', '@min-[56rem]:w-[11%]'], ['studio.registry.column.tags', '@min-[56rem]:w-[13%]'],
  ['studio.registry.column.place', '@min-[56rem]:w-[11%]'], ['studio.registry.column.state', '@min-[56rem]:w-[13%]'], ['studio.registry.column.days', '@min-[56rem]:w-[10%]'],
] as const

export function Rows({ items, chosen, onChoose, ...row }: RowsProps) {
  const { t } = useTranslation()
  const box = useRef<HTMLInputElement>(null)
  const keys = items.filter(({ onlyLooks }) => !onlyLooks).map(keyOfItem)
  const count = keys.filter((key) => chosen?.has(key)).length
  const isAll = count > 0 && count === keys.length
  useEffect(() => {
    if (box.current) box.current.indeterminate = count > 0 && !isAll
  }, [count, isAll])
  return (
    <div className="@container min-w-0 rounded-xl border border-border bg-raised shadow-lift-1">
      {/* The roles stand here once more, because a table that is drawn as cards is no table for some screen readers */}
      <table role="table" aria-label={t('studio.agents.title')} className="block w-full min-w-0 @min-[56rem]:table @min-[56rem]:table-fixed" data-registry-rows={items.length}>
        <thead role="rowgroup" className="block @min-[56rem]:table-header-group">
          <tr role="row" className={`flex min-w-0 items-center border-b border-border text-label-sm text-secondary @min-[56rem]:table-row ${chosen ? 'px-3 py-1' : 'max-h-0 overflow-hidden border-b-0'} @min-[56rem]:max-h-none @min-[56rem]:px-0`}>
            {chosen && (
              <th role="columnheader" scope="col" className="text-start @min-[56rem]:w-11 @min-[56rem]:border-b @min-[56rem]:border-border @min-[56rem]:py-2 @min-[56rem]:ps-3">
                <label className="inline-flex min-h-6 items-center gap-3 font-medium max-sm:min-h-10"><span className="grid size-6 place-items-center max-sm:size-8"><input ref={box} type="checkbox" checked={isAll} onChange={() => onChoose(keys, !isAll)} aria-label={t('studio.registry.chooseAll')} className="size-4" data-choose-all="" /></span><span aria-hidden="true" className="@min-[56rem]:hidden">{t('studio.registry.chooseAll')}</span></label>
              </th>
            )}
            {COLUMNS.map(([name, width]) => <th key={name} role="columnheader" scope="col" className={`sr-only text-start font-medium @min-[56rem]:not-sr-only @min-[56rem]:table-cell @min-[56rem]:border-b @min-[56rem]:border-border @min-[56rem]:px-2.5 @min-[56rem]:py-2 ${width}`}>{t(name)}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block min-w-0 @min-[56rem]:table-row-group">{items.map((item) => <Row key={keyOfItem(item)} item={item} chosen={chosen} onChoose={onChoose} {...row} />)}</tbody>
      </table>
    </div>
  )
}
