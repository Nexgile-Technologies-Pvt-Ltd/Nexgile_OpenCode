/** The letter head and the slides of a company (`files.look` of an area), for what is written without a template of a package. */
import { TEXT } from './blank.ts'
import { lookForDangers } from './office-file.ts'
import { Problems } from './pieces.ts'
import { slidesFrom } from './slides.ts'
import { openOffice } from './tidy.ts'
import type { Template } from './index.ts'

export const LOOK_KINDS = ['docx', 'pptx'] as const
export type LookKind = (typeof LOOK_KINDS)[number]
const PLACE = `{{free ${TEXT}}}`

/** Why nothing can be written into this file. Without one of them, a text always has its place. */
export function lookProblems(kind: LookKind, bytes: Uint8Array, read: (kind: LookKind, bytes: Uint8Array) => Template): string[] {
  if (kind === 'docx') {
    const { problems, places } = read(kind, bytes)
    if (problems.length > 0) return problems.map(({ where, message }) => (where === '' ? message : `“${where}”: ${message}`))
    const [place, ...more] = places
    return place?.is === 'free' && place.way.join('.') === TEXT && more.length === 0 ? [] : [`A letter head has one place, ${PLACE}, alone in a line where the text begins, and no other one. ${places.length === 0 ? 'This file has none.' : 'This file has others.'}`]
  }
  const file = openOffice(bytes)
  if (!file) return ['This is no presentation of PowerPoint (.pptx), or it is locked with a password.']
  const problems = new Problems()
  lookForDangers(file, problems)
  return problems.all.length > 0 ? problems.all.map(({ message }) => message) : slidesFrom('# A', file) ? [] : ['This is no presentation of PowerPoint (.pptx), or it has no layout for a slide.']
}
