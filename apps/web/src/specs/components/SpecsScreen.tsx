import type { HTMLAttributes, ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { specsHomePath } from '../paths'
import { ShellLink } from './parts'

export const SPECS_PANEL = 'rounded-xl border border-border bg-raised shadow-lift-1'
export const SPECS_PAGE = 'flex w-full min-w-0 flex-col gap-4 px-4 pt-3 pb-6 font-sans text-foreground sm:gap-6 sm:px-8 sm:pt-6 sm:pb-10'
export const SPECS_CONTROL = 'min-h-11 rounded-lg'
export const SPECS_FIELD = `${SPECS_CONTROL} w-full border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent [&:not([aria-invalid=true])]:border-[color:var(--border-control)]`

export function SpecsScreen({ orgSlug, title, description, search, children, ...attributes }: HTMLAttributes<HTMLDivElement> & { orgSlug: string; title: string; description?: string; search?: ReactNode }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()

  return (
    <div className={SPECS_PAGE} {...attributes}>
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
        <div className="flex min-w-0 flex-col gap-2">
          <nav aria-label={t('specs.project.breadcrumb')}>
            <ShellLink href={specsHomePath(orgSlug)} className="inline-flex items-center gap-1.5 text-label-sm font-medium text-muted-foreground underline-offset-4 hover:text-accent hover:underline">
              <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {t('specs.project.home.title')}
            </ShellLink>
          </nav>
          <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-tight outline-none">{title}</h1>
          {description && <p className="max-w-3xl text-label text-muted-foreground sm:text-copy">{description}</p>}
        </div>
        {search && <div className="min-w-0 lg:w-80 lg:shrink-0 xl:w-96">{search}</div>}
      </header>
      {children}
    </div>
  )
}
