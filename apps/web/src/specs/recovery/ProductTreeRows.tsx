/**
 * WHL-2: the tree of the product before it is written: features with their parts, each with its code, one sentence, and where the sources
 * differ (docs/specs/recovery-runs.md#the-tree-of-the-product). An ARIA tree with one row in the tab order (`treeKey` of
 * product-tree.ts has its keys), beside each row a menu with all that can be done with it.
 *
 * A feature is moved with the mouse, a pen or a finger that rests on it: let go on the upper or the lower edge of another row it goes
 * before or after that one, in the middle under it. Only the menu of the row where somebody is stands in the page, so that a tree of a
 * thousand features stays fast.
 */
import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, CalendarCheck, Check, ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleDot, Combine, Eye, FileText, Lightbulb, ListPlus, Move, MoreHorizontal, Pencil, Scale, Split, Undo2, UserCheck, type LucideIcon } from 'lucide-react'
import type { RecoveryFeature } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatList, formatNumber } from '../../format'
import { useFingerHolds, whenHeld } from '../../long-press'
import { KIND_LOOK } from '../components/KindChip'
import { RowMenu, useRowMenu, type RowAction } from '../components/ListRow'
import { swallowClick, swallowClickOnRelease } from '../components/swallow-click'
import { dropZoneAt } from '../features/tree-model'
import { askedBy, BUILT_KEYS, dropOn, isUnsent, isWaiting, markOf, newDifferences, tickable, treeKey, treeRows, type Arrow, type BuiltState, type DropZone, type Tick, type TreeRow } from './product-tree'

export type FeatureAct = 'show' | 'rename' | 'move' | 'join' | 'divide' | 'add_part' | 'leave_out' | 'first' | 'later' | 'into_first'
export const featureSheetName = (id: string): string => `feature:${id}`

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'
/** A mouse that only presses is never quite still. */
const DRAG_FROM_PX = 5
/** So near to the edge of what scrolls the page goes on by itself, and so far with each picture. */
const EDGE_PX = 48
const EDGE_STEP = 10

/** Its page is there, so the words are quiet: only what is missing in the code is to be seen at once. */
const BUILT_LOOK: Record<BuiltState, { icon: LucideIcon; look: string }> = {
  built: { icon: CircleCheck, look: 'border-transparent text-secondary' },
  partly: { icon: CircleDot, look: 'border-border text-foreground' },
  not_built: { icon: CircleDashed, look: 'border-dashed border-strong text-foreground font-medium' },
}

export interface ProductTreeRowsProps {
  features: readonly RecoveryFeature[]
  label: string
  mayChange: boolean
  /** WHL-7: the product has no code: a row says who asks for it, whether it is only an idea, and whether it comes later. */
  isNew?: boolean
  /** How far the code is with the pages that the project has already (`builtOf`). */
  built: ReadonlyMap<string, BuiltState>
  /** With it branches are chosen, and each row has a box. */
  ticks: ReadonlyMap<string, Tick> | null
  mayChoose: boolean
  /** The feature that stands open beside the tree. */
  shownId: string | null
  /** What the agent changed at the last request. */
  fresh: ReadonlySet<string>
  onAct(act: FeatureAct, feature: RecoveryFeature): void
  onTick(id: string): void
  onArrow(feature: RecoveryFeature, arrow: Arrow): void
  /** Of a feature that is held over another one: why it cannot go there; null: it can. */
  whyNot(feature: RecoveryFeature, on: RecoveryFeature, zone: DropZone): string | null
  onDrop(feature: RecoveryFeature, on: RecoveryFeature, zone: DropZone): void
  /** Says why a feature that is held over a row cannot go there. */
  onRefused(why: string): void
}

/** What the rows call; one object for the life of the tree, so that a row is drawn again only when it is another one. */
interface Hands {
  focus(id: string): void
  toggle(id: string): void
  act(act: FeatureAct, feature: RecoveryFeature): void
  tick(id: string): void
  openMenu(id: string): void
}

export function ProductTreeRows(props: ProductTreeRowsProps) {
  const { features, label, mayChange, isNew = false, built, ticks, mayChoose, shownId, fresh } = props
  const { t } = useTranslation()
  const helpId = useId()
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const rows = useMemo(() => treeRows(features, closed), [features, closed])
  const open = useMemo(() => (mayChoose ? tickable(features) : null), [features, mayChoose])
  const [at, setAt] = useState<string | null>(null)
  const [menuOf, setMenuOf] = useState<string | null>(null)
  const items = useRef<HTMLUListElement>(null)
  /** The row that shall get the focus. By its id: what was drawn before it was asked for has another stop, and would send the focus there. */
  const wanted = useRef<string | null>(null)
  const lastIndex = useRef(0)
  const index = rows.findIndex((r) => r.feature.id === at)
  // the row where somebody was is gone (left out, joined): the one that has its place now
  const stop = (index >= 0 ? rows[index] : rows[Math.min(lastIndex.current, rows.length - 1)])?.feature.id ?? null
  const latest = useRef({ ...props, rows, stop })
  latest.current = { ...props, rows, stop }

  useEffect(() => {
    if (index >= 0) lastIndex.current = index
  }, [index])
  useEffect(() => {
    const isGone = at !== null && index < 0 && isFocusLost()
    if (!isGone && (wanted.current === null || wanted.current !== at)) return
    wanted.current = null
    if (stop !== null) rowOf(items.current, stop)?.focus()
  })

  const hands = useMemo<Hands>(
    () => ({
      focus(id) {
        wanted.current = id
        setAt(id)
      },
      toggle: (id) =>
        setClosed((now) => {
          const next = new Set(now)
          if (!next.delete(id)) next.add(id)
          return next
        }),
      act: (act, feature) => latest.current.onAct(act, feature),
      tick: (id) => latest.current.onTick(id),
      openMenu: (id) => {
        setAt(id)
        setMenuOf(id)
      },
    }),
    [],
  )

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (stop === null || !(event.target instanceof HTMLElement) || event.target.getAttribute('role') !== 'treeitem') return
    const row = rows.find((r) => r.feature.id === stop)!
    const { feature } = row
    const free = mayChange && isWaiting(feature) && !isUnsent(feature.id)
    const done = treeKey(rows, stop, event, { mayChange: free, isChoosing: ticks !== null && open?.has(stop) === true })
    if (!done) return
    event.preventDefault()
    if (done.is === 'focus') return hands.focus(done.id)
    if (done.is === 'open' || done.is === 'close') return hands.toggle(done.id)
    if (done.is === 'move') {
      // the row keeps the focus where it goes
      wanted.current = stop
      setAt(stop)
      return props.onArrow(feature, done.arrow)
    }
    if (done.is === 'tick') return props.onTick(stop)
    props.onAct(done.is, feature)
  }

  const { drop, held, onPointerDown, ghost } = useDragging(items, latest, mayChange)
  if (rows.length === 0) return null
  return (
    <>
      <ul ref={items} role="tree" aria-label={label} aria-describedby={helpId} className="flex min-w-0 flex-col text-label-sm" onKeyDown={onKeyDown} onPointerDown={onPointerDown} data-product-tree={rows.length}>
        {rows.map((row) => (
          <Row
            key={row.feature.id}
            row={row}
            isStop={row.feature.id === stop}
            isMenuOpen={row.feature.id === menuOf}
            tick={ticks?.get(row.feature.id) ?? null}
            mayChange={mayChange}
            isNew={isNew}
            mayChoose={open?.has(row.feature.id) === true}
            built={built.get(row.feature.id) ?? null}
            isShown={row.feature.id === shownId}
            isFresh={fresh.has(row.feature.id)}
            isHeld={row.feature.id === held}
            zone={drop?.id === row.feature.id ? drop.zone : null}
            hands={hands}
          />
        ))}
      </ul>
      <p id={helpId} className="sr-only">{t(mayChange ? 'specs.recovery.tree.helpChange' : 'specs.recovery.tree.help')}</p>
      <div ref={ghost} aria-hidden="true" hidden className="pointer-events-none fixed top-0 left-0 z-dropdown max-w-64 truncate rounded-md border border-accent bg-background px-2 py-1 text-label-sm font-medium shadow-elev-2" data-product-tree-ghost="" />
    </>
  )
}

const rowOf = (list: HTMLElement | null, id: string): HTMLElement | null => list?.querySelector<HTMLElement>(`[data-tree-feature="${CSS.escape(id)}"]`) ?? null

interface RowProps {
  row: TreeRow
  isStop: boolean
  isMenuOpen: boolean
  tick: Tick | null
  mayChange: boolean
  isNew: boolean
  /** Something can still be written, there or in a part. */
  mayChoose: boolean
  /** How far the code is with the page that the project has of it; null: it has none. */
  built: BuiltState | null
  isShown: boolean
  isFresh: boolean
  isHeld: boolean
  zone: DropZone | null
  hands: Hands
}

/** `row` is made anew with each change of the tree: what it shows decides. */
const sameRow = (a: RowProps, b: RowProps): boolean =>
  (Object.keys(b) as Array<keyof RowProps>).every((key) => (key === 'row' ? (Object.keys(b.row) as Array<keyof TreeRow>).every((k) => a.row[k] === b.row[k]) : a[key] === b[key]))

const Row = memo(function Row({ row, isStop, isMenuOpen, tick, mayChange, isNew, mayChoose, built, isShown, isFresh, isHeld, zone, hands }: RowProps) {
  const { t } = useTranslation()
  const words = useId()
  const { feature: f, level, parts, isOpen } = row
  const mark = markOf(f, t, (list) => formatList(list))
  const isSent = !isUnsent(f.id)
  const isApproved = f.approvedAt !== null
  const found = newDifferences(f)
  const differences = found.length
  const differs = differences === 0 ? null : differences === 1 ? found[0]!.short : t('specs.recovery.tree.differ', { count: differences, number: formatNumber(differences) })
  // what differs is the reason to look at the row: it is read whole, on a second line where the first one has no room for it
  const oneLine = differs === null ? '@md/tree:flex-nowrap' : ''
  const DiffersIcon = KIND_LOOK.differs.icon
  const BuiltIcon = BUILT_LOOK[built ?? 'built'].icon
  const asked = isNew ? askedBy(f, t, (list) => formatList(list)) : null
  const AskedIcon = asked?.isDecision ? Scale : FileText
  const show = (event: MouseEvent) => {
    event.stopPropagation()
    hands.focus(f.id)
    if (isSent) hands.act('show', f)
  }
  return (
    <li
      role="treeitem"
      aria-labelledby={words}
      aria-describedby={[mark && `${words}-by`, asked && `${words}-asked`].filter(Boolean).join(' ') || undefined}
      aria-level={level}
      aria-posinset={row.posinset}
      aria-setsize={row.setsize}
      aria-expanded={parts > 0 ? isOpen : undefined}
      aria-checked={tick === null ? undefined : tick === 'some' ? 'mixed' : tick === 'yes'}
      aria-current={isShown ? 'true' : undefined}
      aria-busy={isSent ? undefined : true}
      tabIndex={isStop ? 0 : -1}
      onFocus={(event) => {
        if (event.target === event.currentTarget && !isStop) hands.focus(f.id)
      }}
      onClick={() => hands.focus(f.id)}
      className={`group/row relative flex min-h-9 min-w-0 cursor-default items-center gap-2 border-y-2 border-transparent pe-1 before:absolute before:inset-x-0 before:-top-0.5 before:h-px before:bg-border first:before:hidden pointer-coarse:min-h-12 ${FOCUS} rounded-md ${isShown ? 'bg-accent-tint' : isFresh ? 'bg-info-tint' : 'hover:bg-fill-hover'} ${isHeld ? 'opacity-50' : ''} ${zone === 'before' ? 'border-t-accent' : zone === 'after' ? 'border-b-accent' : zone === 'inside' ? 'bg-accent-tint ring-1 ring-accent ring-inset' : ''}`}
      style={{ paddingInlineStart: `${(level - 1) * 1.25}rem` }}
      data-tree-feature={f.id}
      data-tree-code={f.code}
      data-tree-level={level}
      data-tree-fresh={isFresh ? '' : undefined}
      data-tree-drop={zone ?? undefined}
      data-sheet-link={featureSheetName(f.id)}
    >
      <span
        aria-hidden="true"
        className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md text-secondary pointer-coarse:size-10 ${parts > 0 ? 'cursor-pointer hover:bg-accent-tint hover:text-accent' : ''}`}
        onClick={(event) => {
          if (parts === 0) return
          event.stopPropagation()
          hands.toggle(f.id)
          hands.focus(f.id)
        }}
        data-tree-toggle={parts > 0 ? (isOpen ? 'open' : 'closed') : undefined}
      >
        {parts > 0 && (isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />)}
      </span>
      {tick !== null && (
        <input
          type="checkbox"
          tabIndex={-1}
          aria-hidden="true"
          className="size-4 shrink-0 accent-[var(--color-accent)] pointer-coarse:size-6"
          checked={tick === 'yes'}
          disabled={!mayChoose}
          ref={(box) => {
            if (box) box.indeterminate = tick === 'some'
          }}
          onChange={() => hands.tick(f.id)}
          onClick={(event) => event.stopPropagation()}
          data-tree-tick={tick}
        />
      )}
      <span id={words} className={`flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 py-0.5 ${oneLine}`}>
        <span className={`inline-flex w-fit min-w-12 shrink-0 justify-center rounded-md border border-transparent px-1.5 py-0.5 text-caption font-medium tabular-nums ${level === 1 ? 'bg-accent-tint text-accent' : 'bg-foreground/[0.06] text-secondary'}`} data-tree-code-chip="">{f.code}</span>
        {/* on one line: a sentence for which only a letter or two are left is not shown, and not said either; the name keeps its place, and the marks beside it get shorter */}
        <span className="contents min-w-0 flex-1 gap-x-2 @md/tree:flex @md/tree:min-w-[45%]">
          <span
            dir="auto"
            title={f.name}
            onClick={show}
            className={`max-w-full min-w-0 cursor-pointer wrap-anywhere hover:text-accent hover:underline @md/tree:truncate ${level === 1 ? 'font-semibold' : 'font-medium'}`}
            data-tree-name=""
          >
            {f.name}
          </span>
          {f.sentence && (
            <span className="min-w-0 flex-1 basis-56 text-secondary wrap-anywhere @md/tree:basis-0 @md/tree:[container:sentence/inline-size]">
              <span dir="auto" title={f.sentence} className="block @md/tree:truncate @md/tree:@max-[3rem]/sentence:hidden" data-tree-sentence="">{f.sentence}</span>
            </span>
          )}
        </span>
        <span className={`ms-auto flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden ${oneLine}`}>
          {asked && <span title={asked.said} className="inline-flex max-w-44 min-w-0 items-center gap-1 text-caption text-secondary" data-tree-asked-by={f.sources.length}><AskedIcon aria-hidden="true" className="size-3.5 shrink-0" /><span dir="auto" className="truncate">{asked.name}</span>{asked.more > 0 && <span className="shrink-0">{t('specs.recovery.tree.new.fromMore', { more: formatNumber(asked.more) })}</span>}</span>}
          {f.idea !== undefined && <span title={t('specs.recovery.tree.new.ideaWhy', { why: f.idea })} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-transparent bg-foreground/[0.06] px-1.5 py-0.5 text-caption font-medium text-secondary" data-tree-idea=""><Lightbulb aria-hidden="true" className="size-3.5" />{t('specs.recovery.tree.new.idea')}</span>}
          {f.later && <span title={t('specs.recovery.tree.new.laterWhy')} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-caption text-secondary" data-tree-later=""><CalendarClock aria-hidden="true" className="size-3.5" />{t('specs.recovery.tree.new.later')}</span>}
          {built && <span title={t(BUILT_KEYS[built].why)} className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-caption ${BUILT_LOOK[built].look}`} data-tree-built={built}><BuiltIcon aria-hidden="true" className="size-3.5" />{t(BUILT_KEYS[built].word)}</span>}
          {isApproved && <span className="inline-flex items-center gap-1 rounded-md border border-transparent bg-success-tint px-1.5 py-0.5 text-caption text-success" data-tree-approved=""><Check aria-hidden="true" className="size-3.5" />{t('specs.recovery.tree.approved')}</span>}
          {mark && <span title={mark.said} className="rounded-md border border-transparent bg-foreground/[0.06] px-1.5 py-0.5 text-caption text-secondary" data-tree-mark={f.changed.join(' ')}>{mark.word}</span>}
          {differs !== null && (
            <span title={found.map((d) => d.text).join('\n')} onClick={show} className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border border-transparent bg-info-tint px-1.5 py-0.5 text-caption font-medium text-info" data-tree-differs={differences}>
              <DiffersIcon aria-hidden="true" className="size-3.5 shrink-0" /><span dir="auto" className="min-w-0 wrap-anywhere">{differs}</span>
            </span>
          )}
          {parts > 0 && <span className="shrink-0 text-end text-secondary @md/tree:min-w-14" data-tree-parts={parts}>{t('specs.recovery.tree.parts', { count: parts, number: formatNumber(parts) })}</span>}
        </span>
      </span>
      {mark && <span id={`${words}-by`} hidden>{mark.said}</span>}
      {asked && <span id={`${words}-asked`} hidden>{asked.said}</span>}
      {isStop ? (
        <FeatureMenu key={String(isMenuOpen)} feature={f} opensAtOnce={isMenuOpen} isBusy={!isSent} isNew={isNew} mayChange={mayChange && !isApproved} mayChoose={mayChoose} hands={hands} />
      ) : (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation()
            hands.openMenu(f.id)
          }}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary opacity-0 group-hover/row:opacity-100 hover:bg-fill-hover hover:text-foreground pointer-coarse:size-11 pointer-coarse:opacity-100"
          data-tree-menu={f.id}
        >
          <MoreHorizontal aria-hidden="true" className="size-4" />
        </button>
      )}
    </li>
  )
}, sameRow)

/** All that can be done with a feature, at the end of the row where somebody is. */
function FeatureMenu({ feature, opensAtOnce, isBusy, isNew, mayChange, mayChoose, hands }: { feature: RecoveryFeature; opensAtOnce: boolean; isBusy: boolean; isNew: boolean; mayChange: boolean; mayChoose: boolean; hands: Hands }) {
  const { t } = useTranslation()
  const { menu, beside } = useRowMenu(isBusy)
  const { onOpenChange } = menu.root
  useEffect(() => {
    if (opensAtOnce) onOpenChange(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the row takes the place of the button that was pressed
  }, [])
  const act = (id: FeatureAct, icon: RowAction['icon'], label: string, more: { apart?: boolean; danger?: boolean } = {}): RowAction => ({ id, label: t(label), ...(icon ? { icon } : {}), ...more, run: () => hands.act(id, feature) })
  const actions = [
    act('show', Eye, 'specs.recovery.tree.act.show'),
    ...(mayChange
      ? [
          act('rename', Pencil, 'specs.recovery.tree.act.rename', { apart: true }),
          act('move', Move, 'specs.recovery.tree.act.move'),
          act('join', Combine, 'specs.recovery.tree.act.join'),
          act('divide', Split, 'specs.recovery.tree.act.divide'),
          act('add_part', ListPlus, 'specs.recovery.tree.act.addPart'),
          ...(isNew || feature.later ? [feature.later ? act('into_first', CalendarCheck, 'specs.recovery.tree.act.intoFirst') : act('later', CalendarClock, 'specs.recovery.tree.act.later')] : []),
        ]
      : []),
    ...(mayChoose ? [act('first', UserCheck, 'specs.recovery.tree.act.first', { apart: true })] : []),
    ...(mayChange ? [act('leave_out', Undo2, 'specs.recovery.tree.act.leaveOut', { apart: true, danger: true })] : []),
  ]
  return <span className="contents" onClick={(event) => event.stopPropagation()} data-tree-menu={feature.id}><RowMenu row={{ id: feature.id, name: feature.name, second: feature.code, actions }} isBusy={isBusy} tabIndex={0} menu={menu} beside={beside} onRun={(action) => void action.run?.()} /></span>
}

/** What scrolls the tree. */
function scrollerOf(at: HTMLElement): HTMLElement {
  for (let up = at.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY) && up.scrollHeight > up.clientHeight) return up
  return document.documentElement
}

type Latest = { current: ProductTreeRowsProps & { rows: readonly TreeRow[] } }

/** A feature in the hand: where it would go, and that it goes there when it is let go. */
function useDragging(list: { current: HTMLUListElement | null }, latest: Latest, isOn: boolean) {
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | null>(null)
  const [held, setHeld] = useState<string | null>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const end = useRef<(() => void) | null>(null)
  useFingerHolds(list, isOn)
  useEffect(() => () => end.current?.(), [])

  const onPointerDown = (press: ReactPointerEvent<HTMLUListElement>) => {
    const row = (press.target as Element).closest<HTMLElement>('[data-tree-feature]')
    const feature = row && latest.current.rows.find((r) => r.feature.id === row.dataset.treeFeature)?.feature
    if (!isOn || press.button !== 0 || !feature || !isWaiting(feature) || isUnsent(feature.id) || (press.target as Element).closest('button, input, [data-tree-toggle], [data-tree-menu]')) return
    const { pointerId, clientX: x0, clientY: y0, pointerType } = press
    whenHeld(press.nativeEvent, () => {
      const over = new AbortController()
      const { signal } = over
      let isMoving = false
      let now: { on: RecoveryFeature; zone: DropZone; isRefused: boolean } | null = null
      let [x, y] = [x0, y0]
      let frame = 0
      const scroller = scrollerOf(list.current!)
      const begin = () => {
        isMoving = true
        setHeld(feature.id)
        if (!ghost.current) return
        ghost.current.textContent = feature.name
        ghost.current.hidden = false
      }
      const look = () => {
        if (ghost.current) ghost.current.style.transform = `translate(${x + 14}px, ${y + 14}px)`
        const under = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-tree-feature]')
        const on = under && list.current?.contains(under) ? latest.current.rows.find((r) => r.feature.id === under.dataset.treeFeature)?.feature : undefined
        if (!under || !on || on.id === feature.id || isUnsent(on.id)) {
          now = null
          return setDrop(null)
        }
        const box = under.getBoundingClientRect()
        const zone = dropZoneAt(y - box.top, box.height)
        if (now?.on.id === on.id && now.zone === zone) return
        const why = latest.current.whyNot(feature, on, zone)
        now = { on, zone, isRefused: why !== null }
        setDrop(why === null ? { id: on.id, zone } : null)
        if (why !== null) latest.current.onRefused(why)
      }
      const scroll = () => {
        const { top, bottom } = scroller === document.documentElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
        const by = y < top + EDGE_PX ? -EDGE_STEP : y > bottom - EDGE_PX ? EDGE_STEP : 0
        if (by !== 0) {
          scroller.scrollTop += by
          look()
        }
        frame = requestAnimationFrame(scroll)
      }
      const stop = () => {
        over.abort()
        cancelAnimationFrame(frame)
        end.current = null
        if (ghost.current) ghost.current.hidden = true
        setHeld(null)
        setDrop(null)
      }
      end.current = stop
      if (pointerType === 'touch') begin()
      window.addEventListener('pointermove', (event) => {
        if (event.pointerId !== pointerId) return
        ;[x, y] = [event.clientX, event.clientY]
        if (!isMoving) {
          if (Math.hypot(x - x0, y - y0) < DRAG_FROM_PX) return
          begin()
        }
        if (frame === 0) frame = requestAnimationFrame(scroll)
        look()
      }, { signal })
      window.addEventListener('pointerup', (event) => {
        if (event.pointerId !== pointerId) return
        const to = now
        stop()
        if (!isMoving) return
        swallowClick()
        if (to && !to.isRefused && dropOn(latest.current.features, feature, to.on, to.zone)) latest.current.onDrop(feature, to.on, to.zone)
      }, { signal })
      window.addEventListener('pointercancel', (event) => { if (event.pointerId === pointerId) stop() }, { signal })
      window.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !isMoving) return
        event.preventDefault()
        event.stopPropagation()
        swallowClickOnRelease()
        stop()
      }, { signal, capture: true })
    })
  }
  return { drop, held, ghost, onPointerDown }
}

