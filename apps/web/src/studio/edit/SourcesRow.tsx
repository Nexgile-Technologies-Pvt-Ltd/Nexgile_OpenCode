/**
 * "Every sentence needs a source" of an agent and of a step that starts one (SAF-5, docs/agents/sources-of-answers.md): a switch, how many sentences
 * need one, and what happens with fewer. And "What it says was done has to be true" and "Everything that was asked has to be in the answer", two more switches
 * in the same field of the file, which has one word for what follows. A step that says nothing takes what the file of its agent says, and shows it as that.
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
const WITHOUT = { person: 'studio.edit.work.person', say_so: 'studio.edit.work.saySo', try_again: 'studio.edit.work.tryAgain' } as const satisfies Record<Below, string>

const MISSING = { person: 'studio.edit.asked.person', say_so: 'studio.edit.asked.saySo', try_again: 'studio.edit.asked.tryAgain' } as const satisfies Record<Below, string>

type Fields = { readonly [name: string]: Json | undefined }
const fieldsOf = (value: Json | undefined): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
/** What is written and is not a clear "no" is on: the check says what is wrong with it. */
const asksSources = (value: Json | undefined): boolean => value !== undefined && fieldsOf(value).every_sentence !== false
const asksWork = (value: Json | undefined): boolean => fieldsOf(value).what_was_done === true
const asksAll = (value: Json | undefined): boolean => fieldsOf(value).every_question === true
/** No sentence needs a source, so there is no share of them. */
export const hasNoShare = (value: Json | undefined): boolean => (asksWork(value) || asksAll(value)) && !asksSources(value)
/** Half of it can stand there while somebody writes it in the view "Code". */
const leastOf = (value: Json | undefined): string | null => {
  const { least = USUAL_LEAST } = fieldsOf(value)
  return LeastSchema.safeParse(least).success ? formatPercent(Number(least) * 100) : null
}
const belowOf = (value: Json | undefined): Below | undefined => BELOW.find((one) => one === (fieldsOf(value).below ?? USUAL_BELOW))

type Switch = 'sources' | 'work' | 'asked'
const wantsOf = (value: Json | undefined): Record<Switch, boolean> => ({ sources: asksSources(value), work: asksWork(value), asked: asksAll(value) })

/** The field after a press. A step that wants the same as the file of its agent says nothing, and one that wants nothing has to say so when its agent asks for something. */
export function afterTurn(value: Json | undefined, ofAgent: Json | undefined, turn: Switch): Json | undefined {
  const holds = value === undefined ? ofAgent : value
  const wants = wantsOf(holds)
  wants[turn] = !wants[turn]
  const { every_sentence: _, what_was_done: __, every_question: ___, least, ...rest } = fieldsOf(holds)
  const agent = wantsOf(ofAgent)
  if (!wants.sources && !wants.work && !wants.asked) return agent.sources || agent.work || agent.asked ? { every_sentence: false } : undefined
  if (ofAgent !== undefined && wants.sources === agent.sources && wants.work === agent.work && wants.asked === agent.asked) return undefined
  return { every_sentence: wants.sources, ...(wants.work && { what_was_done: true }), ...(wants.asked && { every_question: true }), ...(wants.sources && least !== undefined && { least }), ...rest } as Json
}

export function SourcesRow({ value, ofAgent, disabled, problem, hint, onSet, children }: SourcesRowProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const holds = value === undefined ? ofAgent : value
  const ofFile = value === undefined && ofAgent !== undefined
  const { sources, work, asked } = wantsOf(holds)
  const [least, below] = [leastOf(holds), belowOf(holds)]
  const about = (isOn: boolean, follows: string, ofAgentToo: boolean, usual: string): string => (!isOn ? (ofAgentToo ? t('studio.edit.sources.notHere') : usual) : ofFile ? t('studio.edit.sources.asAgent', { follows }) : follows)
  /** What the check says stands at the first of them that is on. */
  const first: Switch = sources ? 'sources' : work ? 'work' : asked ? 'asked' : 'sources'
  const at = (which: Switch) => ({ problem: first === which ? problem : null, hint: first === which ? hint : null })
  const turn = (which: Switch) => (): void => onSet(afterTurn(value, ofAgent, which))
  const takeOver = (): void => { onSet(ofAgent); setIsOpen(true) }
  /** One button for the fields of all, at the first of them that is on. */
  const open = (isOn: boolean, words: { words: string; label: string }, here: string) => ({
    more: !isOn || (ofFile && disabled) ? null : ofFile ? { words: t('studio.edit.sources.here'), label: here } : words,
    isOpen: isOn && !ofFile && isOpen, onOpen: ofFile ? takeOver : () => setIsOpen(!isOpen),
  })
  return (
    <>
      <SwitchRow
        name={t('studio.edit.sources')} mark="sources" isOn={sources} disabled={disabled} {...at('sources')} onTurn={turn('sources')}
        about={about(sources, least !== null && below ? t(UNDER[below], { least }) : t('studio.edit.sources.half'), asksSources(ofAgent), t('studio.edit.sources.about'))}
        {...open(sources, { words: least ?? t('studio.edit.sources.choose'), label: t('studio.edit.sources.choose.label', { least: least ?? t('studio.edit.sources.choose') }) }, t('studio.edit.sources.here.label'))}
      >
        {children}
      </SwitchRow>
      <SwitchRow
        name={t('studio.edit.work')} mark="work" isOn={work} disabled={disabled} {...at('work')} onTurn={turn('work')}
        about={about(work, t(below ? WITHOUT[below] : 'studio.edit.work.half'), asksWork(ofAgent), t('studio.edit.work.about'))}
        {...open(work && first === 'work', { words: t('studio.edit.work.then'), label: t('studio.edit.work.then.label') }, t('studio.edit.work.here.label'))}
      >
        {children}
      </SwitchRow>
      <SwitchRow
        name={t('studio.edit.asked')} mark="asked" isOn={asked} disabled={disabled} {...at('asked')} onTurn={turn('asked')}
        about={about(asked, t(below ? MISSING[below] : 'studio.edit.asked.half'), asksAll(ofAgent), t('studio.edit.asked.about'))}
        {...open(asked && first === 'asked', { words: t('studio.edit.work.then'), label: t('studio.edit.asked.then.label') }, t('studio.edit.asked.here.label'))}
      >
        {children}
      </SwitchRow>
    </>
  )
}
