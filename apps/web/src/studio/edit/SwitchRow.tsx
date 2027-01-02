/**
 * A tool of an agent that no other file describes: a switch with its name, what it is, and, once it is on, a button that opens what somebody can say
 * about it.
 */
import { useId, type ReactNode } from 'react'
import { FOCUS } from '../changes/parts'

export interface SwitchRowProps {
  name: string
  /** One line below the name. */
  about: string
  isOn: boolean
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  /** What the check says about it that is no mistake. It shows only without a mistake. */
  hint?: string | null
  /** For the tests and the styles: `data-calculate="on"`. */
  mark: string
  /** One word behind the name, such as what kind of tool it is. */
  badge?: string
  onTurn(): void
  /** The button that opens the rest. Null: nothing can be opened, or it has to stay open. */
  more: { words: string; label: string } | null
  isOpen: boolean
  onOpen(): void
  children: ReactNode
}

export function SwitchRow({ name, about, isOn, disabled, problem, hint = null, mark, badge, onTurn, more, isOpen, onOpen, children }: SwitchRowProps) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-2" {...{ [`data-${mark}`]: isOn ? 'on' : 'off' }}>
      <div className="flex min-w-0 items-center gap-2.5">
        {/* The second click of a double click would take it back */}
        <button
          type="button" role="switch" aria-checked={isOn} aria-labelledby={`${id}-name`} aria-describedby={`${id}-about`} disabled={disabled} onClick={({ detail }) => { if (detail < 2) onTurn() }}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${FOCUS} ${isOn ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)]'}`}
        >
          <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform ${isOn ? 'translate-x-4 rtl:-translate-x-4 bg-background' : 'translate-x-0.5 rtl:-translate-x-0.5 bg-[color:var(--border-control)]'}`} />
        </button>
        <div className="min-w-0 flex-1">
          <p id={`${id}-name`} className="wrap-anywhere">{name}</p>
          <p id={`${id}-about`} className="text-label-sm text-secondary wrap-anywhere">{about}</p>
        </div>
        {badge && <span className="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-label-sm text-[color:var(--success-text)]">{badge}</span>}
        {more && (
          <button
            type="button" aria-expanded={isOpen} aria-controls={`${id}-more`} aria-label={more.label} onClick={onOpen}
            className={`min-h-7 shrink-0 rounded-full border border-border bg-background px-2.5 text-label-sm hover:bg-fill-hover ${FOCUS}`}
          >
            {more.words}
          </button>
        )}
      </div>
      {(problem ?? hint) && <p dir="auto" className={`text-label-sm wrap-anywhere ${problem ? 'text-destructive' : 'text-[color:var(--info-text)]'}`}>{problem ?? hint}</p>}
      <div id={`${id}-more`} hidden={!isOpen} className="border-s border-border ps-3">{isOpen && children}</div>
    </div>
  )
}
