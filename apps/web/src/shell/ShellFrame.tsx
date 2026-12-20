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
 * page's heading still has the focus, Tab goes to the link instead, as it does from the page's start.
 */
import { type ReactNode, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { UpdatedBanner } from '../legal/UpdatedBanner'
import { BetaBadge } from './BetaBadge'
import { HelpMenu } from './HelpMenu'
import { ProductNav } from './ProductNav'

export function ShellFrame({ children, headerEnd }: { children: ReactNode; headerEnd?: ReactNode }) {
  const { t } = useTranslation()
  const skip = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
      const active = document.activeElement
      if (active?.tagName !== 'H1' || !document.getElementById('main')?.contains(active)) return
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
          document.getElementById('main')?.focus()
        }}
        className="sr-only z-modal rounded-md border border-border bg-background px-3 py-2 text-label font-medium text-foreground shadow-elev-2 focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-skip-link=""
      >
        {t('web.a11y.skipToMain')}
      </a>
      {/* px-3 and gap-1.5 on a phone: at 320 px with a wider system font (DejaVu Sans, as on Linux) the row ran 4 px over
          the window (#821); sm and up keep px-4 and gap-3 */}
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border/50 px-3 sm:gap-3 sm:px-4">
        <a href="/" className="text-label font-semibold text-foreground no-underline">
          {t('web.shell.productName')}
        </a>
        <BetaBadge />
        {/* ACC-1: Agents and Specs, on an organisation's pages */}
        <ProductNav />
        {/* min-w-0: on a narrow phone the organisation's name gives way, so Help stays in the window (WEB-12); the
            gaps narrow on a phone, so the product links (ACC-1) leave the switcher room for its arrow at 320 px */}
        <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2" data-shell-header-end="">
          {headerEnd}
          <HelpMenu />
        </div>
      </header>
      <UpdatedBanner />
      <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none">{children}</main>
    </div>
  )
}
