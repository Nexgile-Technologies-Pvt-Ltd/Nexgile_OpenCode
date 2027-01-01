/** An amount as it is read: a turn that cost less than a cent did cost something, so it is never `0.00`. */
export const dollars = (usd: number): string => (usd > 0 && usd < 0.01 ? 'under 0.01' : usd.toFixed(2))
