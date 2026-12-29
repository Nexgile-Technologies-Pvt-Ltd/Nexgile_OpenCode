/** Files that a step or an agent has written, in words. */
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { FileOfCase } from './recognised.ts'
import { holdsText } from './holds.ts'
import { kindName } from './words.ts'

type Written = Pick<FileOfCase, 'type' | 'madeBy' | 'written'>

/** `claim` for `templates/claim.docx`: people know a template by its name, and the kind stands there already. */
const nameOfTemplate = (template: string): string => template.replace(/^.*\//, '').replace(/\.\w+$/, '')

/** `Picture made by a model, marked as such`, `2 pages, from the template “claim”`, `Version 2 · 1 sheet, 14 rows`, `1 page, made from “Letter.docx”`: the second line of a written file in a list. `others`: the files that stand beside it. */
export function aboutWritten({ t, language }: Texts, { type, madeBy, written }: Written, others: ReadonlyArray<Pick<FileOfCase, 'id' | 'name'>>): string {
  const number = written && written.version > 1 && t('written.version', { version: written.version })
  if (madeBy?.drawn) return [t('written.drawn'), number].filter(Boolean).join(' · ')
  const holds = holdsText({ t }, written?.holds ?? []) || kindName(t, type)
  const from = written?.madeFrom === undefined || written.madeFrom === null ? null : others.find(({ id }) => id === written.madeFrom)
  const template = madeBy?.template ?? null
  const said = [holds, from ? t('written.from.file', { name: visible(from.name) }) : template !== null && t('written.from.template', { template: visible(nameOfTemplate(template)) })].filter(Boolean).join(', ')
  return [said.charAt(0).toLocaleUpperCase(language) + said.slice(1), number].filter(Boolean).join(' · ')
}
