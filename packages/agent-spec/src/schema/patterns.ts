/** Up to 18 digits before and 6 after the point, as the expression language calculates them. */
export const DECIMAL_PATTERN = /^-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$/
export const TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,9})?)?$/

/** What every JavaScript object has already. `${input.constructor}` must never mean anything, so nobody can name a field like this. */
const BUILT_IN_NAMES: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])
export function isBuiltInName(name: string): boolean {
  return BUILT_IN_NAMES.has(name)
}
