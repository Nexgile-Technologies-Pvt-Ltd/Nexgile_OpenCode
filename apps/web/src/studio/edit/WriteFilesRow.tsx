/**
 * "Write a file" among the tools of an agent (FIL-4, docs/agents/written-files.md#files-that-an-agent-writes): a switch, which kinds of files it writes in
 * its own words, which templates of the package it fills, and which files of data it writes in a shape. Switched on, it writes the kinds that the row names: a picture is one of them, which
 * a model makes, and only where the area has one for it (docs/agents/pictures.md).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Json, KindOfAgent, StepPath } from '@nexgile/agent-spec/schema'
import { formatList } from '../../format'
import { choiceWord } from '../form/labels'
import { SwitchRow } from './SwitchRow'

export interface WriteFilesRowProps {
  /** What the file has. Undefined: the agent writes no files. */
  value: Json | undefined
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  onSet(value: Json | undefined): void
  /** Its fields. */
  children: ReactNode
}

/** Where a kind stands in the file: the form of the list has the same words. */
const KIND: StepPath = ['write_files', 'kinds', 0]
export const USUAL_KINDS: readonly KindOfAgent[] = ['docx', 'pdf', 'xlsx', 'pptx', 'picture']

const listIn = (value: Json | undefined, name: string): Json[] => {
  const list = typeof value === 'object' && value !== null && !Array.isArray(value) ? value[name] : undefined
  return Array.isArray(list) ? list : []
}

export function WriteFilesRow({ value, disabled, problem, onSet, children }: WriteFilesRowProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const isOn = value !== undefined
  // in the middle of a sentence, beside the names of programs
  const nameOf = (kind: Json): string[] => (kind === 'picture' ? [t('studio.edit.writes.pictures')] : typeof kind === 'string' ? [choiceWord(t, 'agents', KIND, kind)] : [])
  const templates = listIn(value, 'templates').flatMap((one) => (typeof one === 'object' && one !== null && !Array.isArray(one) && typeof one.template === 'string' ? [one.template] : []))
  const data = listIn(value, 'data').flatMap((one) => (typeof one === 'object' && one !== null && !Array.isArray(one) && typeof one.id === 'string' ? [{ id: one.id, isLines: one.as === 'jsonl' }] : []))
  const chosen = [
    ...listIn(value, 'kinds').flatMap(nameOf),
    ...templates.map((template) => t('studio.edit.writes.fills', { template })),
    ...data.map(({ id, isLines }) => t(isLines ? 'studio.edit.writes.lines' : 'studio.edit.writes.data', { file: id })),
  ]
  // half of it can stand there while somebody writes it in the view "Code"
  const about = isOn ? formatList(chosen) || t('studio.edit.writes.nothing') : t('studio.edit.writes.all')
  return (
    <SwitchRow
      name={t('studio.edit.writes')} about={about} mark="writes" isOn={isOn} disabled={disabled} problem={problem} onTurn={() => onSet(isOn ? undefined : { kinds: [...USUAL_KINDS] })}
      more={isOn ? { words: t('studio.edit.writes.choose'), label: t('studio.edit.writes.choose.label') } : null} isOpen={isOn && isOpen} onOpen={() => setIsOpen(!isOpen)}
    >
      {children}
    </SwitchRow>
  )
}
