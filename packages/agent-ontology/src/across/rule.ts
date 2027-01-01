/** A small list of key rules until the one of CMP-2 (#2434) is there. */
export type KeyStep =
  | { do: 'capitals' | 'digits' | 'letters_and_digits' | 'zeros_off' }
  | { do: 'start_off' | 'end_off' | 'before' | 'after'; text: string }

export interface KeyRule {
  /** The columns of the key, by their place, when it is not all of them in their order. */
  columns?: number[]
  /** What stands between two columns. */
  between?: string
  steps: KeyStep[]
}

const STEPS: Record<KeyStep['do'], (key: string, text: string) => string> = {
  capitals: (key) => key.toUpperCase(),
  digits: (key) => key.replace(/[^0-9]/g, ''),
  letters_and_digits: (key) => key.replace(/[^\p{L}0-9]/gu, ''),
  zeros_off: (key) => key.replace(/^0+(?=.)/, ''),
  start_off: (key, text) => (key.startsWith(text) ? key.slice(text.length) : key),
  end_off: (key, text) => (key.endsWith(text) ? key.slice(0, -text.length) : key),
  before: (key, text) => (key.includes(text) ? key.slice(0, key.indexOf(text)) : key),
  after: (key, text) => (key.includes(text) ? key.slice(key.indexOf(text) + text.length) : key),
}

/** The common key, or null when nothing is left. */
export function keyBy(rule: KeyRule, values: readonly (string | null)[]): string | null {
  const parts = (rule.columns ?? values.map((_, at) => at)).map((at) => values[at]?.trim() ?? '')
  if (parts.includes('')) return null
  const key = rule.steps.reduce((text, step) => STEPS[step.do](text, 'text' in step ? step.text : ''), parts.join(rule.between ?? ''))
  return key === '' ? null : key
}
