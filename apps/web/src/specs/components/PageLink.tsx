import { useId } from 'react'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { ShellLink } from './parts'

const iconColors = {
  accent: 'bg-accent-tint text-accent',
  success: 'bg-success-tint text-success',
  neutral: 'bg-sunken text-secondary',
  info: 'bg-info-tint text-info',
}

interface PageLinkProps {
  href: string
  icon: LucideIcon
  color?: keyof typeof iconColors
  label: string
  description?: string
}

export function PageLink({ icon: Icon, color = 'accent', label, description, ...props }: PageLinkProps) {
  const descriptionId = useId()
  const compact = description === undefined
  return (
    <ShellLink
      {...props}
      aria-label={label}
      aria-describedby={compact ? undefined : descriptionId}
      className={`group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-raised hover:border-accent/40 ${compact ? 'h-full p-2.5 text-label-sm font-medium no-underline hover:text-accent' : 'p-3 shadow-lift-1 transition-colors hover:bg-accent-tint/30 focus-visible:border-accent 2xl:px-4'}`}
    >
      <span className={`grid shrink-0 place-items-center ${compact ? 'size-8 rounded-lg' : 'size-10 rounded-xl'} ${iconColors[color]}`}>
        <Icon aria-hidden="true" className={compact ? 'size-4' : 'size-5'} strokeWidth={compact ? 2 : 1.75} />
      </span>
      {compact ? (
        <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
      ) : (
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
          <span className="text-label font-semibold group-hover:text-accent group-focus-visible:text-accent">{label}</span>
          <span id={descriptionId} className="text-label-sm text-muted-foreground">{description}</span>
        </span>
      )}
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-accent group-focus-visible:text-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 rtl:rotate-180 rtl:motion-safe:group-hover:-translate-x-0.5" />
    </ShellLink>
  )
}
