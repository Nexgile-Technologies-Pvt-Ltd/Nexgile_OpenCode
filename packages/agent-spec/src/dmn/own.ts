import type { Fits } from '../schema/fits.ts'

/** The namespace of what Studio adds to a DMN file about a column: its name in the files and its whole type. */
export const OWN = 'urn:nexgile:agents:dmn:v1'
/** The language of a cell that FEEL has no words for. Another program does not know it and refuses the file, so it never decides wrongly. */
export const OWN_CELLS = 'urn:nexgile:agents:cells:v1'

/** What DMN calls each way to read a table: the hit policy, and the operator of COLLECT. */
export const POLICIES: Readonly<Record<Fits, readonly [policy: string, aggregation?: string]>> = {
  one: ['UNIQUE'], any: ['ANY'], first: ['FIRST'], priority: ['PRIORITY'],
  list: ['COLLECT'], list_by_row: ['RULE ORDER'], list_by_priority: ['OUTPUT ORDER'],
  sum: ['COLLECT', 'SUM'], count: ['COLLECT', 'COUNT'], smallest: ['COLLECT', 'MIN'], largest: ['COLLECT', 'MAX'],
}

// --- Names --------------------------------------------------------------------------------------------------------------------------------

/** As the standard has them (DMN 1.3, 10.3.1.2, rules 25 to 30): a program that keeps to it refuses the whole file because of one other sign. */
const START = '?A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}'
const NO_SIGN_OF_A_NAME = new RegExp(`[^${START}0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040./'+* -]+`, 'gu')
const NO_START = new RegExp(`^[^${START}]`, 'u')
/** A name that begins with one of these would be read as an expression. */
const WORD_OF_FEEL = /^(?:and|between|else|every|external|false|for|function|if|in|instance|not|null|of|or|return|satisfies|some|then|true)(?![\p{L}\p{N}_])/u

/** What others may call this in an expression: a title of ours can have any sign, such as `Discount (2027)`. */
export function feelName(said: string): string {
  const name = said.replaceAll(/[\u2018\u2019]/g, "'").replaceAll(/[\u2010-\u2015]/g, '-').replaceAll(NO_SIGN_OF_A_NAME, ' ').replaceAll(/\s+/g, ' ').trim()
  return name === '' ? 'Rule' : NO_START.test(name) || WORD_OF_FEEL.test(name) ? `_${name}` : name
}

/** Of a decision, where no input may have the same one. */
export function decisionName(title: string, inputs: readonly string[]): string {
  const name = feelName(title)
  return inputs.includes(name) ? `${name} rule` : name
}
