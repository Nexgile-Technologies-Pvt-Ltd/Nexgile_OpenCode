import * as React from 'react'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getMenuIcon } from './menu-icons'
import { motion, AnimatePresence } from 'motion/react'
import { useRegisterDismissibleLayer } from '@/context/DismissibleLayerContext'
import { CraftAgentsSymbol } from '../icons/CraftAgentsSymbol'
import { SquarePenRounded } from '../icons/SquarePenRounded'
import { SETTINGS_ICONS } from '../icons/SettingsIcons'
import { TopBarButton } from '../ui/TopBarButton'
import { MobileMenuPage } from './MobileMenuPage'
import { MobileMenuItem, type MobileMenuItemAffordance } from './MobileMenuItem'
import {
  buildMobileMenuPages,
  type MobileMenuPage as PageDefinition,
  type MobileMenuPageId,
  type MobileMenuRow,
} from './mobile-menu-pages'
import type { AppMenuProps } from './types'
import { useSettingsMenuItems } from '@/host/settings-pages'
import { useRoleAllows } from '@/host'

const SNAPPY_SPRING = { type: 'spring' as const, stiffness: 400, damping: 36, mass: 0.8 }
const BACKDROP_FADE = { duration: 0.18 }

type StackAction =
  | { type: 'open' }
  | { type: 'close' }
  | { type: 'push'; page: MobileMenuPageId }
  | { type: 'pop' }
  | { type: 'reset' }

interface SheetState {
  isOpen: boolean
  /** Page IDs currently on the stack. The first is always 'root'. */
  stack: MobileMenuPageId[]
}

const INITIAL_STATE: SheetState = { isOpen: false, stack: ['root'] }

function stackReducer(state: SheetState, action: StackAction): SheetState {
  switch (action.type) {
    case 'open':
      return { isOpen: true, stack: ['root'] }
    case 'close':
      return { isOpen: false, stack: ['root'] }
    case 'push':
      // Guard against pushing duplicates if motion fires twice.
      if (state.stack[state.stack.length - 1] === action.page) return state
      return { ...state, stack: [...state.stack, action.page] }
    case 'pop':
      if (state.stack.length <= 1) return state
      return { ...state, stack: state.stack.slice(0, -1) }
    case 'reset':
      return INITIAL_STATE
  }
}

function getIcon(name: string): React.ComponentType<{ className?: string }> | null {
  return getMenuIcon(name)
}

function renderRowIcon(iconName: string, rowId: string): React.ReactNode {
  // The schema's "newChat" item declares icon: 'SquarePen' but we render the
  // local rounded variant to match the desktop dropdown.
  if (rowId === 'newChat') {
    return <SquarePenRounded className="h-5 w-5" />
  }
  // Settings rows pull from the dedicated SETTINGS_ICONS map (custom-shaped icons).
  const settingsKey = rowId.startsWith('settings-') ? rowId.replace(/^settings-/, '') : null
  if (settingsKey && settingsKey !== 'overview') {
    const Icon = SETTINGS_ICONS[settingsKey as keyof typeof SETTINGS_ICONS]
    if (Icon) return <Icon className="h-5 w-5" />
  }
  const Icon = getIcon(iconName)
  return Icon ? <Icon className="h-5 w-5" /> : null
}

function affordanceFor(action: MobileMenuRow['action']): MobileMenuItemAffordance {
  switch (action.kind) {
    case 'navigate':
      return 'chevron'
    case 'url':
      return 'external'
    default:
      return 'none'
  }
}

/**
 * Mobile AppMenu — Craft logo trigger that opens a full-screen, navigation-stack sheet.
 *
 * Mounted only when `AppShellContext.isCompactMode === true` via the `AppMenu` router.
 *
 * Sheet rendering is portalled into the closest element marked with
 * `data-mobile-menu-root` (PanelStackContainer in production, MobileWebUIFrame
 * in the playground). Falls back to `document.body` if no marker is found.
 */
export function MobileAppMenu(props: AppMenuProps) {
  const { t } = useTranslation()
  const [state, dispatch] = useReducer(stackReducer, INITIAL_STATE)
  const [isDebugMode, setIsDebugMode] = useState(false)

  useEffect(() => {
    // A failed call (a web workspace page between two connections) is not debug mode, as in DesktopAppMenu
    window.electronAPI.isDebugMode().then(setIsDebugMode, () => setIsDebugMode(false))
  }, [])

  // The focus goes into the menu with it and back to its button, for whoever has a keyboard on the phone or hears the page
  const triggerRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !state.isOpen && (document.activeElement === document.body || document.activeElement?.closest('[data-mobile-menu-layer]'))) triggerRef.current?.focus({ preventScroll: true })
    wasOpen.current = state.isOpen
  }, [state.isOpen])

  const settingsItems = useSettingsMenuItems()
  const mayStart = useRoleAllows('sessions:create')
  const pages = useMemo(
    () => buildMobileMenuPages({ hasNewWindow: !!props.onNewWindow, mayStart, isDebugMode, settingsItems, places: props.places }),
    [props.onNewWindow, mayStart, isDebugMode, settingsItems, props.places],
  )

  const close = React.useCallback(() => dispatch({ type: 'close' }), [])
  const pop = React.useCallback(() => dispatch({ type: 'pop' }), [])

  // NOTE: We deliberately do NOT bridge to `window.history` here. NavigationContext
  // owns `history.pushState` for the app's routing, and any `history.back()` call
  // on close races with route changes fired from menu actions (e.g. Settings → AI),
  // rolling them back. iOS Safari edge-swipe-back will navigate the whole tab away
  // instead of popping a sub-page — accept that as a known UX gap; the close X
  // and back chevron are the supported dismissal paths.

  // Register with the dismissible layer registry so Escape/back behavior nests cleanly.
  // Priority 0 keeps us under permission/credential prompts (which register higher).
  const layerRegistration = useMemo(
    () => state.isOpen ? {
      id: 'mobile-app-menu',
      type: 'modal' as const,
      priority: 0,
      isOpen: true,
      close,
      canBack: () => state.stack.length > 1,
      back: () => {
        if (state.stack.length > 1) {
          pop()
          return true
        }
        return false
      },
    } : null,
    [state.isOpen, state.stack.length, close, pop],
  )
  useRegisterDismissibleLayer(layerRegistration)

  const dispatchAction = (row: MobileMenuRow) => {
    switch (row.action.kind) {
      case 'navigate':
        dispatch({ type: 'push', page: row.action.to })
        return
      case 'callback':
        switch (row.action.key) {
          case 'newChat': props.onNewChat(); break
          case 'newWindow': props.onNewWindow?.(); break
          case 'openSettings': props.onOpenSettings(); break
        }
        close()
        return
      case 'place':
        row.action.open()
        close()
        return
      case 'settingsSubpage':
        props.onOpenSettingsSubpage(row.action.subpage)
        close()
        return
      case 'url':
        window.electronAPI.openUrl(row.action.url)
        close()
        return
      case 'electronApi':
        switch (row.action.method) {
          case 'checkForUpdates': window.electronAPI.checkForUpdates(); break
          case 'installUpdate': window.electronAPI.installUpdate(); break
          case 'menuToggleDevTools': window.electronAPI.menuToggleDevTools(); break
        }
        return
    }
  }

  return (
    <>
      <TopBarButton
        ref={triggerRef}
        aria-haspopup="dialog"
        aria-expanded={state.isOpen}
        onClick={() => state.isOpen ? close() : dispatch({ type: 'open' })}
        aria-label={t('menu.craftMenu')}
        data-state={state.isOpen ? 'open' : 'closed'}
        data-mobile-menu-open=""
        className="rounded-[8px]"
      >
        <CraftAgentsSymbol className="!h-5 !w-auto text-accent" />
      </TopBarButton>
      <MobileMenuSheet
        state={state}
        pages={pages}
        onPop={pop}
        onClose={close}
        onActivateRow={dispatchAction}
        t={t}
      />
    </>
  )
}

interface SheetProps {
  state: SheetState
  pages: PageDefinition[]
  onPop: () => void
  onClose: () => void
  onActivateRow: (row: MobileMenuRow) => void
  t: (key: string) => string
}

function MobileMenuSheet({ state, pages, onPop, onClose, onActivateRow, t }: SheetProps) {
  const portalTarget = useMobileMenuPortalTarget(state.isOpen)
  const layerRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (state.isOpen) sheetRef.current?.focus({ preventScroll: true })
  }, [state.isOpen, portalTarget])
  // Once closed, the sheet is out of reach at once while it slides away: no taps, no focus, nothing for a screen
  // reader. The page under it never waits for the exit animation, which on a phone now and then did not finish and
  // left an invisible layer over the page that took every tap.
  useLayoutEffect(() => {
    if (layerRef.current) layerRef.current.inert = !state.isOpen
  }, [state.isOpen, portalTarget])
  if (!portalTarget) return null

  // True while the sheet is open OR animating out — AnimatePresence handles the rest.
  const sheet = (
    <div ref={layerRef} className="contents" style={state.isOpen ? undefined : { pointerEvents: 'none' }} data-mobile-menu-layer="">
      <AnimatePresence>
        {state.isOpen && (
          <motion.div
            key="mobile-app-menu-sheet"
            className="absolute inset-0 z-modal"
            initial="closed"
            animate="open"
            exit="closed"
          >
            {/* Backdrop dim — only meaningful when the portal target has visible siblings,
                but cheap and harmless otherwise. */}
            <motion.div
              className="absolute inset-0 bg-foreground/30"
              variants={{ open: { opacity: 1 }, closed: { opacity: 0 } }}
              transition={BACKDROP_FADE}
              onClick={onClose}
            />
            <motion.div
              className="absolute inset-0 bg-background overflow-hidden outline-none"
              role="dialog"
              aria-modal="true"
              aria-label={t('menu.craftMenu')}
              tabIndex={-1}
              ref={sheetRef}
              variants={{ open: { y: '0%' }, closed: { y: '100%' } }}
              transition={SNAPPY_SPRING}
            >
              <PageStack
                pages={pages}
                stack={state.stack}
                onPop={onPop}
                onClose={onClose}
                onActivateRow={onActivateRow}
                t={t}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )

  return createPortal(sheet, portalTarget)
}

interface PageStackProps {
  pages: PageDefinition[]
  stack: MobileMenuPageId[]
  onPop: () => void
  onClose: () => void
  onActivateRow: (row: MobileMenuRow) => void
  t: (key: string) => string
}

/**
 * Renders the page stack with a slide-in / slide-out animation per sub-page.
 * Lower pages stay rendered underneath but are visually covered.
 */
function PageStack({ pages, stack, onPop, onClose, onActivateRow, t }: PageStackProps) {
  return (
    <div className="absolute inset-0">
      {stack.map((pageId, depth) => {
        const page = pages.find((p) => p.id === pageId)
        if (!page) return null
        return (
          <motion.div
            key={pageId}
            className="absolute inset-0"
            initial={depth === 0 ? false : { x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SNAPPY_SPRING}
          >
            <MobileMenuPage
              title={page.title ?? t(page.titleKey)}
              showBack={depth > 0}
              onBack={onPop}
              onClose={onClose}
            >
              <ul className="py-2">
                {page.rows.map((row) => (
                  <li key={row.id}>
                    <MobileMenuItem
                      icon={row.icon ? <span className="contents [&_svg]:size-5">{row.icon}</span> : renderRowIcon(row.iconName, row.id)}
                      label={row.title ?? t(row.labelKey)}
                      affordance={affordanceFor(row.action)}
                      onClick={() => onActivateRow(row)}
                    />
                  </li>
                ))}
              </ul>
            </MobileMenuPage>
          </motion.div>
        )
      })}
    </div>
  )
}

/**
 * Resolves the portal target for the sheet. Returns `null` until the document is
 * available (SSR-safety / initial mount) and re-resolves whenever the sheet opens
 * so demos that mount after the first render still work.
 */
function useMobileMenuPortalTarget(isOpen: boolean): HTMLElement | null {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!isOpen) return
    const found = document.querySelector('[data-mobile-menu-root]')
    setTarget((found as HTMLElement | null) ?? document.body)
  }, [isOpen])
  return target
}
