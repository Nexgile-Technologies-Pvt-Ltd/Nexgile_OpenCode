/**
 * "A workbench with a shell" among the tools of an agent (TOL-4, docs/agents/workbench.md): a switch, and what the box is like. Nothing is chosen for the
 * person, so its fields are open as long as it does not say what is installed there and how long the folder stays.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { WORKBENCH_IMAGES, type Json, type WorkbenchImage } from '@nexgile/agent-spec/schema'
import { durationWords } from '../words'
import { SwitchRow } from './SwitchRow'

export interface WorkbenchRowProps {
  /** What the file has. Undefined: the agent has none. */
  value: Json | undefined
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  onSet(value: Json | undefined): void
  /** The fields of it. */
  children: ReactNode
}

/** Shorter than in the form: they stand on a button. */
const IMAGES: Readonly<Record<WorkbenchImage, string>> = {
  general: 'studio.edit.workbench.image.general', python: 'studio.edit.workbench.image.python', node: 'studio.edit.workbench.image.node', java: 'studio.edit.workbench.image.java',
}

const given = (value: Json | undefined): { image: WorkbenchImage | null; keep: string | null } => {
  const { image, keep } = typeof value === 'object' && value !== null && !Array.isArray(value) ? value : ({} as { image?: Json; keep?: Json })
  return { image: WORKBENCH_IMAGES.find((one) => one === image) ?? null, keep: typeof keep === 'string' && keep !== '' ? keep : null }
}

export function WorkbenchRow({ value, disabled, problem, onSet, children }: WorkbenchRowProps) {
  const { t } = useTranslation()
  const isOn = value !== undefined
  const { image, keep } = given(value)
  const isWhole = image !== null && keep !== null
  // whoever fills them in goes on from one to the next, so they stay when both are there
  const [isAsked, setIsAsked] = useState(isOn && !isWhole)
  const turn = (): void => {
    setIsAsked(!isOn)
    onSet(isOn ? undefined : {})
  }
  const words = isWhole ? { image: t(IMAGES[image]), time: durationWords(t, keep) } : null
  return (
    <SwitchRow
      name={t('studio.edit.workbench')} about={t('studio.edit.workbench.about')} mark="own-workbench" isOn={isOn} disabled={disabled} problem={problem} onTurn={turn}
      more={words === null ? null : { words: t('studio.edit.workbench.is', words), label: t('studio.edit.workbench.what', words) }}
      isOpen={isOn && (isAsked || !isWhole)} onOpen={() => setIsAsked(!isAsked)}
    >
      {children}
    </SwitchRow>
  )
}
