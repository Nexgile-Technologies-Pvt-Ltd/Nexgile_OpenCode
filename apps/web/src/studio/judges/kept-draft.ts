/**
 * Whether what the tab has kept of a judge is a form that this version of the page can show. A tab that is open since before an update may have kept it in
 * another one, and a page that stops on it would stop each time, until somebody closes the tab.
 */
import { isGroup, isText } from '../unsent'
import type { Draft } from './fields'

type Check = (value: unknown) => boolean
const isNumber: Check = (value) => typeof value === 'number'
const isNumbers: Check = (value) => isGroup(value) && Object.values(value).every(isNumber)
const isTexts: Check = (value) => Array.isArray(value) && value.every(isText)
const isScale: Check = (value) => isText(value) || (isGroup(value) && (isTexts(value.points) || isTexts(value.levels)))
const isExample: Check = (value) => isGroup(value) && isText(value.answer) && isNumber(value.result) && (value.because === undefined || isText(value.because))
const isCode: Check = (value) => isGroup(value) && isText(value.language) && isText(value.script) && (value.values === undefined || isGroup(value.values)) && (value.limits === undefined || isGroup(value.limits))

const FIELDS: Readonly<Record<keyof Draft, Check>> = {
  title: isText, description: isText, question: isText, scale: isScale, good_from: isNumber, severity: isNumbers, sees: isTexts, real_work: isTexts, model: isText, judges: isNumber, own_model: isText,
  examples: (value) => Array.isArray(value) && value.every(isExample), check: (value) => isGroup(value) && isText(value.kind), code: isCode, of: isText,
}
export const isJudgeDraft = (kept: unknown): kept is Draft =>
  isGroup(kept) && isText(kept.title) && Object.entries(kept).every(([field, value]) => Object.hasOwn(FIELDS, field) && FIELDS[field as keyof Draft](value))
