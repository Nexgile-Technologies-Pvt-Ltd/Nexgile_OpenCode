import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

interface SettingsCardProps {
  id: string
  title: ReactNode
  subtitle?: ReactNode
  icon: LucideIcon
  children: ReactNode
  action?: ReactNode
  toolbar?: ReactNode
  footer?: ReactNode
  danger?: boolean
  accent?: boolean
}

/** An action sits beside its description on wide screens, or below it on narrow screens. */
export function SettingsCard({ id, title, subtitle, icon: Icon, children, action, toolbar, footer, danger, accent = !action }: SettingsCardProps) {
  const tone = danger ? 'bg-destructive-tint text-destructive' : accent ? 'bg-accent-tint text-accent' : 'bg-sunken text-secondary'
  return (
    <section aria-labelledby={id} className={`@container min-w-0 rounded-lg border bg-raised shadow-lift-1 ${danger ? 'border-destructive/40' : 'border-border'}`}>
      {/* The title keeps 10rem: with larger text the toolbar wraps, and does not push the title out of sight. On a phone
          with letters of twice the size, a long word ("Confidentiality") has no room beside the icon: it goes below. */}
      <div className={`grid grid-cols-[auto_minmax(0,1fr)] items-center @max-[13rem]:grid-cols-1 gap-x-3 gap-y-4 p-4 @max-[13rem]:p-3 sm:p-6 ${action || toolbar ? 'lg:grid-cols-[auto_minmax(10rem,1fr)_minmax(0,auto)]' : ''}`}>
        <span className={`grid size-10 place-items-center self-start rounded-lg sm:self-center ${tone}`}>
          <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className={`break-words text-label-lg font-semibold ${danger ? 'text-destructive' : ''}`}>{title}</h2>
          {subtitle && <div className="text-label-sm text-secondary">{subtitle}</div>}
          {action && children}
        </div>
        {toolbar && <div className="col-span-full min-w-0 lg:col-span-1">{toolbar}</div>}
        {action ? <div className="col-span-full flex min-w-0 justify-end lg:col-span-1 lg:ms-4">{action}</div> : <div className="col-span-full flex min-w-0 flex-col gap-4">{children}</div>}
      </div>
      {footer && <div className="rounded-b-lg border-t border-border bg-sunken px-4 py-3 sm:px-6">{footer}</div>}
    </section>
  )
}
