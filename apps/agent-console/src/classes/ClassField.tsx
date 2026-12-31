/** What somebody can say of the class of what they give: the input of a run with its files, or documents for a knowledge base. Only an area with rules for classes asks for it. */
import { useId } from 'react'
import { useTexts } from '../state/console.tsx'
import { ClassSelect } from './ClassSelect.tsx'
import type { NamedClass } from './words.ts'

export interface ClassFieldProps {
  of: 'start' | 'documents'
  choices: readonly NamedClass[]
  value: NamedClass['id'] | null
  onChoose(value: NamedClass['id'] | null): void
  isOff?: boolean
}

export function ClassField({ of, choices, value, onChoose, isOff = false }: ClassFieldProps) {
  const { t } = useTexts()
  const id = useId()
  return <ClassSelect id={id} label={t('classes.field')} more={t(`classes.field.${of}`)} choices={choices} none={t('classes.field.none')} value={value ?? ''} isOff={isOff} onChoose={(chosen) => onChoose(choices.find((one) => one.id === chosen)?.id ?? null)} />
}
