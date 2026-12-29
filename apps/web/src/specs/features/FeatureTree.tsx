/**
 * DOC-2.2: the feature tree navigator, on the Features page and in the left rail of a feature's and a spec's page
 * (`FeatureNavigator`). An ARIA tree (`role="tree"`, each row a `treeitem` with `aria-level`, `aria-posinset`,
 * `aria-setsize` and `aria-expanded`, one row in the tab order at a time) whose keyboard model is `treeKey` of
 * tree-model.ts: the arrows, Home and End move through the rows, Enter opens a feature or spec, and Alt with the arrows
 * moves a feature (Tree view, people who may edit). A feature also moves by dragging its row onto another one (top
 * quarter: before it, bottom quarter: after it, middle: under it). Every move is said in the tree's status line (a
 * polite live region), and a refused one says why, also while a dragged row is over a place it cannot go.
 *
 * Each feature shows its unread comment threads for the person (a dot with the count) and, under it, the specs that
 * change it, open ones first, each with its state and unread threads. The page or rail owns the nodes and the move
 * request (`onMove`): it moves the row at once and puts it back when the server refuses.
 */
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { LineSearch, ListSearch } from '../components/ListSearch'
import { ChevronDown, ChevronRight, FileText, Keyboard } from 'lucide-react'
import { FEATURE_TREE_MAX_DEPTH, type FeatureTreeNode, type MoveFeatureBody } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { nameProps } from '../../shell/display'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../components/parts'
import { SuggestionsMark } from '../components/SuggestionsMark'
import { featurePath, specPath } from '../paths'
import { RetireMark } from '../retirement/RetiredFeatures'
import { useVersionTimes } from '../versions/parts'
import { featureFile } from './model'
import { applyMove, dropMove, dropZoneAt, featureKey, placeOf, shownInTree, treeKey, visibleRows, type DropZone, type FeatureView, type MovePlan, type MoveRefusal, type PlacedFeature, type TreeRow } from './tree-model'

export type MoveOutcome = { ok: true } | { ok: false; message: string }

export interface FeatureTreeProps {
  nodes: FeatureTreeNode[]
  view: FeatureView
  filter: string
  orgSlug: string
  projectKey: string
  /** The person may move features (`document.edit`); the server checks each move. */
  mayMove: boolean
  /** The tree's accessible name. */
  label: string
  now: number
  /** The left rail's navigator: no file names or times. */
  compact?: boolean
  /** It scrolls to the row of the open page when it comes. False where it is the lower part of a tree that has that row above. */
  isBroughtInSight?: boolean
  /** The page's own feature or spec (`aria-current="page"`). */
  currentFeatureId?: string | null
  currentSpecId?: string | null
  /** The Features page: the feature its toolbar acts on follows the focus. */
  selectedId?: string | null
  onSelect?(feature: FeatureTreeNode | null): void
  onMove(featureId: string, body: MoveFeatureBody): Promise<MoveOutcome>
  /** SGN-7: asks the person before a move that changes who sees the feature; false leaves it where it is. */
  askMove?(feature: FeatureTreeNode, body: MoveFeatureBody): Promise<boolean>
  /** Set by the page's toolbar buttons: a move to make as if by Alt and an arrow. */
  request?: { plan: MovePlan; seq: number } | null
}

const REFUSAL_KEYS: Record<MoveRefusal, string | null> = {
  first: 'specs.features.tree.refused.first',
  last: 'specs.features.tree.refused.last',
  noPrevious: 'specs.features.tree.refused.noPrevious',
  top: 'specs.features.tree.refused.top',
  tooDeep: 'specs.features.tree.refused.tooDeep',
  cycle: 'specs.features.tree.refused.cycle',
  notInTree: 'specs.features.tree.refused.notInTree',
  readOnly: 'specs.features.tree.refused.readOnly',
  self: null,
}

/** The sentence of a refused move, naming the feature. */
export function refusalText(t: (key: string, values?: Record<string, unknown>) => string, reason: MoveRefusal, title: string): string | null {
  const key = REFUSAL_KEYS[reason]
  return key ? t(key, { title, max: FEATURE_TREE_MAX_DEPTH }) : null
}

/** The sentence said after a move: where the feature is now. */
export function movedText(t: (key: string, values?: Record<string, unknown>) => string, nodes: readonly (PlacedFeature & Pick<FeatureTreeNode, 'title'>)[], id: string): string {
  const place = placeOf(nodes, id)
  const me = nodes.find((n) => n.id === id)
  if (!place || !me) return ''
  const values = { title: me.title, level: place.level, position: place.position, count: place.count }
  return place.parent ? t('specs.features.tree.movedUnder', { ...values, parent: place.parent.title }) : t('specs.features.tree.movedTop', values)
}

function rowHref(row: TreeRow, orgSlug: string, projectKey: string): string {
  if (row.kind === 'spec') return specPath(orgSlug, projectKey, row.spec.slug)
  return featurePath(orgSlug, projectKey, row.feature.name)
}

export function FeatureTree(props: FeatureTreeProps) {
  const { nodes, view, filter, orgSlug, projectKey, mayMove, label, now, compact = false, isBroughtInSight = compact, currentFeatureId = null, currentSpecId = null, selectedId = null, onSelect, onMove, askMove, request } = props
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { day } = useVersionTimes()
  const helpId = useId()
  // what the person closed, for the filter it was closed under: a new filter opens every feature again so that its
  // matches show
  const filterKey = filter.trim()
  const [closed, setClosed] = useState<{ filter: string; keys: ReadonlySet<string> }>(() => ({ filter: filterKey, keys: new Set() }))
  const collapsed = useMemo(() => (closed.filter === filterKey ? closed.keys : new Set<string>()), [closed, filterKey])
  const setOpen = (key: string, open: boolean | 'toggle') =>
    setClosed((prev) => {
      const next = new Set(prev.filter === filterKey ? prev.keys : [])
      const close = open === 'toggle' ? !next.has(key) : !open
      if (close) next.add(key)
      else next.delete(key)
      return { filter: filterKey, keys: next }
    })
  const rows = useMemo(() => visibleRows(nodes, { view, filter, collapsed, locale }), [nodes, view, filter, collapsed, locale])
  const shown = useMemo(() => (view === 'tree' ? shownInTree(nodes, filter, locale) : null), [nodes, view, filter, locale])
  const initial = useMemo(() => {
    const current = rows.find((r) => (r.kind === 'feature' && r.feature.id === currentFeatureId) || (r.kind === 'spec' && r.spec.id === currentSpecId))
    const selected = rows.find((r) => r.kind === 'feature' && r.feature.id === selectedId)
    return (current ?? selected ?? rows[0])?.key ?? null
    // only the first rows decide where the focus starts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length === 0])
  const [focusKey, setFocusKey] = useState<string | null>(initial)
  const [announcement, setAnnouncement] = useState<{ text: string; tone: 'moved' | 'refused' }>({ text: '', tone: 'moved' })
  const [drop, setDrop] = useState<{ key: string; zone: DropZone } | null>(null)
  const dragging = useRef<string | null>(null)
  const refusedAt = useRef<string | null>(null)
  const items = useRef(new Map<string, HTMLLIElement>())
  const wantFocus = useRef(false)
  const shownKey = focusKey !== null && rows.some((r) => r.key === focusKey) ? focusKey : (rows[0]?.key ?? null)

  // the row with the focus is gone (filtered out, collapsed, deleted): the first one takes the tab stop
  useEffect(() => {
    if (shownKey !== focusKey) setFocusKey(shownKey)
  }, [shownKey, focusKey])
  useEffect(() => {
    if (!wantFocus.current || shownKey === null) return
    wantFocus.current = false
    items.current.get(shownKey)?.focus()
  })
  // the rail shows its page's row
  const scrolled = useRef(false)
  useEffect(() => {
    if (!isBroughtInSight || scrolled.current || !initial) return
    scrolled.current = true
    items.current.get(initial)?.scrollIntoView?.({ block: 'nearest' })
  }, [isBroughtInSight, initial])

  // the same sentence twice is said again (a screen reader skips a live region whose text did not change)
  const say = (text: string, tone: 'moved' | 'refused' = 'moved') => setAnnouncement((prev) => ({ text: prev.text === text ? `${text}\u00a0` : text, tone }))
  const titleOf = (id: string) => nodes.find((n) => n.id === id)?.title ?? ''

  async function run(plan: MovePlan, focus = true) {
    if (!plan.ok) {
      const text = refusalText(t, plan.reason, titleOf(plan.featureId))
      if (text) say(text, 'refused')
      return
    }
    const moving = nodes.find((n) => n.id === plan.featureId)
    if (askMove && moving && !(await askMove(moving, plan.body))) {
      say(t('specs.areas.move.stayed', { title: moving.title }), 'refused')
      wantFocus.current = focus
      return
    }
    // the moved row keeps the focus (a toolbar button that asked for the move keeps it instead)
    wantFocus.current = focus
    setFocusKey(featureKey(plan.featureId))
    say(movedText(t, applyMove(nodes, plan.featureId, plan.body), plan.featureId))
    const outcome = await onMove(plan.featureId, plan.body)
    if (!outcome.ok) {
      say(outcome.message, 'refused')
      wantFocus.current = focus
    }
  }

  // a move asked for by the page's toolbar
  const lastRequest = useRef(0)
  useEffect(() => {
    if (!request || request.seq === lastRequest.current) return
    lastRequest.current = request.seq
    void run(request.plan, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request])

  function focusRow(key: string) {
    wantFocus.current = true
    setFocusKey(key)
  }

  function open(row: TreeRow) {
    navigateShell(rowHref(row, orgSlug, projectKey))
  }

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (shownKey === null) return
    const result = treeKey(rows, shownKey, event, { view, mayMove, nodes, shown })
    if (!result) return
    event.preventDefault()
    if (result.type === 'focus') focusRow(result.key)
    else if (result.type === 'toggle') setOpen(result.key, result.expanded)
    else if (result.type === 'open') open(result.row)
    else void run(result.plan)
  }

  function toggle(key: string) {
    setOpen(key, 'toggle')
  }

  const canDrag = mayMove && view === 'tree'
  function onDragOver(event: DragEvent<HTMLLIElement>, row: TreeRow) {
    const dragged = dragging.current
    if (!dragged || row.kind !== 'feature') return
    const rect = event.currentTarget.getBoundingClientRect()
    const zone = dropZoneAt(event.clientY - rect.top, rect.height)
    const plan = dropMove(nodes, dragged, row.feature.id, zone)
    if (!plan.ok) {
      if (drop?.key === row.key) setDrop(null)
      // a drop the tree refuses (under its own sub-feature, too deep) says why while the row is over it
      const at = `${row.key}:${zone}`
      if (refusedAt.current !== at) {
        refusedAt.current = at
        const text = refusalText(t, plan.reason, titleOf(dragged))
        if (text) say(text, 'refused')
      }
      return
    }
    refusedAt.current = null
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (drop?.key !== row.key || drop.zone !== zone) setDrop({ key: row.key, zone })
  }
  function onDrop(event: DragEvent<HTMLLIElement>, row: TreeRow) {
    const dragged = dragging.current
    dragging.current = null
    setDrop(null)
    if (!dragged || row.kind !== 'feature') return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const plan = dropMove(nodes, dragged, row.feature.id, dropZoneAt(event.clientY - rect.top, rect.height))
    void run(plan)
  }

  if (rows.length === 0) return null
  const dropClass = (key: string) =>
    drop?.key !== key ? '' : drop.zone === 'before' ? 'border-t-accent' : drop.zone === 'after' ? 'border-b-accent' : 'bg-accent/10 ring-1 ring-inset ring-accent'
  const unreadText = (count: number) => t('specs.features.tree.unread', { count })
  return (
    <div className="flex flex-col gap-2" data-feature-tree={view}>
      <p
        role="status"
        className={announcement.text === '' ? 'sr-only' : `${compact ? 'text-label-sm' : 'text-label-sm'} ${announcement.tone === 'refused' ? 'text-destructive' : 'text-foreground/70'}`}
        data-feature-tree-announcement={announcement.tone}
      >
        {announcement.text}
      </p>
      <ul role="tree" aria-label={label} aria-describedby={helpId} className="flex flex-col text-label-sm" onKeyDown={onKeyDown} data-feature-tree-rows={rows.length}>
        {rows.map((row) => {
          const isFeature = row.kind === 'feature'
          const title = row.kind === 'spec' ? row.spec.title : row.feature.title
          const unread = row.kind === 'more' ? 0 : row.kind === 'spec' ? row.spec.unreadThreads : row.feature.unreadThreads
          const suggestions = isFeature ? row.feature.suggestions : 0
          const suggested = suggestions > 0 ? t('specs.tree.suggestions', { count: suggestions }) : ''
          const state = row.kind === 'spec' ? t(row.spec.state === 'finished' ? 'specs.features.tree.finished' : 'specs.features.tree.open') : ''
          // IMP-11: its end is approved
          const retireOn = isFeature ? row.feature.retireOn : undefined
          // what the marks beside the title show is said after it; a label of the whole row would leave out what else it shows
          const said = [...(row.kind === 'spec' ? [t('specs.features.tree.specState', { state })] : []), ...(retireOn ? [t('specs.retirement.tree.mark', { day: day(retireOn) })] : []), ...(suggested ? [suggested] : []), ...(unread > 0 ? [unreadText(unread)] : [])]
          const current = (row.kind === 'feature' && row.feature.id === currentFeatureId) || (row.kind === 'spec' && row.spec.id === currentSpecId)
          const selected = onSelect !== undefined && isFeature && row.feature.id === selectedId
          return (
            <li
              key={row.key}
              ref={(el) => {
                if (el) items.current.set(row.key, el)
                else items.current.delete(row.key)
              }}
              role="treeitem"
              aria-level={row.level}
              aria-posinset={row.posinset}
              aria-setsize={row.setsize}
              aria-expanded={isFeature && row.hasChildren ? row.expanded : undefined}
              aria-selected={onSelect !== undefined && isFeature ? selected : undefined}
              aria-current={current ? 'page' : undefined}
              tabIndex={row.key === shownKey ? 0 : -1}
              draggable={canDrag && isFeature}
              onFocus={(event) => {
                if (event.target !== event.currentTarget) return
                if (row.key !== focusKey) setFocusKey(row.key)
                if (onSelect) onSelect(isFeature ? row.feature : null)
              }}
              onClick={(event) => {
                if ((event.target as HTMLElement).closest('a')) return
                focusRow(row.key)
              }}
              onDragStart={(event) => {
                if (!isFeature) return
                dragging.current = row.feature.id
                refusedAt.current = null
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', row.feature.title)
              }}
              onDragEnd={() => {
                dragging.current = null
                setDrop(null)
              }}
              onDragOver={(event) => onDragOver(event, row)}
              onDragLeave={(event) => {
                if (drop?.key === row.key && !event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null)
              }}
              onDrop={(event) => onDrop(event, row)}
              className={`group flex min-w-0 cursor-default items-center gap-2 rounded-sm border-y-2 border-transparent py-0.5 pr-2 outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'bg-accent/10' : ''} ${current ? 'font-semibold' : ''} ${dropClass(row.key)}`}
              style={{ paddingLeft: `${(row.level - 1) * (compact ? 0.75 : 1.25) + 0.25}rem` }}
              data-feature-row={isFeature ? row.feature.name : undefined}
              data-spec-row={row.kind === 'spec' ? row.spec.slug : undefined}
              data-more-row={row.kind === 'more' ? row.count : undefined}
              data-level={row.level}
              data-unread={unread > 0 ? unread : undefined}
              data-drop={drop?.key === row.key ? drop.zone : undefined}
            >
              <span
                aria-hidden="true"
                className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md text-foreground/70 ${isFeature && row.hasChildren ? 'cursor-pointer transition-colors hover:bg-accent-tint hover:text-accent' : ''}`}
                onClick={(event) => {
                  if (!isFeature || !row.hasChildren) return
                  event.stopPropagation()
                  toggle(row.key)
                  focusRow(row.key)
                }}
                data-feature-toggle={isFeature && row.hasChildren ? (row.expanded ? 'open' : 'closed') : undefined}
              >
                {isFeature && row.hasChildren
                  ? row.expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />
                  : row.kind === 'spec' && <FileText aria-hidden="true" className="size-4 text-muted-foreground" />}
              </span>
              <ShellLink href={rowHref(row, orgSlug, projectKey)} tabIndex={-1} draggable={false} title={title} className={`min-w-0 flex-1 hover:text-accent ${compact ? 'line-clamp-2 wrap-anywhere' : 'wrap-anywhere md:truncate'} ${row.kind === 'more' ? 'text-foreground/70' : ''}`}>
                {row.kind === 'more' ? t('specs.features.tree.more', { count: row.count }) : <span {...nameProps(title, compact ? 60 : 120)} />}
              </ShellLink>
              {said.length > 0 && <span className="sr-only">{t('specs.features.tree.marks', { marks: said.join(', ') })}</span>}
              {retireOn && <RetireMark day={retireOn} words={!compact} />}
              {row.kind === 'spec' && (
                <span aria-hidden="true" className={`max-w-[50%] shrink-0 truncate rounded-full px-1.5 text-label-sm ${row.spec.state === 'finished' ? 'bg-foreground/10 text-foreground/70' : 'bg-accent/10 text-accent'}`} data-spec-state={row.spec.state}>
                  {state}
                </span>
              )}
              <SuggestionsMark count={suggestions} words={suggested} />
              {unread > 0 && (
                <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-solid px-1.5 text-label-sm font-medium text-on-accent" data-unread-mark={unread} title={unreadText(unread)}>
                  <span className="size-1.5 rounded-full bg-current" />
                  {unread}
                </span>
              )}
              {!compact && isFeature && (
                <span aria-hidden="true" className="hidden min-w-0 max-w-[50%] items-center gap-4 text-muted-foreground md:flex">
                  <span className="truncate font-mono" title={featureFile(row.feature.name)}>{featureFile(row.feature.name)}</span>
                  <time className="shrink-0" dateTime={row.feature.updatedAt}>{relativeTime(row.feature.updatedAt, now, locale) ?? ''}</time>
                </span>
              )}
            </li>
          )
        })}
      </ul>
      <p id={helpId} className={compact ? 'sr-only' : 'flex items-start gap-2 border-t border-border px-4 py-3 text-label-sm text-muted-foreground'}>
        {!compact && <Keyboard aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
        {mayMove && view === 'tree' ? t('specs.features.tree.helpMove') : t('specs.features.tree.help')}
      </p>
    </div>
  )
}

const VIEW_KEYS: Record<FeatureView, string> = {
  tree: 'specs.features.tree.view.tree',
  az: 'specs.features.tree.view.az',
  recent: 'specs.features.tree.view.recent',
}

/** The view (Tree, A-Z, Recently edited) and the title filter, above the tree. */
export function FeatureTreeControls({ view, filter, onView, onFilter, compact = false, isLine = false }: { view: FeatureView; filter: string; onView(view: FeatureView): void; onFilter(filter: string): void; compact?: boolean; /** In the line of the page's tabs: the names of the two are only read out. */ isLine?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className={isLine ? 'flex min-w-0 flex-wrap items-center gap-2' : `flex flex-wrap items-end gap-3 ${compact ? 'flex-col items-stretch gap-2' : ''}`} data-feature-tree-controls="">
      <fieldset className="flex flex-col gap-1">
        <legend className={compact || isLine ? 'sr-only' : 'text-label-sm font-medium'}>{t('specs.features.tree.views')}</legend>
        <div data-specs-segments="compact" className="inline-flex flex-wrap border border-border">
          {(Object.keys(VIEW_KEYS) as FeatureView[]).map((v) => (
            <label key={v} className={`inline-flex cursor-pointer items-center justify-center px-2 py-1 text-center text-label-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${view === v ? 'bg-accent-solid text-on-accent' : 'text-foreground/80 hover:bg-foreground/5'}`}>
              <input type="radio" name={`${id}-view`} value={v} checked={view === v} onChange={() => onView(v)} className="sr-only" data-feature-view={v} />
              {t(VIEW_KEYS[v])}
            </label>
          ))}
        </div>
      </fieldset>
      {isLine ? (
        <LineSearch
          id={`${id}-filter`}
          label={t('specs.features.tree.filter')}
          value={filter}
          maxLength={200}
          placeholder={t('specs.features.tree.filter')}
          onChange={(event) => onFilter(event.target.value)}
          data-feature-filter=""
        />
      ) : (
        <div className={`flex flex-col gap-1 ${compact ? '' : 'min-w-[min(12rem,100%)] flex-1'}`}>
          <label htmlFor={`${id}-filter`} className={compact ? 'sr-only' : 'text-label-sm font-medium'}>
            {t('specs.features.tree.filter')}
          </label>
          <ListSearch
            id={`${id}-filter`}
            value={filter}
            maxLength={200}
            placeholder={compact ? t('specs.features.tree.filter') : undefined}
            onChange={(event) => onFilter(event.target.value)}
            data-feature-filter=""
          />
        </div>
      )}
    </div>
  )
}
