/**
 * "Calculate with code" among the tools of an agent (SBX-3, docs/agents/calculate.md): a switch, and how much a program may take. Nothing is
 * chosen for the person, so the limits are open as long as the time is missing.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Json } from '@nexgile/agent-spec/schema'
import { formatNumber } from '../../format'
import { SwitchRow } from './SwitchRow'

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
  const isOn = value !== undefined
  const seconds = secondsOf(value)
  // whoever fills them in goes on from one to the next, so they stay when the time is there
  const [isAsked, setIsAsked] = useState(isOn && seconds === null)
  const turn = (): void => {
    setIsAsked(!isOn)
    onSet(isOn ? undefined : {})
  }
  return (
    <SwitchRow
      name={t('studio.edit.calculate')} about={t('studio.edit.calculate.about')} mark="calculate" isOn={isOn} disabled={disabled} problem={problem} onTurn={turn}
      more={seconds === null ? null : { words: t('studio.edit.calculate.time', { seconds: formatNumber(seconds) }), label: t('studio.edit.calculate.limits', { seconds: formatNumber(seconds) }) }}
      isOpen={isOn && (isAsked || seconds === null)} onOpen={() => setIsAsked(!isAsked)}
    >
      {children}
    </SwitchRow>
  )
}
