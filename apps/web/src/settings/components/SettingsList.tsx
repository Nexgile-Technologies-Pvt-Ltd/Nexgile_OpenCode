import type { ReactNode } from 'react'
import { Search, type LucideIcon } from 'lucide-react'
import { LookFor } from '@nexgile/ui/look-for'
import { formatNumber } from '../../format'
import { hintRoom } from '../../languages/hint-room'

export function ListCount({ count, more = false }: { count: number; more?: boolean }) {
  return <span className="ml-2 inline-flex rounded-full bg-fill-selected px-2 py-0.5 text-caption font-medium tabular-nums text-secondary">{formatNumber(count)}{more && '+'}</span>
}

export function ListSearch({ label, value, onChange, isWide = false }: { label: string; value: string; onChange(value: string): void; isWide?: boolean }) {
  return (
    <div className={`relative flex min-w-0 flex-1 items-center max-sm:basis-full ${isWide ? '' : 'lg:w-64 lg:max-w-full lg:flex-none'}`} style={hintRoom(label)}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-4 text-tertiary" />
      <LookFor
        aria-label={label}
        placeholder={label}
        value={value}
        onLook={onChange}
        autoComplete="off"
        spellCheck={false}
        className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background pl-9 pr-3 text-label-sm placeholder:text-tertiary"
      />
    </div>
  )
}

export function ListEmpty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <span className="flex flex-col items-center gap-2 rounded-md border border-dashed border-strong bg-sunken px-4 py-8 text-center text-label-sm">
      <Icon className="size-6 text-tertiary" aria-hidden="true" strokeWidth={1.5} />
      <span className="font-medium text-foreground">{title}</span>
      {children && <span className="text-secondary">{children}</span>}
    </span>
  )
}
