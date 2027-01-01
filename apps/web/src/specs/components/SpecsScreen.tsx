import type { HTMLAttributes, ReactNode } from 'react'
import { ArrowLeft, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { specsHomePath } from '../paths'
import { SPECS_PAGE } from './specs-styles'
import { useSpecsTitle } from './page-title'
import { ShellLink } from './parts'

export { SPECS_PAGE, SPECS_PANEL, SPECS_CONTROL, SPECS_FIELD } from './specs-styles'

export function SpecsSectionHeading({ icon: Icon, children, className = '', ...props }: HTMLAttributes<HTMLHeadingElement> & { icon: LucideIcon }) {
  return (
    <h2 className={`flex min-w-0 items-center gap-2.5 text-lg font-semibold tracking-tight text-foreground ${className}`} {...props}>
      <Icon aria-hidden="true" className="size-8 shrink-0 rounded-lg bg-accent-tint p-2 text-accent" />
      {children}
    </h2>
  )
}

export function SpecsScreen({ orgSlug, title, description, search, children, ...attributes }: HTMLAttributes<HTMLDivElement> & { orgSlug: string; title: string; description?: string; search?: ReactNode }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  // Below the title that a page sets itself (`useShellTitle`)
  useSpecsTitle(title, null, 0)

  return (
    <div className={SPECS_PAGE} {...attributes}>
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
        <div className="flex min-w-0 flex-col gap-2">
          <nav aria-label={t('specs.project.breadcrumb')}>
            <ShellLink href={specsHomePath(orgSlug)} className="inline-flex items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent">
              <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {t('specs.project.home.title')}
            </ShellLink>
          </nav>
          <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-tight outline-none">{title}</h1>
          {description && <p className="max-w-3xl text-label text-muted-foreground sm:text-copy">{description}</p>}
        </div>
        {search && <div className="min-w-0 empty:hidden lg:w-80 lg:shrink-0 xl:w-96">{search}</div>}
      </header>
      {children}
    </div>
  )
}
