/**
 * The one line at the top of a page (UIK-1, docs/specs/screen-pieces.md): the name, the state, one short
 * fact, the people here, at most two buttons, and a menu with three dots that holds everything else. It is 38 pixels high
 * at every width.
 *
 * What does not fit goes into the menu, with the same words (`page-bar-fit.ts` says in which order). The bar measures itself,
 * not the window: the agent panel beside it takes 300 pixels without the window changing. What was cut stands whole at the
 * top of the menu, because a finger has no tooltip.
 *
 * On a phone the menu is a sheet from below, and still the same menu: arrow keys, Home, End, a letter, Escape.
 *
 * With more entries than fit a look the menu has a search over them (PGE-2): whatever is typed goes there, and Enter does the
 * first entry that is left. Shift+F10 on the name of the page (`data-names-page`), which is where a keyboard stands after a
 * page has opened, opens the menu too.
 */
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ArrowLeft, Check, Ellipsis, Search, type LucideIcon } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatList } from '../../format'
import { initialsOf } from '../../initials'
import { holdsWords } from '../../shell/find-words'
import { WaitsBeside } from '../../shell/LoadingState'
import { navigateShell } from '../../shell/router'
import { PlaceWordContext } from '../help/place-word'
import { EverybodyHere } from './EverybodyHere'
import { fitBar, LONG_STATE_MAX, mainFirst, wholeBar, type BarFit } from './page-bar-fit'
import { RingAround } from './RingAround'
import { textScale } from './text-scale'
import { WordTipButton } from './WordTip'
import './page-bar.css'

export interface PageBarState {
  label: string
  /** What stands there in the place of the words, for a state that is changed here (WRK-2): it shows the same words. */
  control?: ReactNode
  /** `neutral` when it is only a fact, `good` for done and agreed, `wait` when somebody has to do something, `bad` when something is wrong. */
  tone?: 'neutral' | 'accent' | 'good' | 'wait' | 'bad'
  icon?: LucideIcon | ComponentType<{ className?: string }>
  /** It says how far something is: it gets more room than other states before it is cut. */
  isLong?: boolean
}

export interface PageBarPerson {
  id: string
  name: string
  /** Whoever looks at the page: first in the list of everybody. */
  self?: boolean
}

interface PressBase {
  id: string
  /** A verb and what it does it to; the menu shows the same words. */
  label: string
  /** Other words for it, for the search of a menu; they are not shown. */
  also?: string | undefined
  icon?: LucideIcon
  /** The keys as a person reads them (`Alt+J`). The page listens for them itself. */
  shortcut?: string
  /** Why it cannot be done now. It stays, is grey, and says this. */
  notNow?: string
  /** It is under way: a second press does nothing. */
  busy?: boolean
  /** What it opens goes on out of sight: a ring turns around its icon, and these words say what goes on. */
  goesOn?: string | undefined
  /** Names that other code finds it by, in the line and in the menu. */
  data?: Readonly<Record<`data-${string}`, string>>
}

/** What a press does: an address of the shell, or something on this page. */
type Press = { href: string; onSelect?: undefined } | { href?: undefined; onSelect(from: HTMLElement | null): void }

export type PageBarAction = PressBase & Press & {
  primary?: boolean
  /** What it opens is open, and that element's id. */
  expanded?: boolean
  controls?: string
}

/** What happened on this page and waits for an answer: a few words that lead there. */
export type PageBarChip = Pick<PressBase, 'id' | 'label' | 'data'> & Extract<Press, { href?: undefined }>

export type PageBarEntry = PressBase & Press & {
  /** Something that is on or off: a tick before the words. */
  checked?: boolean
  danger?: boolean
}

/** A short fact that leads to more (DPH-6): `6 cases without an answer`. It stands behind the state, and in the menu where the line has no room. */
export interface PageBarMark {
  id: string
  label: string
  /** Words out of `label`, for a line with little room: `6 cases`. */
  short: string
  tone?: PageBarState['tone']
  icon?: LucideIcon
  /** What a press shows. */
  hint: string
  onSelect(from: HTMLElement | null): void
  data?: Readonly<Record<`data-${string}`, string>>
}

export interface PageBarGroup {
  id: string
  label?: string
  /** What is not there for this person is left out with `false`. */
  entries: ReadonlyArray<PageBarEntry | false | null | undefined>
}

/** Two buttons and no more: the third belongs into the menu. */
export type PageBarActions = readonly [first?: PageBarAction | false | null, second?: PageBarAction | false | null]

export interface PageBarProps {
  title: string
  /** `title` names the list that this page came from, and leads back there (EAS-3): the page has its own heading below. */
  back?: string
  /** The steps through that list (`walk/WalkSteps.tsx`). They never go into the menu. */
  walk?: ReactNode
  /** The name is the heading of the page (`h1`). False where the text below begins with it, as in a document. */
  isHeading?: boolean
  headingRef?: Ref<HTMLHeadingElement>
  state?: PageBarState | null
  /** One short sentence without a full stop: what it is, which version, when it changed. */
  fact?: string | null
  chip?: PageBarChip | null
  /** The last one is the most important. */
  marks?: readonly PageBarMark[]
  people?: readonly PageBarPerson[]
  /** What the people are here, for a screen reader, the menu and the list of them all; without it "People here". */
  peopleLabel?: string
  actions?: PageBarActions
  menu?: readonly PageBarGroup[]
  /** An answer on its way may bring another button or the menu: what stands at the end of the line is not seen before it, so that nobody misses it. */
  waits?: boolean
  /** Whether the menu is open, kept outside of the bar: another bar that takes this one's place while the page loads opens it again. */
  menuOpen?: MutableRefObject<boolean>
}

/** More faces than this are a number, and a press on it says who they all are. */
export const PAGE_BAR_FACES = 3
/** A menu with more entries than this can be searched. */
export const PAGE_BAR_SEARCH_FROM = 12
/** From so many letters on it is searched for other words than the names too: one letter is in all of them. */
const ALSO_FROM = 3
/** The menu names this many people. */
const NAMED_PEOPLE = 20
const PHONE = '(max-width: 39.99rem)'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
const watchPhone = (tell: () => void) => {
  const query = window.matchMedia(PHONE)
  query.addEventListener('change', tell)
  return () => query.removeEventListener('change', tell)
}
export const useIsPhone = () => useSyncExternalStore(watchPhone, () => window.matchMedia(PHONE).matches, () => false)

/**
 * For a menu that is a sheet from below in a narrow window. It opens when the mouse is pressed and then lies over its button, so letting go
 * would choose the entry that came under the mouse. Only a press that began in the sheet chooses there.
 */
export function useSheetPress() {
  const isPhone = useIsPhone()
  const isOwn = useRef(false)
  return {
    trigger: { onPointerDown: () => void (isOwn.current = false) },
    content: {
      onPointerDownCapture: () => void (isOwn.current = true),
      onPointerUpCapture: (event: ReactPointerEvent) => {
        if (isPhone && !isOwn.current) event.stopPropagation()
        isOwn.current = false
      },
    },
  }
}

const isThere = <T,>(value: T | false | '' | null | undefined): value is T => Boolean(value)

export function PageBar({ title, back, walk, isHeading = back === undefined, headingRef, state, fact, chip, marks = [], people = [], peopleLabel, actions = [], menu = [], waits = false, menuOpen }: PageBarProps) {
  const { t, i18n } = useTranslation()
  const place = useContext(PlaceWordContext)
  const word = isHeading ? place : null
  const bar = useRef<HTMLElement>(null)
  const dots = useRef<HTMLButtonElement>(null)
  /** The part that had the focus when it left the line. */
  const left = useRef<string | null>(null)
  const buttons = actions.filter(isThere)
  /** Which leaves last: the main button, wherever in the line it stands. */
  const byWeight = mainFirst(buttons, action => action.primary === true)
  const hasMenu = groupsOf(menu).length > 0
  const [fit, setFit] = useState<BarFit>(() => wholeBar(buttons.length, hasMenu, marks.length))
  const measure = useCallback(() => {
    if (!bar.current) return
    const next = fitBar(widthsOf(bar.current), hasMenu)
    left.current = (document.activeElement?.closest('[data-bar-part]') as HTMLElement | null)?.dataset.barPart ?? null
    setFit(before => (JSON.stringify(before) === JSON.stringify(next) ? before : next))
  }, [hasMenu])

  const faces = people.slice(0, people.length > PAGE_BAR_FACES ? PAGE_BAR_FACES : undefined)
  const more = people.length - faces.length
  // Everything that has a width: what stands in the bar changed, so it is measured again before the page is painted
  const drawn = JSON.stringify([title, back !== undefined, walk !== undefined, word?.words.question, state?.label, !!state?.icon, fact, chip?.label, marks.map(m => [m.id, m.label, m.short, !!m.icon]), faces.map(p => p.name), more, buttons.map(b => [b.id, b.label, !!b.icon, !!b.primary])])
  const sizes = useRef<ResizeObserver | null>(null)
  useBeforePaint(() => {
    measure()
    // What stands beside the bar can take its room in the same step, after this: a side sheet that is drawn anew gives the room free and takes it
    // again, so the bar is as wide as it was and nobody is told. Watched anew, it is measured once more when all of it stands, before it is painted
    if (!bar.current || !sizes.current) return
    sizes.current.unobserve(bar.current)
    sizes.current.observe(bar.current)
  }, [measure, drawn])
  useEffect(() => {
    if (!bar.current || typeof ResizeObserver === 'undefined') return
    // At once: drawn a moment later, the parts would lie over each other until then
    const observer = new ResizeObserver(() => flushSync(measure))
    sizes.current = observer
    observer.observe(bar.current)
    // "10 of 12" is wider than "9 of 12"
    const steps = bar.current.querySelector('[data-bar-walk] > *')
    if (steps) observer.observe(steps)
    // Another font has other widths, and so have letters that somebody spreads while the page is open. A frame later: what is measured here hides
    // parts of the bar, and a part that changes inside of the answer about another one is an error of the page
    let frame = 0
    const letters = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => flushSync(measure))
    })
    letters.observe(bar.current.querySelector('[data-width-of-letters]')!)
    return () => {
      cancelAnimationFrame(frame)
      sizes.current = null
      observer.disconnect()
      letters.disconnect()
    }
  }, [measure, walk !== undefined])
  useBeforePaint(() => {
    // What had the focus went into the menu: the keyboard goes on at its button
    const part = left.current
    left.current = null
    if (part && bar.current?.querySelector<HTMLElement>(`[data-bar-part="${CSS.escape(part)}"]`)?.dataset.out === '') dots.current?.focus({ preventScroll: true })
  }, [fit])

  const leaving = byWeight.slice(fit.actions)
  const marksAway = marks.filter((_, i) => fit.marks[i] === 'hidden')
  const inMenu: PageBarAction[] = [
    ...(chip && !fit.chip ? [chip] : []),
    ...marksAway.map(({ id, label, icon, onSelect, data }): PageBarAction => ({ id, label, ...(icon ? { icon } : {}), onSelect, ...(data ? { data } : {}) })),
    ...buttons.filter(action => leaving.includes(action)),
  ]
  /** What goes on behind a button that is in the menu now: the button of the menu says it for it. */
  const goesOn = inMenu.find(action => action.goesOn)?.goesOn
  const menuWords = goesOn ? `${t('specs.pageBar.more')}. ${goesOn}` : t('specs.pageBar.more')
  const Name = isHeading ? 'h1' : 'span'
  const label = peopleLabel ?? t('specs.pageBar.people')
  const about = [
    fit.title === 'cut' && { id: 'title', words: title },
    state && fit.state === 'cut' && { id: 'state', words: state.label },
    fact && fit.fact !== 'whole' && { id: 'fact', words: fact },
    people.length > 0 && !fit.people && { id: 'people', words: `${label}: ${namesOf(people, i18n.language || 'en', count => t('specs.pageBar.morePeople', { count }))}` },
  ].filter(isThere)

  return (
    <header ref={bar} className="page-bar" data-page-bar="">
      <span aria-hidden="true" className="page-bar-letters" data-width-of-letters="" />
      {back === undefined ? (
        <Name ref={isHeading ? headingRef : undefined} tabIndex={isHeading ? -1 : undefined} data-names-page={isHeading ? '' : undefined} dir="auto" className="page-bar-title" title={title} data-cut={fit.title === 'cut' ? '' : undefined} data-bar-part="title">{title}</Name>
      ) : (
        <PageBack href={back} title={title} isCut={fit.title === 'cut'} />
      )}
      {word && <WordTipButton tip={word.tip} question={word.words.question} inBar="page-bar-button page-bar-word" />}
      {state && (
        <span className="page-bar-state" data-tone={state.tone ?? 'neutral'} title={state.label} data-cut={fit.state === 'cut' ? '' : undefined} data-long={state.isLong ? '' : undefined} data-bar-part="state">
          {state.icon && <state.icon aria-hidden="true" className="size-3.5 shrink-0" />}
          {state.control ?? <span>{state.label}</span>}
        </span>
      )}
      {fact && <span className="page-bar-fact" title={fact} data-out={fit.fact === 'hidden' ? '' : undefined} data-cut={fit.fact === 'cut' ? '' : undefined} data-bar-part="fact">{fact}</span>}
      {marks.map((mark, i) => <BarMark key={mark.id} mark={mark} fit={fit.marks[i] ?? 'whole'} />)}
      {waits && <WaitsBeside />}
      <div className="page-bar-end" data-print-hide="">
        {chip && <button type="button" className="page-bar-chip" title={chip.label} onClick={event => chip.onSelect(event.currentTarget)} data-out={fit.chip ? undefined : ''} data-bar-part="chip" {...chip.data}>{chip.label}</button>}
        {people.length > 0 && (
          <ul className="page-bar-people" aria-label={label} data-out={fit.people ? undefined : ''} data-bar-part="people" data-people={people.length}>
            {faces.map(person => (
              <li key={person.id} title={person.name} data-presence-person={person.id}>
                <span aria-hidden="true">{initialsOf(person.name)}</span>
                <span className="sr-only">{person.name}</span>
              </li>
            ))}
            {more > 0 && (
              <li data-people-more={more}>
                <EverybodyHere people={people} more={more} label={label} title={namesOf(people.slice(PAGE_BAR_FACES), i18n.language || 'en', count => t('specs.pageBar.morePeople', { count }))} />
              </li>
            )}
          </ul>
        )}
        {walk && <div className="contents" data-bar-walk="">{walk}</div>}
        {buttons.map(action => <BarButton key={action.id} action={action} isOut={leaving.includes(action)} />)}
        {fit.menu && (
          <MoreMenu dots={dots} menu={menu} first={inMenu} isOfPage kept={menuOpen} label={menuWords} goesOn={goesOn !== undefined} data={{ 'data-bar-part': 'menu', 'data-page-bar-menu': '' }}>
            {about.length > 0 && (
              <div className="page-bar-about">
                {about.map(line => <span key={line.id} dir="auto" data-about={line.id}>{line.words}</span>)}
              </div>
            )}
          </MoreMenu>
        )}
      </div>
    </header>
  )
}

function PageBack({ href, title, isCut }: { href: string; title: string; isCut: boolean }) {
  return (
    <a
      href={href}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        event.preventDefault()
        navigateShell(href, { byLink: true })
      }}
      className="page-bar-title page-bar-back"
      title={title}
      data-cut={isCut ? '' : undefined}
      data-bar-part="title"
      data-page-back=""
    >
      <ArrowLeft aria-hidden="true" className="rtl:rotate-180" />
      <span dir="auto">{title}</span>
    </a>
  )
}

const groupsOf = (menu: readonly PageBarGroup[]) => menu.map(group => ({ ...group, entries: group.entries.filter(isThere) })).filter(group => group.entries.length > 0)

export interface MoreMenuProps {
  menu: readonly PageBarGroup[]
  /** Entries before the groups: the buttons that a line has no room for. */
  first?: readonly PageBarAction[]
  /** It is the menu of the page: Shift+F10 on the page's name opens it too. */
  isOfPage?: boolean
  /** Whether it is open, where that has to outlive it (`PageBarProps.menuOpen`). */
  kept?: MutableRefObject<boolean>
  /** Its button. */
  dots?: RefObject<HTMLButtonElement>
  className?: string
  /** The name of the button; without it "More". */
  label?: string
  /** Something that stands in the menu goes on now: a ring turns around the dots. */
  goesOn?: boolean
  data?: Readonly<Record<`data-${string}`, string>>
  /** What stands above the entries. */
  children?: ReactNode
}

/** The menu with three dots: of a page's line, and of a side sheet, which has a line of its own. */
export function MoreMenu({ menu, first = [], isOfPage = false, kept, dots, className = 'page-bar-button page-bar-dots', label, goesOn = false, data, children }: MoreMenuProps) {
  const { t } = useTranslation()
  const words = label ?? t('specs.pageBar.more')
  const own = useRef<HTMLButtonElement>(null)
  const button = dots ?? own
  const box = useRef<HTMLDivElement>(null)
  const saidId = useId()
  const [isOpen, setIsOpen] = useState(() => kept?.current ?? false)
  const setOpen = useCallback((next: boolean) => {
    if (kept) kept.current = next
    setIsOpen(next)
  }, [kept])
  // before what was chosen draws another page: a bar that takes this one's place there does not open the menu again
  const onChosen = useCallback((isLink: boolean) => {
    if (isLink) setOpen(false)
    else if (kept) kept.current = false
  }, [kept, setOpen])
  const [query, setQuery] = useState('')
  /** The menu was opened from the name of the page: the focus goes back there. */
  const openedFrom = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!isOfPage) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') || !(event.target instanceof HTMLElement) || !event.target.hasAttribute('data-names-page')) return
      event.preventDefault()
      openedFrom.current = event.target
      setOpen(true)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOfPage, setOpen])

  const groups = groupsOf(menu)
  const count = first.length + groups.reduce((sum, group) => sum + group.entries.length, 0)
  const hasSearch = count > PAGE_BAR_SEARCH_FROM
  const isPhone = useIsPhone()
  const press = useSheetPress()
  // A menu holds nothing but its entries: with a field over them it is a box with a menu in it. So it is on a phone, where it lies over the
  // page as a sheet and nothing behind it can be reached. And so it is with no entry at all, when it only says what the line has no room for
  const isBox = hasSearch || isPhone || count === 0
  const isNamed = (entry: PageBarEntry | PageBarAction, group = '') => !hasSearch || holdsWords(query, entry.label, group)
  const foundFirst = first.filter(entry => isNamed(entry))
  const foundGroups = groups.map(group => ({ ...group, entries: group.entries.filter(entry => isNamed(entry, group.label)) })).filter(group => group.entries.length > 0)
  // Whoever does not know the name finds it by what people call it. These come last, because Enter does the first one
  const meant = !hasSearch || query.trim().length < ALSO_FROM ? [] : [...first.map(entry => ({ entry, group: '' })), ...groups.flatMap(group => group.entries.map(entry => ({ entry, group: group.label ?? '' })))]
    .flatMap(({ entry, group }) => (entry.also && !isNamed(entry, group) && holdsWords(query, entry.label, group, entry.also) ? [entry] : []))
  if (meant.length > 0) foundGroups.push({ id: 'meant', label: t('specs.pageBar.searchMeant'), entries: meant })
  return (
    <Menu.Root modal={isPhone} open={isOpen} onOpenChange={next => {
      if (next) openedFrom.current = null
      setOpen(next)
    }}>
      <Menu.Trigger ref={button} aria-haspopup={isBox ? 'dialog' : 'menu'} className={className} aria-label={words} title={words} {...data} {...press.trigger}>
        {goesOn ? <RingAround><Ellipsis className="size-4" /></RingAround> : <Ellipsis aria-hidden="true" />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          ref={box}
          align="end"
          sideOffset={6}
          collisionPadding={12}
          loop
          className="page-bar-menu"
          data-page-bar-entries=""
          {...press.content}
          // While the page loads its name takes the focus as it arrives (`usePageHeadingFocus`). The person is in this menu by then.
          onFocusOutside={event => {
            const to = event.detail.originalEvent.target
            if (!kept?.current || !(to instanceof Element) || !to.hasAttribute('data-names-page')) return
            event.preventDefault()
            box.current?.focus({ preventScroll: true })
          }}
          {...(isBox ? { role: 'dialog', 'aria-orientation': undefined } : {})}
          aria-describedby={children ? saidId : undefined}
          {...(hasSearch ? { onKeyDownCapture: searchKeys } : {})}
          onCloseAutoFocus={event => {
            setQuery('')
            const name = openedFrom.current
            openedFrom.current = null
            if (name?.isConnected && (isFocusLost() || event.currentTarget instanceof HTMLElement && event.currentTarget.contains(document.activeElement))) {
              event.preventDefault()
              return name.focus({ preventScroll: true })
            }
            // What was chosen has put the focus where the person goes on (a window, the agent's box)
            if (!isFocusLost() && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(document.activeElement)) event.preventDefault()
          }}
        >
          {children && <div id={saidId} className="contents">{children}</div>}
          {hasSearch && (
            <label className="page-bar-search">
              <Search aria-hidden="true" />
              <input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t('specs.pageBar.search')} placeholder={t('specs.pageBar.search')} autoComplete="off" spellCheck={false} data-page-bar-search="" />
            </label>
          )}
          {count > 0 && <div className="page-bar-groups" role={isBox ? 'menu' : 'none'} aria-label={isBox ? words : undefined}>
            {foundFirst.length > 0 && (
              <Menu.Group data-bar-group="bar">
                {foundFirst.map(action => <BarEntry key={action.id} entry={action} from={button.current} onChosen={onChosen} />)}
              </Menu.Group>
            )}
            {foundGroups.map(group => (
              <Menu.Group key={group.id} aria-label={group.label} data-bar-group={group.id}>
                {group.label && <div aria-hidden="true" className="page-bar-group">{group.label}</div>}
                {group.entries.map(entry => <BarEntry key={entry.id} entry={entry} from={button.current} onChosen={onChosen} />)}
              </Menu.Group>
            ))}
          </div>}
          {hasSearch && <p role="status" className="page-bar-none">{foundFirst.length + foundGroups.length === 0 && t('specs.pageBar.searchNone', { words: query.trim() })}</p>}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

const ENTRIES = '[role="menuitem"]:not([data-disabled]), [role="menuitemcheckbox"]'

/**
 * The keys of a menu with a search. The menu would read a letter as the start of an entry, also one typed into the field: it goes
 * into the field from everywhere. The arrows go on from the field to the entries.
 */
function searchKeys(event: ReactKeyboardEvent<HTMLElement>): void {
  const box = event.currentTarget
  const field = box.querySelector<HTMLInputElement>('[data-page-bar-search]')
  if (!field || event.nativeEvent.isComposing) return
  const isInField = event.target === field
  const entries = [...box.querySelectorAll<HTMLElement>(ENTRIES)]
  const goTo = event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey) ? entries[0] : event.key === 'ArrowUp' ? entries.at(-1) : undefined
  if (isInField && goTo) {
    event.preventDefault()
    event.stopPropagation()
    goTo.focus()
  } else if (isInField && event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    if (field.value.trim() !== '') entries[0]?.click()
  } else if (isInField && event.key !== 'Escape') {
    event.stopPropagation()
  } else if (!isInField && ((event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) || event.key === 'Backspace')) {
    event.stopPropagation()
    field.focus()
  } else if (!isInField && event.key === 'ArrowUp' && event.target === entries[0]) {
    event.preventDefault()
    event.stopPropagation()
    field.focus()
  }
}

/** Its words whole and short: only one of them is shown, and both are measured. */
function BarMark({ mark: { id, label, short, tone = 'neutral', icon: Icon, hint, onSelect, data }, fit }: { mark: PageBarMark; fit: BarFit['marks'][number] }) {
  return (
    <button type="button" className="page-bar-mark" title={`${label}. ${hint}`} onClick={event => onSelect(event.currentTarget)} data-tone={tone} data-bar-part={id} data-bar-mark={id} data-out={fit === 'hidden' ? '' : undefined} data-short={fit === 'short' ? '' : undefined} {...data}>
      {Icon && <Icon aria-hidden="true" />}
      <span data-words="whole">{label}</span>
      <span data-words="short" aria-hidden="true">{short}</span>
    </button>
  )
}

function markWidths(mark: HTMLElement): { whole: number; short: number } {
  const width = (words: string) => mark.querySelector<HTMLElement>(`[data-words="${words}"]`)?.getBoundingClientRect().width ?? 0
  const [all, whole, short, gap] = [mark.getBoundingClientRect().width, width('whole'), width('short'), parseFloat(getComputedStyle(mark).columnGap) || 0]
  return { whole: Math.ceil(all - short - gap), short: Math.ceil(all - whole - gap) }
}

function widthsOf(bar: HTMLElement) {
  const part = (name: string) => bar.querySelector<HTMLElement>(`[data-bar-part="${name}"]`)?.getBoundingClientRect().width ?? 0
  const style = getComputedStyle(bar)
  const letters = textScale()
  const gap = parseFloat(style.columnGap) || 0
  const room = bar.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd)
  bar.dataset.measuring = ''
  try {
    // the (i) beside the name, and the steps through a list
    const steps = bar.querySelector('[data-bar-walk] > *')?.getBoundingClientRect().width ?? 0
    const neverLeaves = Math.ceil(part('word')) + (steps > 0 ? Math.ceil(steps) + (part('word') > 0 ? gap : 0) : 0)
    return {
      room,
      gap,
      title: Math.ceil(part('title')),
      word: neverLeaves,
      state: Math.ceil(part('state')),
      ...(bar.querySelector('[data-bar-part="state"][data-long]') ? { stateMax: LONG_STATE_MAX } : {}),
      fact: Math.ceil(part('fact')),
      marks: [...bar.querySelectorAll<HTMLElement>('[data-bar-mark]')].map(markWidths),
      people: Math.ceil(part('people')),
      chip: Math.ceil(part('chip')),
      actions: mainFirst([...bar.querySelectorAll<HTMLElement>('[data-bar-action]')], button => button.dataset.primary !== undefined).map(button => Math.ceil(button.getBoundingClientRect().width)),
      // also while it is not there; wider for a finger (page-bar.css)
      menu: Math.ceil(part('menu')) || 16 * letters * (window.matchMedia('(pointer: coarse)').matches ? 2.25 : 1.75),
      letters,
    }
  } finally {
    delete bar.dataset.measuring
  }
}

function namesOf(people: readonly PageBarPerson[], locale: string, more: (count: number) => string): string {
  const names = people.slice(0, NAMED_PEOPLE).map(person => person.name)
  return formatList(people.length > NAMED_PEOPLE ? [...names, more(people.length - NAMED_PEOPLE)] : names, { locale })
}

/** The keys as `aria-keyshortcuts` names them, for the few that differ from what a person reads. */
const ariaKeys = (shortcut: string) => shortcut.replace(/⌘/g, 'Meta+').replace(/⌥/g, 'Alt+').replace(/⇧/g, 'Shift+').replace(/\bCtrl\b/g, 'Control')

function BarButton({ action, isOut }: { action: PageBarAction; isOut: boolean }) {
  const Icon = action.icon
  const isLocked = Boolean(action.notNow) || action.busy === true
  const named = action.goesOn ? `${action.label}. ${action.goesOn}` : action.label
  const hint = action.notNow ?? (action.shortcut ? `${named} (${action.shortcut})` : undefined)
  const shared = {
    ...action.data,
    className: 'page-bar-button',
    title: hint,
    'data-out': isOut ? '' : undefined,
    'data-primary': action.primary ? '' : undefined,
    'data-bar-part': action.id,
    'data-bar-action': action.id,
    'aria-keyshortcuts': action.shortcut ? ariaKeys(action.shortcut) : undefined,
    'aria-disabled': isLocked || undefined,
    children: (
      <>
        {Icon && (action.goesOn ? <RingAround><Icon className="size-4" /></RingAround> : <Icon aria-hidden="true" />)}
        {action.label}
        {action.goesOn && <span className="sr-only">. {action.goesOn}</span>}
      </>
    ),
  }
  if (action.href !== undefined) {
    const { href } = action
    return (
      <a {...shared} href={isLocked ? undefined : href} onClick={event => {
        if (isLocked) return event.preventDefault()
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        event.preventDefault()
        navigateShell(href)
      }} />
    )
  }
  return (
    <button
      type="button"
      {...shared}
      aria-busy={action.busy || undefined}
      aria-expanded={action.expanded}
      aria-controls={action.expanded ? action.controls : undefined}
      onClick={event => !isLocked && action.onSelect(event.currentTarget)}
    />
  )
}

function BarEntry({ entry, from, onChosen }: { entry: PageBarEntry | PageBarAction; from: HTMLElement | null; onChosen(isLink: boolean): void }) {
  const Icon = entry.icon
  const isLocked = Boolean(entry.notNow) || entry.busy === true
  const checked = 'checked' in entry ? entry.checked : undefined
  const select = (event: Event) => {
    if (isLocked) return event.preventDefault()
    if (entry.href !== undefined) return
    onChosen(false)
    // What it opens gives the focus back to where it was, and this entry is gone by then
    from?.focus({ preventScroll: true })
    entry.onSelect(from)
  }
  const shared = {
    ...entry.data,
    className: 'page-bar-entry',
    textValue: entry.label,
    onSelect: select,
    'aria-disabled': isLocked || undefined,
    'aria-busy': entry.busy || undefined,
    'aria-keyshortcuts': entry.shortcut ? ariaKeys(entry.shortcut) : undefined,
    'data-danger': 'danger' in entry && entry.danger ? '' : undefined,
    'data-bar-entry': entry.id,
  }
  const words = (
    <>
      {checked !== undefined ? <Check aria-hidden="true" style={{ visibility: checked ? undefined : 'hidden' }} /> : Icon && (entry.goesOn ? <RingAround><Icon className="size-4" /></RingAround> : <Icon aria-hidden="true" />)}
      <span>
        {entry.label}
        {entry.goesOn && <small>{entry.goesOn}</small>}
        {entry.notNow && <small>{entry.notNow}</small>}
      </span>
      {entry.shortcut && <kbd aria-hidden="true">{entry.shortcut}</kbd>}
    </>
  )
  if (checked !== undefined) return <Menu.CheckboxItem {...shared} checked={checked}>{words}</Menu.CheckboxItem>
  if (entry.href === undefined || isLocked) return <Menu.Item {...shared}>{words}</Menu.Item>
  const { href } = entry
  return (
    <Menu.Item {...shared} asChild>
      <a href={href} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        event.preventDefault()
        onChosen(true)
        navigateShell(href)
      }}>
        {words}
      </a>
    </Menu.Item>
  )
}
