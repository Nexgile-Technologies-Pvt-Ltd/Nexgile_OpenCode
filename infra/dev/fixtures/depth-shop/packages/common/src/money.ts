/** Amounts are whole cents, so that nothing is lost by rounding. */
export type Cents = number

export const euros = (amount: number): Cents => Math.round(amount * 100)

/** 1250 becomes "12.50 €". */
export const shown = (amount: Cents): string => `${(amount / 100).toFixed(2)} €`

/** A share of an amount, rounded to a whole cent. */
export const percentOf = (amount: Cents, percent: number): Cents => Math.round((amount * percent) / 100)

export const sum = (amounts: readonly Cents[]): Cents => amounts.reduce((all, one) => all + one, 0)
