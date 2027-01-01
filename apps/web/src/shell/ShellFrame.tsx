/**
 * The frame of the shell's own pages (WEB-01): a header above the page, no footer. The header's
 * right-aligned area takes one element per later issue, each in its own change: WEB-03's
 * organisation switcher (`OrgSwitcher.tsx`, passed by `ShellApp`), OPS-04's help menu
 * (`HelpMenu.tsx`, with OPS-14's "Terms and privacy" and OPS-10's "Send feedback"). OPS-10's beta badge
 * (`BetaBadge.tsx`) follows the product name, then ACC-1's product switch (`ProductNav.tsx`: Agents and Specs). Under the header, OPS-14's line about changed legal documents
 * (`UpdatedBanner`).
 *
 * WEB-12: landmarks `header`, `nav` (the products', the organisation switcher's, and each settings page's own) and `main#main`, and a
 * "Skip to main content" link before them, which moves focus into `main`. WEB-01 focuses a page's heading when the page
 * shows, so that a screen reader names it; Tab from there would pass the link, which comes before the header. While the
 * page's heading still has the focus, Tab goes to the link instead, as it does from the page's start. A heading that has the
 * focus because something below it is gone (`keepFocusIn`) is no page's start.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { holdFingerRoom } from '@nexgile/ui/finger-room'
import { focusNewLinesIn } from '@nexgile/ui/focus-new-lines'
import { keepFocusIn, STAND_IN } from '@nexgile/ui/focus-when-gone'
import { UpdatedBanner } from '../legal/UpdatedBanner'
import { BetaBadge } from './BetaBadge'
import './shell-header.css'
import { ProductNav } from './ProductNav'
import { dismissSelectOnScroll } from './menu-scroll'
import { leaveCaretBehind } from './page-heading'
import { productAreaOf } from './product-area'
import { useShellPath } from './router'
import { speakFor } from './voice'

export function ShellFrame({ children, headerEnd }: { children: ReactNode; headerEnd?: ReactNode }) {
  const { t } = useTranslation()
  const productName = t('web.shell.productName')
  const skip = useRef<HTMLAnchorElement>(null)
  const main = useRef<HTMLElement>(null)
  const area = productAreaOf(useShellPath())
  // Specs and Studio give a finger its room themselves
  const givesFingerRoom = area !== 'specs' && area !== 'studio'
  useLayoutEffect(() => givesFingerRoom ? holdFingerRoom() : undefined, [givesFingerRoom])
  useEffect(dismissSelectOnScroll, [])
  // After an answer that took the place of a form, or a link to another view, the focus is at what is there now
  useEffect(() => keepFocusIn(main.current!), [])
  // After "Show more" by keyboard it is on the first new line, not on the button that these pushed out of sight
  useEffect(() => focusNewLinesIn(main.current!), [])
  // The heading of the next page is read out also to whoever wrote in this one
  useEffect(leaveCaretBehind, [])
  // What became of a press comes after what is read out there
  useEffect(() => speakFor(main.current!), [])
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
      const active = document.activeElement
      if (active?.tagName !== 'H1' || active.hasAttribute(STAND_IN) || !document.getElementById('main')?.contains(active)) return
      event.preventDefault()
      skip.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground" data-shell-frame="">
      {/* WEB-12: the first thing Tab reaches, shown while it has focus. Not a hash link: an invitation keeps its token
          in the address's fragment */}
      <a
        ref={skip}
        href="#main"
        onClick={(event) => {
          event.preventDefault()
          // A project's menu stands in `main` too, before the page: one press goes past it as well
          const target = main.current!.querySelector<HTMLElement>('[data-skip-target]') ?? main.current!
          target.focus()
        }}
        className="sr-only z-modal rounded-md border border-border bg-background px-3 py-2 text-label font-medium text-foreground shadow-elev-2 focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-skip-link=""
      >
        {t('web.a11y.skipToMain')}
      </a>
      <header className="shell-header shrink-0 border-b border-border bg-background">
        <div className="shell-bar">
          <div className="shell-brand">
            <a
              href="/"
              aria-label={productName}
              className="inline-flex h-9 items-center gap-2 rounded-lg text-label font-semibold tracking-tight text-foreground no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <span className="grid size-7 shrink-0 place-items-center">
                <img src="/favicon.svg" alt="" width="27" height="27" />
              </span>
              <span className="shell-name">{productName}</span>
            </a>
            <BetaBadge />
          </div>
          <ProductNav />
          <div className="shell-tools" data-shell-header-end="">
            {/* EAS-5: the search of the product whose page shows, which puts it here itself (`specs/search/HeaderSearch.tsx`) */}
            <div className="shell-search" data-shell-search="" data-in-specs={area === 'specs' ? '' : undefined} />
            {headerEnd}
          </div>
        </div>
      </header>
      <UpdatedBanner />
      <main ref={main} id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none">{children}</main>
    </div>
  )
}
