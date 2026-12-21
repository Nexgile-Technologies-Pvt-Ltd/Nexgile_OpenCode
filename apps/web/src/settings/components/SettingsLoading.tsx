import { LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function SettingsLoading() {
  const { t } = useTranslation()
  return (
    <div role="status" className="flex items-center justify-center gap-2.5 py-5 text-label-sm text-secondary">
      <LoaderCircle aria-hidden="true" className="size-5 shrink-0 text-accent motion-safe:animate-spin" />
      {t('web.shell.loading')}
    </div>
  )
}

export function SettingsTableSkeleton() {
  const { t } = useTranslation()
  return (
    <div role="status" className="relative">
      <span className="sr-only">{t('web.shell.loading')}</span>
      <div aria-hidden="true" className="divide-y divide-border overflow-hidden rounded-md border border-border">
        {['w-2/3', 'w-1/2', 'w-3/5'].map(width => (
          <div key={width} className="flex items-center gap-4 px-3 py-3.5">
            <div className="flex min-w-0 max-w-3xl flex-1 flex-col gap-2 motion-safe:animate-pulse">
              <div className={`h-2.5 rounded-full bg-foreground/10 ${width}`} />
              <div className="h-2 w-1/3 max-w-48 rounded-full bg-foreground/[0.06]" />
            </div>
            <div className="ms-auto h-2 w-14 rounded-full bg-foreground/[0.08] motion-safe:animate-pulse sm:w-20" />
          </div>
        ))}
      </div>
    </div>
  )
}
