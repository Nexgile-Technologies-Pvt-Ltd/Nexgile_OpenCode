/**
 * The side menu of a project (SHL-1, plan #1848): the project (press it to go to another one), Home, eight places in
 * four groups, the tools the person pinned, and at the end All tools, Settings and Get started.
 *
 * - Who has which place is said in `project-places.ts`, for this menu and for the tabs of before.
 * - It stands beside every page of the project and stays when the page changes (`SpecsPageBoundary`), 224–256 pixels wide or, folded, 52
 *   with the names as tips. The person folds it (`menu-choices.ts`), and it folds by itself while the agent's panel is open in a window
 *   under 1280 pixels: that is not kept, and pressing the button opens it all the same.
 * - On a phone it is a line with a button at the top of the page, which opens the same menu as a drawer.
 * - A tool that is open and not pinned stands in its group, so that the menu always says where the person is, and stays there until they
 *   open another one: whoever goes to a document from it finds the way back.
 * - Get started opens the six steps to the first change that is built (`first-steps/`), and goes when they are done.
 * - Somebody with a part of the project, and a guest, have few tools: those stand in the menu, and there is no All tools.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, LoaderCircle, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, X, type LucideIcon } from 'lucide-react'
import type { ProjectMenuCounts, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { showDialog } from '../../settings/components/show-dialog'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { DRAWER_BESIDE_MIN_PX, useAgentDrawer } from '../agent/chat/drawer-state'
import { CountChip } from '../components/CountChip'
import { ShellLink } from '../components/parts'
import { groupsOf, MENU_GROUPS, TOOL_GROUPS, type Place, type PlaceCounter, type PlaceId } from '../components/project-places'
import { windowUnder } from '../components/text-scale'
import { useProjectPlaces } from '../components/use-project-places'
import { useMedia } from '../hooks/use-media'
import { doneOf } from '../first-steps/first-steps'
import { FIRST_STEPS_ID, type FirstSteps } from '../first-steps/use-first-steps'
import { seesLess } from '../permissions'
import { useSearchName } from '../search/search-name'
import { useLetterKeys } from './letter-keys'
import { useLastTool, useLetterKeysOn, useMenuFolded, usePins } from './menu-choices'
import { ProjectSwitcher } from './ProjectSwitcher'
import { ShortcutsDialog, useQuestionMark } from './ShortcutsDialog'
import { useMenuCounts } from './use-menu-counts'
import './project-menu.css'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export const useIsPhone = () => useMedia('(max-width: 47.99rem)')

/** What a number counts, for a screen reader. */
const COUNTER_WORDS: Record<PlaceCounter, string> = {
  requirements: 'specs.menu.count.requirements',
  work: 'specs.menu.count.work',
  feedback: 'specs.menu.count.feedback',
}

export interface ProjectMenuProps {
  org: CurrentOrg
  project: SpecProjectDetail
  /** The place that the page belongs to; null for a page that belongs to none. */
  current: PlaceId | null
  /** The page that shows: another one asks for the numbers again, and closes the drawer of a phone. */
  page: string
  /** HLP-1: the steps to get started; null for whoever could do none of them. */
  firstSteps: FirstSteps | null
}

/** The menu beside the page, or the line above it on a phone. */
export function ProjectMenu(props: ProjectMenuProps) {
  const { org, project, current, page, firstSteps } = props
  const { t } = useTranslation()
  const { session } = useSession()
  const userId = session?.user.id ?? null
  const isPhone = useIsPhone()
  const { places } = useProjectPlaces(project)
  const counts = useMenuCounts(org.orgId, project.id, page)
  const searchName = useSearchName(org.orgId)
  const [isKeysOpen, setKeysOpen] = useState(false)
  const [lettersOn, setLettersOn] = useLetterKeysOn(userId)
  useLetterKeys(lettersOn, letter => {
    const place = places.find(p => p.letter === letter)
    if (place) navigateShell(place.path(org.slug, project), { byLink: true })
    return place !== undefined
  })
  const showKeys = useCallback(() => setKeysOpen(true), [])
  useQuestionMark(lettersOn, showKeys)
  const parts = { org, project, current, places, counts, userId, firstSteps, onShowKeys: showKeys }
  return (
    <>
      {isPhone ? <PhoneMenu {...parts} page={page} /> : <SideMenu {...parts} />}
      {isKeysOpen && <ShortcutsDialog searchName={searchName} places={places} lettersOn={lettersOn} onLetters={setLettersOn} withAgent={!project.guest || places.some(p => p.id === 'ask')} onClose={() => setKeysOpen(false)} label={t('specs.menu.keys.title')} />}
    </>
  )
}

interface Parts {
  org: CurrentOrg
  project: SpecProjectDetail
  current: PlaceId | null
  places: readonly Place[]
  counts: ProjectMenuCounts | null
  userId: string | null
  firstSteps: FirstSteps | null
  onShowKeys(): void
}

function SideMenu(parts: Parts) {
  const { t } = useTranslation()
  const nav = useRef<HTMLElement>(null)
  const [keptFolded, keepFolded] = useMenuFolded(parts.userId)
  const drawer = useAgentDrawer()
  const isNarrow = useMedia(windowUnder(DRAWER_BESIDE_MIN_PX))
  /** The agent's panel takes the room that the menu had. */
  const isTight = isNarrow && drawer.open && drawer.project !== null
  const [openAnyway, setOpenAnyway] = useState(false)
  useEffect(() => {
    if (!isTight) setOpenAnyway(false)
  }, [isTight])
  const isFolded = isTight ? !openAnyway : keptFolded
  useHeightOfMain(nav)
  const words = t(isFolded ? 'specs.menu.unfold' : 'specs.menu.fold')
  return (
    <Tips isOn={isFolded} nav={nav}>
      {tips => (
        <nav ref={nav} aria-label={t('specs.project.tabs.label')} className="project-menu" data-project-menu="" data-folded={isFolded ? '' : undefined} {...tips}>
          <MenuBody
            {...parts}
            isFolded={isFolded}
            foldButton={(
              <button type="button" className="project-menu-row" onClick={() => (isTight ? setOpenAnyway(isFolded) : keepFolded(!isFolded))} data-menu-fold="" data-tip={words}>
                {isFolded ? <PanelLeftOpen aria-hidden="true" className="rtl:-scale-x-100" /> : <PanelLeftClose aria-hidden="true" className="rtl:-scale-x-100" />}
                <span className="project-menu-name">{words}</span>
              </button>
            )}
          />
        </nav>
      )}
    </Tips>
  )
}

/** The groups that stand in the menu: the eight places, then the tools that are pinned, and the one that is or was open. */
export function menuGroups(places: readonly Place[], pins: readonly PlaceId[], lastTool: PlaceId | null, seesFew: boolean) {
  const tools = groupsOf(TOOL_GROUPS, places)
    .map(group => ({ ...group, places: seesFew ? group.places : group.places.filter(place => pins.includes(place.id) || place.id === lastTool) }))
    .filter(group => group.places.length > 0)
  return [...groupsOf(MENU_GROUPS, places), ...tools]
}

function MenuBody({ org, project, current, places, counts, userId, firstSteps, onShowKeys, isFolded = false, foldButton, onFollow }: Parts & { isFolded?: boolean; foldButton?: ReactNode; onFollow?(): void }) {
  const { t } = useTranslation()
  const has = useCallback((id: PlaceId) => places.some(place => place.id === id), [places])
  const pins = usePins({ userId, orgId: org.orgId, projectId: project.id }, has)
  const lastTool = useLastTool({ userId, orgId: org.orgId, projectId: project.id }, current, pins.shown)
  const seesFew = seesLess(project)
  const list = useRef<HTMLDivElement>(null)
  useShown(list, current)
  const byId = (id: PlaceId) => places.find(place => place.id === id)
  const tools = groupsOf(TOOL_GROUPS, places).reduce((sum, group) => sum + group.places.length, 0)
  const row = (place: Place | undefined, count?: ReactNode) => place && (
    <li key={place.id}>
      <Row href={place.path(org.slug, project)} icon={place.icon} name={t(place.name)} isCurrent={place.id === current} id={place.id} onFollow={onFollow}>
        {place.id === 'specs' && counts?.writing && <Writes writing={counts.writing} />}
        {count ?? (place.counter && <Counter of={place.counter} counts={counts} />)}
      </Row>
    </li>
  )
  return (
    <>
      <ProjectSwitcher org={org} project={project} isFolded={isFolded} onShowKeys={onShowKeys} onFollow={onFollow} />
      <div ref={list} className="project-menu-places" data-keeps-place="menu">
        <ul>
          {row(byId('home'))}
          {row(byId('programme'))}
        </ul>
        {menuGroups(places, pins.shown, lastTool, seesFew).map(group => (
          <section key={group.id} data-menu-group={group.id}>
            <h2 className="sidebar-group-label">{t(group.name)}</h2>
            <ul>{group.places.map(place => row(place))}</ul>
          </section>
        ))}
      </div>
      <ul className="project-menu-foot">
        {row(byId('tools'), <CountChip count={tools} words={t('specs.menu.count.tools', { count: tools })} />)}
        {row(byId('settings'))}
        {firstSteps?.hasEntry && <li><GetStarted steps={firstSteps} onFollow={onFollow} /></li>}
        {foldButton && <li>{foldButton}</li>}
      </ul>
    </>
  )
}

/** HLP-1: opens and closes the steps to get started, and says how many are done. */
function GetStarted({ steps, onFollow }: { steps: FirstSteps; onFollow?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const words = t('specs.menu.place.getStarted')
  const count = steps.now && !steps.isFailed ? { done: doneOf(steps.now.steps), total: steps.now.steps.length } : null
  return (
    <button
      type="button"
      className="project-menu-row"
      aria-expanded={steps.isShown}
      aria-controls={steps.isShown ? FIRST_STEPS_ID : undefined}
      onClick={(event) => {
        if (steps.isShown) steps.close()
        // The drawer of a phone goes, and this button with it
        else steps.open(onFollow ? null : event.currentTarget)
        onFollow?.()
      }}
      data-place="getStarted"
      data-tip={count ? t('specs.menu.getStartedTip', { name: words, ...count }) : words}
    >
      <CircleCheck aria-hidden="true" />
      <span className="project-menu-name">{words}</span>
      {count && (
        <span className="project-menu-steps" data-get-started-count={count.done}>
          <span aria-hidden="true">{t('specs.firstSteps.count', count)}</span>
          <span className="sr-only">{t('specs.menu.count.steps', count)}</span>
        </span>
      )}
    </button>
  )
}

/**
 * In a low window the places scroll: the one that is open is in sight. Only the list moves, not the page. It stays in sight when the list
 * gets lower by itself, as when the number beside Get started comes and its name takes a second line, until the person moves the list.
 */
function useShown(list: RefObject<HTMLElement | null>, current: PlaceId | null): void {
  useEffect(() => {
    const places = list.current
    const row = places?.querySelector('[aria-current]')
    if (!places || !row) return
    let height = -1
    const show = () => {
      if (places.clientHeight === height) return
      height = places.clientHeight
      const box = places.getBoundingClientRect()
      const { top, bottom } = row.getBoundingClientRect()
      if (top < box.top) places.scrollTop -= box.top - top
      else if (bottom > box.bottom) places.scrollTop += bottom - box.bottom
    }
    show()
    const heights = new ResizeObserver(show)
    heights.observe(places)
    const leave = () => heights.disconnect()
    for (const hand of HANDS) places.addEventListener(hand, leave, { passive: true })
    return () => {
      leave()
      for (const hand of HANDS) places.removeEventListener(hand, leave)
    }
  }, [list, current])
}
/** How a person moves the list: the wheel, a finger, the bar beside it, the keyboard. */
const HANDS = ['wheel', 'touchmove', 'pointerdown', 'focusin'] as const

/** WHL-4: agents write the specification now. The mark turns, or stands still for whoever wants less movement. */
function Writes({ writing: { written, all } }: { writing: NonNullable<ProjectMenuCounts['writing']> }) {
  const { t } = useTranslation()
  const words = all === null ? t('specs.menu.writes') : t('specs.menu.writesOf', { count: all, done: formatNumber(written), all: formatNumber(all) })
  return (
    <span className="project-menu-writes" title={words} data-menu-writes={all === null ? written : `${written}/${all}`}>
      <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
      <span className="sr-only">{words}</span>
    </span>
  )
}

function Counter({ of, counts }: { of: PlaceCounter; counts: ProjectMenuCounts | null }) {
  const { t } = useTranslation()
  const count = counts?.[of] ?? 0
  return <CountChip count={count} words={t(COUNTER_WORDS[of], { count })} tone={of === 'requirements' ? 'waiting' : 'quiet'} />
}

function Row({ href, icon: Icon, name, id, isCurrent, onFollow, children }: { href: string; icon: LucideIcon; name: string; id: string; isCurrent: boolean; onFollow?: (() => void) | undefined; children?: ReactNode }) {
  return (
    <ShellLink href={href} className="project-menu-row sidebar-entry" aria-current={isCurrent ? 'page' : undefined} data-place={id} data-tip={name} onClick={onFollow}>
      <Icon aria-hidden="true" />
      <span className="project-menu-name">{name}</span>
      {children}
    </ShellLink>
  )
}

/**
 * The names of the folded menu, one at a time beside the symbol that the pointer or the keyboard is on. Escape takes it away. The names
 * are in the links for a screen reader, so the tip is for the eye only.
 */
function Tips({ isOn, nav, children }: { isOn: boolean; nav: RefObject<HTMLElement | null>; children(on: object): ReactNode }) {
  const [tip, setTip] = useState<{ words: string; top: number; left: number } | null>(null)
  const show = (target: EventTarget) => {
    const row = target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null
    if (!row || !nav.current) return setTip(null)
    const box = row.getBoundingClientRect()
    const menu = nav.current.getBoundingClientRect()
    setTip({ words: row.dataset.tip!, top: box.top + box.height / 2, left: getComputedStyle(row).direction === 'rtl' ? menu.left - 8 : menu.right + 8 })
  }
  const hide = () => setTip(null)
  useEffect(() => {
    if (!tip) return
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && setTip(null)
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [tip])
  return (
    <>
      {children(isOn
        ? {
            onPointerOver: (event: PointerEvent) => event.pointerType === 'mouse' && show(event.target),
            onPointerLeave: hide,
            onFocus: (event: FocusEvent) => event.target.matches(':focus-visible') && show(event.target),
            onBlur: hide,
            onClickCapture: hide,
            onScrollCapture: hide,
          }
        : {})}
      {isOn && tip && <span aria-hidden="true" className="project-menu-tip" style={{ top: tip.top, left: tip.left }} data-menu-tip="">{tip.words}</span>}
    </>
  )
}

/** The menu is as high as the part of the window that scrolls, whatever stands above it (a notice, the header on two lines). */
function useHeightOfMain(nav: RefObject<HTMLElement | null>): void {
  useBeforePaint(() => {
    const main = nav.current?.closest('main')
    if (!main) return
    const measure = () => nav.current?.style.setProperty('--project-menu-height', `${main.clientHeight}px`)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(main)
    return () => observer.disconnect()
  }, [nav])
}

function PhoneMenu({ page, ...parts }: Parts & { page: string }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // the page changed: by a link of the drawer, or by the browser's Back
  useEffect(() => setOpen(false), [page])
  return (
    <div className="project-menu-line" data-project-menu="line">
      <button ref={button} type="button" aria-haspopup="dialog" aria-expanded={isOpen} onClick={() => setOpen(true)} data-project-menu-open="">
        <MenuIcon aria-hidden="true" />
        <span className="sr-only">{t('specs.menu.open')}: </span>
        <span className="truncate" {...nameProps(parts.project.name, 80)} />
      </button>
      {isOpen && <PhoneDrawer {...parts} onClose={() => setOpen(false)} />}
    </div>
  )
}

function PhoneDrawer({ onClose, ...parts }: Parts & { onClose(): void }) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  useBeforePaint(() => {
    const shown = dialog.current
    showDialog(shown)
    return () => shown?.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="project-menu-drawer"
      aria-label={t('specs.menu.title')}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onClose={onClose}
      onClick={event => event.target === event.currentTarget && onClose()}
      data-project-menu-drawer=""
    >
      <nav aria-label={t('specs.project.tabs.label')} className="project-menu" data-project-menu="">
        <button type="button" className="project-menu-close" onClick={onClose} aria-label={t('specs.menu.close')} title={t('specs.menu.close')} data-project-menu-close=""><X aria-hidden="true" /></button>
        <MenuBody
          {...parts}
          onFollow={onClose}
          onShowKeys={() => {
            onClose()
            parts.onShowKeys()
          }}
        />
      </nav>
    </dialog>
  )
}

/** While the project is read: the room of the menu, so that the page does not move when it comes. */
export function ProjectMenuLoading() {
  const { session } = useSession()
  const nav = useRef<HTMLDivElement>(null)
  const isPhone = useIsPhone()
  const [isFolded] = useMenuFolded(session?.user.id ?? null)
  useHeightOfMain(nav)
  if (isPhone) return <div className="project-menu-line" aria-hidden="true" data-project-menu-loading="" />
  return (
    <div ref={nav} className="project-menu" aria-hidden="true" data-folded={isFolded ? '' : undefined} data-project-menu-loading="">
      {Array.from({ length: 10 }, (_, i) => <span key={i} className="project-menu-wait" />)}
    </div>
  )
}
