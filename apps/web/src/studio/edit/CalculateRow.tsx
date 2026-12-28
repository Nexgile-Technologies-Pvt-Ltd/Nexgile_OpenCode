/**
 * "Calculate with code" among the tools of an agent (SBX-3, docs/agents/calculate.md): a switch, and how much a program may take. Nothing is
 * chosen for the person, so the limits are open as long as the time is missing.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Json } from '@nexgile/agent-spec/schema'
import { FOCUS } from '../changes/parts'
import { formatNumber } from '../../format'

export interface CalculateRowProps {
  /** What the file has. Undefined: the agent does not calculate. */
  value: Json | undefined
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  onSet(value: Json | undefined): void
  /** The fields of its limits. */
  children: ReactNode
}

const secondsOf = (value: Json | undefined): number | null => {
  const seconds = typeof value === 'object' && value !== null && !Array.isArray(value) ? value.seconds : undefined
  return typeof seconds === 'number' ? seconds : null
}

export function CalculateRow({ value, disabled, problem, onSet, children }: CalculateRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const isOn = value !== undefined
  const seconds = secondsOf(value)
  // whoever fills them in goes on from one to the next, so they stay when the time is there
  const [isAsked, setIsAsked] = useState(isOn && seconds === null)
  const turn = (): void => {
    setIsAsked(!isOn)
    onSet(isOn ? undefined : {})
  }
  const isOpen = isOn && (isAsked || seconds === null)
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-2" data-calculate={isOn ? 'on' : 'off'}>
      <div className="flex min-w-0 items-center gap-2.5">
        {/* The second click of a double click would take it back */}
        <button
          type="button" role="switch" aria-checked={isOn} aria-labelledby={`${id}-name`} aria-describedby={`${id}-about`} disabled={disabled} onClick={({ detail }) => { if (detail < 2) turn() }}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${FOCUS} ${isOn ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)] bg-foreground/10'}`}
        >
          <span aria-hidden="true" className={`inline-block size-3.5 rounded-full bg-background shadow transition-transform ${isOn ? 'translate-x-4 rtl:-translate-x-4' : 'translate-x-0.5 rtl:-translate-x-0.5'}`} />
        </button>
        <div className="min-w-0 flex-1">
          <p id={`${id}-name`} className="wrap-anywhere">{t('studio.edit.calculate')}</p>
          <p id={`${id}-about`} className="text-label-sm text-secondary wrap-anywhere">{t('studio.edit.calculate.about')}</p>
        </div>
        {seconds !== null && (
          <button
            type="button" aria-expanded={isOpen} aria-controls={`${id}-limits`} aria-label={t('studio.edit.calculate.limits', { seconds: formatNumber(seconds) })} onClick={() => setIsAsked(!isAsked)}
            className={`min-h-7 shrink-0 rounded-full border border-border bg-background px-2.5 text-label-sm hover:bg-fill-hover ${FOCUS}`}
          >
            {t('studio.edit.calculate.time', { seconds: formatNumber(seconds) })}
          </button>
        )}
      </div>
      {problem && <p dir="auto" className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
      <div id={`${id}-limits`} hidden={!isOpen} className="border-s border-border ps-3">{isOpen && children}</div>
    </div>
  )
}
