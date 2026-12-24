/**
 * "Only in the desktop app" (WEB-06): the providers and sign-in methods a hosted runner cannot use, listed with
 * their reason so people know they exist, never as a form that cannot work. A disclosure, closed at first.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Monitor } from 'lucide-react'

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
    <div className="@container rounded-lg border border-subtle bg-sunken/50" data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(value => !value)}
        className="group flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-fill-hover">
          <Monitor aria-hidden className="size-4" strokeWidth={1.75} />
        </span>
        <span className="min-w-0 flex-1">{t('cloud.ai.desktopOnly.title', { count: items.length })}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 group-aria-expanded:rotate-180" />
      </button>
      <ul
        id={listId}
        hidden={!open}
        className="grid list-none gap-2 border-t border-subtle p-2.5 @sm:grid-cols-2 [&[hidden]]:hidden"
        aria-label={t('cloud.ai.desktopOnly.title', { count: items.length })}
      >
        {items.map(item => (
          <li key={item.id} className="min-w-0 rounded-md border border-subtle bg-paper px-3 py-2.5 text-label-sm" data-desktop-only={item.id}>
            <span className="block font-medium text-foreground">{item.label}</span>
            <p className="mt-1 leading-relaxed text-secondary">{t(item.reasonKey)}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}
