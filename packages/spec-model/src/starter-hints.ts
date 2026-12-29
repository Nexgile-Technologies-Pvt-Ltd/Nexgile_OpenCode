/**
 * QAL-1: the hints of our own starting texts that still stand in a document, such as
 * `<What is being built and the approach in a few sentences.>` of a design. `findTemplatePlaceholders` finds the short ones of a
 * criterion (`<system>`) and leaves these out, because what asks it whether a criterion or a requirement is written wants only
 * those; the checks list both, so that nobody agrees to a design whose parts are still to be written without being told.
 *
 * Only the exact hints of `STARTER_TEXTS`, in every language, that are a sentence of three words or more: `<term>` may be meant
 * by whoever wrote it. Pure and browser-safe.
 */
import { findPlaceholders, type PlaceholderFinding } from './placeholders.ts'
import { STARTER_TEXTS } from './starter-texts.ts'

const HINT = /<\p{L}[^<>\n]*>/gu
/** Stands for the name of the feature in the hints that hold one. No text of a template has it. */
const NAME = '\u0001'

const isSentence = (hint: string): boolean => hint.split(/\s+/).length >= 3

function hintsIn(value: unknown): string[] {
  if (typeof value === 'string') return (value.match(HINT) ?? []).filter(isSentence)
  if (typeof value === 'function') return value.length === 1 ? hintsIn((value as (name: string) => unknown)(NAME)) : []
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(hintsIn)
  return []
}

const all = [...new Set(hintsIn(STARTER_TEXTS))]
const exact: ReadonlySet<string> = new Set(all.filter((hint) => !hint.includes(NAME)))
/** Those with a name in them, as what stands before and after it. */
const named = all.filter((hint) => hint.includes(NAME)).map((hint) => [hint.slice(0, hint.indexOf(NAME)), hint.slice(hint.lastIndexOf(NAME) + 1)] as const)

const isHint = (text: string): boolean => exact.has(text) || named.some(([before, after]) => text.length > before.length + after.length && text.startsWith(before) && text.endsWith(after))

/** Every hint of a starting text that is left in `markdown`, in order, outside code spans and fenced code blocks. */
export const findStarterHints = (markdown: string): PlaceholderFinding[] => findPlaceholders(markdown, HINT, isHint)
