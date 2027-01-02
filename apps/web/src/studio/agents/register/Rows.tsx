/**
 * The table of all agents (LIB-1): what each one may do, who answers for it, where it works and how it is. On a narrow page each row is a card
 * with the same parts, and the words of the columns stand before them.
 */
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { FileWarning, FolderClosed } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRegistryColumn, StudioRegistryItem, StudioRegistryList, StudioRegistryOwn } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { ShellLink } from '../../../shell/ShellLink'
import { studioAgentPath, studioOutsideAgentPath, studioProjectPath } from '../../paths'
import { dollars } from '../../runtimes/runtime-words'
import { NoteValue } from './AgentNotes'
import { languageWords } from './filter-words'
import { keyOfItem } from './filters'
import { MARK } from './marks'
import { columnWords, noteOf } from './note-words'
import { DOES_WORDS, nameOfItem, ownerWords, reasonWords, shareWords, STATE_WORDS, stateWords, usedWords } from './registry-words'

/** Tags that a row shows. The rest is counted. */
const MOST = 4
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
const Cell = ({ label, column, children }: { label: string; column: string; children: ReactNode }) => (
  <td role="cell" data-cell={column} className="col-start-2 flex min-w-0 gap-2 px-0 py-0.5 text-start align-top text-label-sm @min-[56rem]:table-cell @min-[56rem]:px-2.5 @min-[56rem]:py-3">
    <span aria-hidden="true" className="w-28 shrink-0 text-secondary @min-[56rem]:hidden">{label}</span>
    <div className="min-w-0 flex-1">{children}</div>
  </td>
)
const NONE = <span className="sr-only">–</span>

const Does = ({ item }: { item: StudioRegistryItem }) => (item.kind === 'own' && item.agent.isBroken ? NONE : <DoesMark does={item.kind === 'own' ? item.agent.does : item.outside.does} />)
function Tags({ tags }: Pick<StudioRegistryItem, 'tags'>) {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {tags.slice(0, MOST).map((tag) => <Tag key={tag}>{tag}</Tag>)}
      {tags.length > MOST && <span className="text-label-sm text-secondary">{t('studio.agents.more', { count: tags.length - MOST, number: formatNumber(tags.length - MOST) })}</span>}
      {tags.length === 0 && NONE}
    </span>
  )
}

export interface RowsProps {
  items: readonly StudioRegistryItem[]
  orgSlug: string
  now: number
  /** The keys of those that are chosen. Null: this person changes nothing. */
  chosen: ReadonlySet<string> | null
  onChoose(keys: readonly string[], isChosen: boolean): void
  /** The folder stands at each agent, unless all of them lie in the same one. */
  showsFolder: boolean
  /** The columns that the person has chosen. Null: the usual ones. */
  chosenColumns: readonly StudioRegistryColumn[] | null
  said: Pick<StudioRegistryList, 'choices' | 'fields'>
}

interface Column {
  key: string
  label: string
  width: string
  /** For a chosen column: so wide it is, in rem. */
  rem?: number
  cell(item: StudioRegistryItem): ReactNode
}

interface RowProps extends Pick<RowsProps, 'orgSlug' | 'onChoose'> {
  item: StudioRegistryItem
  /** Null: this person changes nothing. */
  isChosen: boolean | null
  columns: readonly Column[]
}

/** A list can have a thousand of them. To choose one draws this one again, and not the others: on a slow computer that took half a second. */
const Row = memo(function Row({ item, orgSlug, isChosen, onChoose, columns }: RowProps) {
  const { t } = useTranslation()
  const key = keyOfItem(item)
  const name = nameOfItem(item)
  const isOwn = item.kind === 'own'
  const about = isOwn ? item.agent.description : null
  return (
    <tr role="row" className={`grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-t border-border px-3 py-3 first:border-t-0 @min-[56rem]:table-row @min-[56rem]:px-0 ${isChosen ? 'bg-accent-tint' : 'hover:bg-sunken'}`} data-registry-row={key} data-row-state={item.state}>
      {isChosen !== null && (
        <td role="cell" style={{ gridRow: `span ${columns.length + 1}` }} className="align-top @min-[56rem]:table-cell @min-[56rem]:py-3 @min-[56rem]:ps-3">
          {!item.onlyLooks && <label className="grid size-6 place-items-center max-sm:size-8"><input type="checkbox" checked={isChosen} onChange={(event) => onChoose([key], event.target.checked)} aria-label={t('studio.registry.choose', { agent: name })} className="size-4" data-choose-agent="" /></label>}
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
      {columns.map(({ key: column, label, cell }) => <Cell key={column} label={label} column={column}>{cell(item)}</Cell>)}
    </tr>
  )
})

/** The usual columns, for whoever has chosen no others. */
function usualColumns(t: TFunction, now: number, showsFolder: boolean): Column[] {
  const none = NONE
  return [
    { key: 'does', label: t('studio.registry.column.does'), width: '@min-[56rem]:w-42', cell: (item) => <Does item={item} /> },
    { key: 'owner', label: t('studio.registry.column.owner'), width: '@min-[56rem]:w-[11%]', cell: ({ owner }) => <OwnerName owner={owner} /> },
    {
      key: 'tags', label: t('studio.registry.column.tags'), width: '@min-[56rem]:w-[13%]',
      cell: ({ tags, folder }) => <><Tags tags={tags} />{showsFolder && folder && <span className="mt-1 flex min-w-0 items-start gap-1 text-label-sm text-secondary" data-agent-folder={folder.id}><FolderClosed aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span className="sr-only">{t('studio.registry.folder')} </span><span dir="auto" className="min-w-0 wrap-anywhere">{written(folder.name)}</span></span>}</>,
    },
    { key: 'place', label: t('studio.registry.column.place'), width: '@min-[56rem]:w-[11%]', cell: (item) => (item.kind === 'own' ? <Works agent={item.agent} /> : item.outside.address ? <span dir="auto" className="wrap-anywhere">{written(hostOf(item.outside.address))}</span> : none) },
    { key: 'state', label: t('studio.registry.column.state'), width: '@min-[56rem]:w-[13%]', cell: (item) => <StateMark item={item} now={now} /> },
    { key: 'days', label: t('studio.registry.column.days'), width: '@min-[56rem]:w-[10%]', cell: (item) => <Use item={item} now={now} /> },
  ]
}

const Dash = ({ words }: { words: string }) => <span className="text-secondary"><span aria-hidden="true">–</span><span className="sr-only">{words}</span></span>

/** "1.8.0", and whether a newer release is there. */
function Version({ item: { facts } }: { item: StudioRegistryItem }) {
  const { t } = useTranslation()
  if (!facts) return <Dash words={t('studio.registry.notKnown')} />
  if (facts.versions.length === 0) return <>{t('studio.registry.notReleased')}</>
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1" data-agent-versions={facts.versions.join(' ')}>
      <span className="wrap-anywhere">{facts.versions.map((version) => written(version)).join(', ')}</span>
      {facts.newer !== null && <span className={`${MARK} bg-info-tint text-info`} data-agent-newer={facts.newer}>{t('studio.registry.newer', { version: written(facts.newer) })}</span>}
    </span>
  )
}

/** The columns that a person has chosen, in their order. */
function chosenColumns(t: TFunction, now: number, columns: readonly StudioRegistryColumn[], said: Pick<StudioRegistryList, 'choices' | 'fields'>, orgSlug: string): Column[] {
  const none = <Dash words={t('studio.registry.notKnown')} />
  const each = (group: 'starts' | 'answer' | 'can') => ({ facts }: StudioRegistryItem): ReactNode => (facts && facts[group].length > 0 ? <span className="wrap-anywhere">{facts[group].map((one) => t(`studio.registry.${group}.${one}`)).join(', ')}</span> : none)
  const cells: Readonly<Record<string, Column['cell']>> = {
    does: (item) => <Does item={item} />, starts: each('starts'), answer: each('answer'), can: each('can'), version: (item) => <Version item={item} />, state: (item) => <StateMark item={item} now={now} />, owner: ({ owner }) => <OwnerName owner={owner} />,
    folder: ({ folder }) => (folder ? <span dir="auto" className="wrap-anywhere">{written(folder.name)}</span> : none), tags: ({ tags }) => (tags.length > 0 ? <Tags tags={tags} /> : none),
    model: (item) => (item.kind === 'own' && item.agent.model ? <span dir="auto" className="wrap-anywhere">{written(item.agent.model)}</span> : none),
    project: (item) => (item.kind === 'own' ? <ShellLink href={studioProjectPath(orgSlug, item.agent.project.id)} dir="auto" className="inline-flex min-h-6 items-center text-accent wrap-anywhere hover:text-foreground">{written(item.agent.project.title)}</ShellLink> : none),
    cost: ({ use }) => (use ? <span className="tabular-nums">{dollars(use.costUsd)}</span> : none),
    runs: ({ use }) => (use ? <span className="flex min-w-0 flex-col tabular-nums"><span>{formatNumber(use.runs)}</span>{use.failed > 0 && <span className="text-secondary">{t('studio.registry.failedShare', { share: shareWords(use.failed, use.runs) })}</span>}</span> : none),
    used: ({ use, lastUsedAt, isUnused }) => (use || lastUsedAt ? <span className={isUnused ? 'font-medium text-info' : undefined}>{usedWords(t, lastUsedAt, now)}</span> : none),
    made: ({ madeAt }) => (madeAt ? formatDate(madeAt) : none), changed: ({ changedAt }) => (changedAt ? formatDate(changedAt) : none), language: ({ facts }) => (facts?.language ? languageWords(t, facts.language) : none),
  }
  return columns.map((column) => {
    const note = column.startsWith('note:') ? column.slice('note:'.length) : null
    return {
      key: column, label: columnWords(t, column, said), width: '@min-[56rem]:w-(--column)', rem: widthOf(column),
      cell: note === null ? cells[column]! : (item) => { const here = noteOf(item, note); return <NoteValue note={{ value: here?.value ?? null, kind: here?.kind ?? 'text' }} isRequired={said.fields.some(({ id, isRequired }) => isRequired && id === here?.field)} /> },
    }
  })
}
/** So wide a chosen column is, in rem: its marks stand on one line. A list with room gives each of them more. */
const WIDTHS: Readonly<Record<string, number>> = { does: 10, version: 7.5, state: 8, cost: 6, runs: 6, language: 6, answer: 6, tags: 8, project: 8 }
const widthOf = (column: StudioRegistryColumn): number => (column.startsWith('note:') ? 9 : (WIDTHS[column] ?? 7))
/** The boxes to choose, and the agent */
const FIRST = { box: 2.75, agent: 13 }

export function Rows({ items, chosen, onChoose, orgSlug, now, showsFolder, chosenColumns: wanted, said }: RowsProps) {
  const { t } = useTranslation()
  const columns = useMemo(() => (wanted ? chosenColumns(t, now, wanted, said, orgSlug) : usualColumns(t, now, showsFolder)), [t, now, wanted, said, orgSlug, showsFolder])
  const box = useRef<HTMLInputElement>(null)
  const keys = items.filter(({ onlyLooks }) => !onlyLooks).map(keyOfItem)
  const count = keys.filter((key) => chosen?.has(key)).length
  const isAll = count > 0 && count === keys.length
  useEffect(() => {
    if (box.current) box.current.indeterminate = count > 0 && !isAll
  }, [count, isAll])
  const { ref: sideways, hasMore } = useSideways(wanted !== null)
  return (
    <div className="relative min-w-0">
      <div
        ref={sideways} className={`@container min-w-0 rounded-xl border border-border bg-raised shadow-lift-1 ${wanted ? 'overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent' : ''}`} style={wanted ? { '--wide': `${columns.reduce((sum, { rem = 0 }) => sum + rem, FIRST.box + FIRST.agent)}rem` } as CSSProperties : undefined}
        // Many columns are wider than the window: whoever has no mouse moves the list with the arrow keys
        {...(wanted && { tabIndex: 0, role: 'region', 'aria-label': t('studio.registry.columns.list') })}
      >
        {/* The roles stand here once more, because a table that is drawn as cards is no table for some screen readers */}
        <table role="table" aria-label={t('studio.agents.title')} className={`block w-full min-w-0 @min-[56rem]:table @min-[56rem]:table-fixed ${wanted ? '@min-[56rem]:min-w-(--wide)' : ''}`} data-registry-rows={items.length}>
          <thead role="rowgroup" className="block @min-[56rem]:table-header-group">
            <tr role="row" className={`flex min-w-0 items-center border-b border-border text-label-sm text-secondary @min-[56rem]:table-row ${chosen ? 'px-3 py-1' : 'max-h-0 overflow-hidden border-b-0'} @min-[56rem]:max-h-none @min-[56rem]:px-0`}>
              {chosen && (
                <th role="columnheader" scope="col" className="text-start @min-[56rem]:w-11 @min-[56rem]:border-b @min-[56rem]:border-border @min-[56rem]:py-2 @min-[56rem]:ps-3">
                  <label className="inline-flex min-h-6 items-center gap-3 font-medium max-sm:min-h-10"><span className="grid size-6 place-items-center max-sm:size-8"><input ref={box} type="checkbox" checked={isAll} onChange={() => onChoose(keys, !isAll)} aria-label={t('studio.registry.chooseAll')} className="size-4" data-choose-all="" /></span><span aria-hidden="true" className="@min-[56rem]:hidden">{t('studio.registry.chooseAll')}</span></label>
                </th>
              )}
              {[{ key: 'agent', label: t('studio.registry.column.agent'), width: wanted ? '@min-[56rem]:w-(--column)' : '', rem: FIRST.agent }, ...columns].map(({ key, label, width, rem }: Omit<Column, 'cell'>) => <th key={key} style={wanted ? ({ '--column': `${rem}rem` } as CSSProperties) : undefined} role="columnheader" scope="col" className={`sr-only text-start font-medium @min-[56rem]:not-sr-only @min-[56rem]:table-cell @min-[56rem]:border-b @min-[56rem]:border-border @min-[56rem]:px-2.5 @min-[56rem]:py-2 ${width}`}>{label}</th>)}
            </tr>
          </thead>
          <tbody role="rowgroup" className="block min-w-0 @min-[56rem]:table-row-group">{items.map((item) => <Row key={keyOfItem(item)} item={item} isChosen={chosen && chosen.has(keyOfItem(item))} onChoose={onChoose} orgSlug={orgSlug} columns={columns} />)}</tbody>
        </table>
      </div>
      {hasMore && <span aria-hidden="true" className="pointer-events-none absolute inset-y-px end-px w-8 rounded-e-xl bg-linear-to-l from-raised to-transparent rtl:bg-linear-to-r" data-more-columns="" />}
    </div>
  )
}

/** Whether columns stand further to the side than the window shows: nobody sees that on a computer that hides its scroll bars. */
function useSideways(isOn: boolean): { ref: RefObject<HTMLDivElement>; hasMore: boolean } {
  const ref = useRef<HTMLDivElement>(null)
  const [hasMore, setMore] = useState(false)
  useEffect(() => {
    const box = ref.current
    if (!box || !isOn) return setMore(false)
    const look = () => setMore(Math.abs(box.scrollLeft) + box.clientWidth < box.scrollWidth - 1)
    const watch = new ResizeObserver(look)
    for (const one of [box, box.firstElementChild]) if (one) watch.observe(one)
    box.addEventListener('scroll', look, { passive: true })
    return () => { watch.disconnect(); box.removeEventListener('scroll', look) }
  }, [isOn])
  return { ref, hasMore }
}
