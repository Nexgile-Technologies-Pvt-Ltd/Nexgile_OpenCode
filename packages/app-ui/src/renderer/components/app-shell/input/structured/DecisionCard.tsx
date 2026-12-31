import * as React from 'react'
import { cn } from '@/lib/utils'
import { WaitsForOthers } from '@/components/WaitsForOthers'

/**
 * Decision card anatomy (design spec §7.6, mockup `.decision`): a raised card with a status ring,
 * a 28px tinted icon tile, a label-lg title, secondary detail text indented under the title,
 * a sunken mono well for the call detail, then a row of actions and an optional quiet foot.
 *
 * Inside the composer (InputContainer) the card material comes from the composer slot, which
 * also draws the ring (`decisionRingClass`); `standalone` cards draw their own.
 * The card is its own container: when it is narrower than 32rem (compact, small popovers) the
 * indent goes away and actions become 40px buttons sharing full-width rows.
 */

export type DecisionTone = 'info' | 'danger'

/** Status ring around the card (ring + elevation, no literal shadows). */
export function decisionRingClass(tone: DecisionTone): string {
  return tone === 'danger'
    ? 'ring-1 ring-[color:var(--destructive-border)]'
    : 'ring-1 ring-[color:var(--info-border)]'
}

const ICON_TILE_TONE: Record<DecisionTone, string> = {
  info: 'bg-info-tint text-info',
  danger: 'bg-destructive-tint text-destructive',
}

/** Content under the title lines up with the title (28px tile + 10px gap) on wide cards. */
const INDENT = 'ml-[38px] @max-lg/decision:ml-0'

/** Action buttons: 32px (Button size lg) on wide cards, 40px and sharing the row when narrow. */
export const DECISION_ACTION = '@max-lg/decision:h-control-xl @max-lg/decision:flex-auto'

interface DecisionCardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone: DecisionTone
  /** Draw the card material itself (not hosted by the composer slot) */
  standalone?: boolean
}

export const DecisionCard = React.forwardRef<HTMLDivElement, DecisionCardProps>(function DecisionCard(
  { tone, standalone = false, className, children, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      data-decision-tone={tone}
      className={cn(
        '@container/decision flex h-full flex-col overflow-hidden text-foreground',
        standalone && cn('rounded-xl bg-raised shadow-elev-2', decisionRingClass(tone)),
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
})

/** Title and the first lines of what is asked, in rem. */
const LEAST_BODY = 6

/**
 * A card too low for its actions and the first lines of its question (a phone turned to its side, an open keyboard,
 * letters at 200 %) left the question no line at all: a person saw Yes and No and not what for. There the whole card
 * scrolls, from the question down to the actions.
 */
export function isDecisionTooLow({ card, others, body, rem }: { card: number; others: number; body: number; rem: number }): boolean {
  return card - others < Math.min(body, LEAST_BODY * rem) - 1
}

/**
 * Scroll region: grows to the available height and scrolls before the actions disappear. It opens at its top: the card
 * is still low when its first field takes the focus, and the browser scrolled that field into view, past the title that
 * says who asks and the field's own label.
 */
export function DecisionBody({ className, children }: { className?: string; children: React.ReactNode }) {
  const bodyRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0 }, [])
  React.useLayoutEffect(() => {
    const body = bodyRef.current, card = body?.parentElement
    if (!body || !card || typeof ResizeObserver === 'undefined') return
    const others = [...card.children].filter((el): el is HTMLElement => el !== body && el instanceof HTMLElement)
    const measure = () => {
      const isLow = isDecisionTooLow({
        card: card.clientHeight,
        others: others.reduce((sum, el) => sum + el.offsetHeight, 0),
        body: body.scrollHeight,
        rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
      })
      body.toggleAttribute('data-low', isLow)
      card.style.overflowY = isLow ? 'auto' : ''
    }
    const observer = new ResizeObserver(measure)
    for (const el of [card, ...others]) observer.observe(el)
    return () => { observer.disconnect(); card.style.overflowY = '' }
  }, [])
  return (
    <div ref={bodyRef} className={cn('min-h-0 flex-1 overflow-y-auto px-3.5 pt-3.5 data-low:flex-[1_0_auto]', className)}>
      {children}
    </div>
  )
}

export function DecisionHeader({
  tone,
  icon,
  title,
  aside,
}: {
  tone: DecisionTone
  icon: React.ReactNode
  title: React.ReactNode
  /** Quiet trailing context after the title (e.g. the source name) */
  aside?: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className={cn('grid size-7 shrink-0 place-items-center rounded-md [&_svg]:size-4', ICON_TILE_TONE[tone])} aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 text-label-lg font-semibold">
        {title}
        {aside && <span className="ml-2 text-label font-normal text-tertiary">{aside}</span>}
      </div>
    </div>
  )
}

/** Indented column under the title: impact text, risk chips, the call-detail well, form fields. */
export function DecisionDetails({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('mt-1.5 pb-0.5', INDENT, className)}>
      {children}
    </div>
  )
}

/** Call detail in a sunken mono well; keeps its own max height and scrolls inside. `region` names it and lets the keyboard scroll it. */
export function DecisionPreview({ className, region, children }: { className?: string; region?: string; children: React.ReactNode }) {
  return (
    <div
      {...(region ? { role: 'region', 'aria-label': region, tabIndex: 0 } : {})}
      className={cn(
        'mt-2.5 max-h-24 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-sunken px-2.5 py-2',
        'font-mono text-mono-ui text-secondary ring-1 ring-inset ring-separator',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** Whether the person may answer the card: false for somebody whose own roles do not let them (CTL-3), who reads that in the place of its buttons. */
export const MayDecideContext = React.createContext(true)

export function DecisionActions({ className, children }: { className?: string; children: React.ReactNode }) {
  const mayDecide = React.useContext(MayDecideContext)
  return (
    <div className={cn('flex shrink-0 flex-wrap items-center gap-2 px-3.5 pt-3 pb-3', className)}>
      <div className={cn('flex min-w-0 flex-1 flex-wrap items-center gap-2', INDENT)}>
        {mayDecide ? children : <WaitsForOthers />}
      </div>
    </div>
  )
}

/** Quiet foot under the actions (what "Always allow" does, where credentials go). */
export function DecisionFoot({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="-mt-1 flex shrink-0 items-center gap-1.5 px-3.5 pb-3 text-label-sm text-tertiary [&_svg]:size-3.5 [&_svg]:shrink-0">
      <div className={cn('flex min-w-0 items-center gap-1.5', INDENT)}>
        {icon}
        <span className="min-w-0">{children}</span>
      </div>
    </div>
  )
}

/** Spacer that pushes trailing actions (Deny / Cancel) right on wide cards; gone when narrow. */
export function DecisionSpacer() {
  return <span className="flex-1 @max-lg/decision:hidden" aria-hidden="true" />
}
