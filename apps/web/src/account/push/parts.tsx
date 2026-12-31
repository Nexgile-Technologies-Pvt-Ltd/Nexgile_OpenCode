/** Small pieces of the messages part of the Notifications page (EVR-1). */
import type { ReactNode } from 'react'

/** A switch that can also stand between the two (`some` of what is under it): a checkbox, because a switch has no such state. */
export function KindSwitch({ value, label, name, describedBy, onPress }: { value: 'on' | 'off' | 'some'; label: string; name: string; describedBy?: string; onPress(): void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={value === 'some' ? 'mixed' : value === 'on'}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={onPress}
      data-push-switch={name}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors before:absolute before:-inset-x-1 before:-inset-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${value === 'on' ? 'border-accent-solid bg-accent-solid' : value === 'some' ? 'border-accent-solid bg-accent-tint' : 'border-transparent bg-foreground/55'}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block rounded-full shadow transition-transform motion-reduce:transition-none forced-colors:bg-[CanvasText] ${value === 'some' ? 'h-1 w-3 translate-x-2.5 bg-accent-solid' : `size-3.5 bg-background ${value === 'on' ? 'translate-x-4' : 'translate-x-0.5'}`}`}
      />
    </button>
  )
}

/** A card of the page: its heading, what stands beside it, and the rest below. */
export function PushCard({ id, title, note, beside, tone = 'raised', children, ...data }: { id: string; title: string; note?: ReactNode; beside?: ReactNode; tone?: 'raised' | 'sunken'; children?: ReactNode }) {
  return (
    <section aria-labelledby={id} className={`flex min-w-0 flex-col gap-3 rounded-lg border border-border p-4 sm:p-5 ${tone === 'raised' ? 'bg-raised shadow-lift-1' : 'bg-sunken'}`} {...data}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-44 flex-col gap-1">
          <h3 id={id} className="text-label font-semibold">{title}</h3>
          {note && <div className="text-label-sm text-secondary">{note}</div>}
        </div>
        {beside}
      </div>
      {children}
    </section>
  )
}
