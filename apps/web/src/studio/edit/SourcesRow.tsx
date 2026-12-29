/**
 * "Every sentence needs a source" of an agent and of a step that starts one (SAF-5, docs/agents/sources-of-answers.md): a switch, how many sentences
 * need one, and what happens with fewer. A step that says nothing takes what the file of its agent says, and shows it as that.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BELOW, LeastSchema, USUAL_BELOW, USUAL_LEAST, type Below, type Json } from '@nexgile/agent-spec/schema'
import { formatPercent } from '../../format'
import { SwitchRow } from './SwitchRow'

export interface SourcesRowProps {
  /** What stands at this place. Undefined: nothing. */
  value: Json | undefined
  /** For a step: what the file of its agent says. */
  ofAgent?: Json
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  hint?: string | null
  onSet(value: Json | undefined): void
  /** Its fields. */
  children: ReactNode
}

const UNDER = { person: 'studio.edit.sources.person', say_so: 'studio.edit.sources.saySo', try_again: 'studio.edit.sources.tryAgain' } as const satisfies Record<Below, string>

const fieldsOf = (value: Json | undefined) => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
/** What is written and is not a clear "no" is on: the check says what is wrong with it. */
const isAsked = (value: Json | undefined): boolean => value !== undefined && fieldsOf(value).every_sentence !== false
/** Half of it can stand there while somebody writes it in the view "Code". */
const leastOf = (value: Json | undefined): string | null => {
  const { least = USUAL_LEAST } = fieldsOf(value)
  return LeastSchema.safeParse(least).success ? formatPercent(Number(least) * 100) : null
}

export function SourcesRow({ value, ofAgent, disabled, problem, hint, onSet, children }: SourcesRowProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const isInherited = value === undefined && isAsked(ofAgent)
  const isOn = isInherited || isAsked(value)
  const holds = value ?? ofAgent
  const least = leastOf(holds)
  const below = BELOW.find((one) => one === (fieldsOf(holds).below ?? USUAL_BELOW))
  const follows = least !== null && below ? t(UNDER[below], { least }) : t('studio.edit.sources.half')
  const about = isInherited ? t('studio.edit.sources.asAgent', { follows }) : isOn ? follows : isAsked(ofAgent) ? t('studio.edit.sources.notHere') : t('studio.edit.sources.about')
  // Off where the agent asks for it has to be written, and on again is what the agent says
  const turn = (): void => onSet(isOn ? (isAsked(ofAgent) ? { every_sentence: false } : undefined) : isAsked(ofAgent) ? undefined : { every_sentence: true })
  const takeOver = (): void => { onSet(ofAgent); setIsOpen(true) }
  return (
    <SwitchRow
      name={t('studio.edit.sources')} about={about} mark="sources" isOn={isOn} disabled={disabled} problem={problem} hint={hint} onTurn={turn}
      more={!isOn || (isInherited && disabled) ? null : isInherited ? { words: t('studio.edit.sources.here'), label: t('studio.edit.sources.here.label') } : { words: least ?? t('studio.edit.sources.choose'), label: t('studio.edit.sources.choose.label', { least: least ?? t('studio.edit.sources.choose') }) }}
      isOpen={isOn && !isInherited && isOpen} onOpen={isInherited ? takeOver : () => setIsOpen(!isOpen)}
    >
      {children}
    </SwitchRow>
  )
}
