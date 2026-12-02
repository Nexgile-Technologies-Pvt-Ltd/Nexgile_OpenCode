/**
 * The frame of the shell's own pages (WEB-01): a header above the page, no footer. The header's
 * right-aligned area takes one element per later issue, each in its own change: WEB-03's
 * organisation switcher (`OrgSwitcher.tsx`, passed by `ShellApp`), OPS-04's help menu
 * (`HelpMenu.tsx`, with OPS-14's "Terms and privacy" and OPS-10's "Send feedback"). OPS-10's beta badge
 * (`BetaBadge.tsx`) follows the product name. Under the header, OPS-14's line about changed legal documents
 * (`UpdatedBanner`).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { UpdatedBanner } from '../legal/UpdatedBanner'
import { BetaBadge } from './BetaBadge'
import { HelpMenu } from './HelpMenu'

export function ShellFrame({ children, headerEnd }: { children: ReactNode; headerEnd?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border/50 px-4">
        <a href="/" className="text-label font-semibold text-foreground no-underline">
          {t('web.shell.productName')}
        </a>
        <BetaBadge />
        <div className="ml-auto flex items-center gap-2" data-shell-header-end="">
          {headerEnd}
          <HelpMenu />
        </div>
      </header>
      <UpdatedBanner />
      <main className="min-h-0 flex-1 overflow-auto">{children}</main>
    </div>
  )
}
