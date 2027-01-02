/**
 * References as other tools write them: `{{input.letter}}`, `{input.letter}`, `$input.letter`, `$(input.letter)`, `<%= input.letter %>`, or
 * the bare name. Here only `${input.letter}` is one. Everything else stays in the text as it is, and an agent or a business system gets it.
 */
import { startOf } from '../cut/index.ts'
import { checkExpression } from './check.ts'
import { functionOf } from './functions.ts'
import type { ExprProblem } from './problem.ts'
import type { ExprTypes } from './types.ts'

const NAME = String.raw`(?:input|output|item|steps|run)(?:\.[A-Za-z_][\w-]*)+`
const WRAPPED = new RegExp(String.raw`(?<!\$)(?:[%#@]?\{\{?|\[\[|<%=?)\s*(?<inside>${NAME})\s*(?:\}\}?|\]\]|%>)|\$\(\s*(?<called>${NAME})\s*\)|\$(?<bare>${NAME})(?![\w(])`, 'g')
const ALONE = new RegExp(String.raw`^\s*(?<alone>${NAME})\s*$`)

export interface OtherNotation {
  /** As it stands there. */
  text: string
  /** As it has to be written: `${input.letter}`. */
  reference: string
  from: number
  to: number
}

/** The references in another notation between two brackets or behind a dollar sign. */
export function otherNotations(text: string): OtherNotation[] {
  return [...text.matchAll(WRAPPED)].map((match) => {
    const { inside, called, bare } = match.groups!
    return { text: match[0], reference: `\${${inside ?? called ?? bare}}`, from: match.index, to: match.index + match[0].length }
  })
}

/** A bare name may be a word of the text, such as "output.pdf". It counts only when it is the whole text, and there is such a value at this place. */
function bareName(text: string, types: ExprTypes): OtherNotation[] {
  const name = ALONE.exec(text)?.groups!.alone
  if (name === undefined) return []
  const { type, errors } = checkExpression(`\${${name}}`, types, { isInText: true })
  return errors.length > 0 || type === null || type.kind === 'unknown' ? [] : [{ text: name, reference: `\${${name}}`, from: 0, to: text.length }]
}

/** Where the bracket ends that is the first one of the text, or -1. */
function endOfBracket(text: string): number {
  let depth = 0
  for (let at = text.indexOf('('); at < text.length; at++) {
    if (text[at] === '(') depth++
    else if (text[at] === ')' && --depth === 0) return at
  }
  return -1
}

/**
 * What to say about a text that is a whole calculation, such as `sum(${input.lines}, "amount")`: it stays a text, because only the values are
 * filled in. Null for every other text.
 */
export function whyNotCalculated(text: string): string | null {
  const name = /^\s*([a-z_]+)\(/.exec(text)?.[1]
  if (name === undefined || functionOf(name) === null || !text.includes('${')) return null
  if (text.slice(endOfBracket(text) + 1).trim() !== '') return null
  return `Nothing is calculated here, and "${name}(…)" stays a text. Write it into a step of the kind "data" before this one, and use its result.`
}

/** A warning for each reference in another notation, in a text or in a part of one. */
export const notationWarnings = (text: string, types: ExprTypes): ExprProblem[] =>
  [...otherNotations(text), ...bareName(text, types)].map(({ text: found, reference, from, to }) => ({
    code: 'other_notation', from, to,
    message: `Nothing is filled in here, and "${startOf(found, 100)}" stays in the text. Write "${reference}".`,
  }))
