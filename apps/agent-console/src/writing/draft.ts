/** How those write who write to an area (docs/agents/approvals.md#a-day-or-a-number-that-can-be-read-in-two-ways): the setting `writing`, as a card changes it. */
export const DAYS = [null, 'day_first', 'month_first', 'ask'] as const
export const NUMBERS = [null, 'comma', 'point', 'ask'] as const

/** Null: nobody has said it. */
export interface Writing {
  days: (typeof DAYS)[number]
  numbers: (typeof NUMBERS)[number]
}

/** What a newer Runtime may say besides counts as nothing. */
export function writingIn(value: unknown): Writing {
  const { days, numbers } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return { days: DAYS.find((one) => one === days) ?? null, numbers: NUMBERS.find((one) => one === numbers) ?? null }
}
export const isSameWriting = (a: Writing, b: Writing): boolean => a.days === b.days && a.numbers === b.numbers
export const valueOfWriting = ({ days, numbers }: Writing): Record<string, string> => ({ ...(days && { days }), ...(numbers && { numbers }) })
