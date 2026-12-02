/**
 * "Only in the desktop app" (WEB-06): the providers and sign-in methods a hosted runner cannot use, listed with
 * their reason so people know they exist, never as a form that cannot work. A disclosure, closed at first.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, Monitor } from 'lucide-react'

export interface DesktopOnlyItem {
  id: string
  label: string
  /** A `cloud.ai.*` key: why the cloud does not offer it (RUN-11's reason). */
  reasonKey: string
}

export function DesktopOnlyGroup({ items, 'data-testid': testId = 'desktop-only-group' }: { items: DesktopOnlyItem[]; 'data-testid'?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const listId = useId()
  if (items.length === 0) return null
  return (
    <div className="rounded-md bg-foreground-2 px-3 py-2" data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(value => !value)}
        className="flex w-full items-center gap-1.5 text-left text-label-sm font-medium text-secondary hover:text-foreground"
      >
        {open ? <ChevronDown aria-hidden className="size-3.5 shrink-0" /> : <ChevronRight aria-hidden className="size-3.5 shrink-0" />}
        <Monitor aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">{t('cloud.ai.desktopOnly.title', { count: items.length })}</span>
      </button>
      <ul id={listId} hidden={!open} className="mt-1.5 space-y-1.5" aria-label={t('cloud.ai.desktopOnly.title', { count: items.length })}>
        {items.map(item => (
          <li key={item.id} className="text-label-sm" data-desktop-only={item.id}>
            <span className="font-medium text-foreground">{item.label}</span>
            <span className="text-tertiary"> · {t(item.reasonKey)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
