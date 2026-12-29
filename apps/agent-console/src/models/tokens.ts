/** How many tokens, as people write them. A file of its own, because the first page of the models needs nothing else of a draft. */

/** `200000`, `200,000`, `200.000`, `200 000`, `200k` and `1m`. Null: nothing stands there. NaN: that is no number of tokens. */
export function tokensIn(text: string, least = 1): number | null {
  const said = text.trim().toLowerCase()
  if (said === '') return null
  const [, short, unit] = /^(\d+)\s?([km])$/.exec(said) ?? []
  const count = short !== undefined ? Number(short) * (unit === 'k' ? 1_000 : 1_000_000) : /^(?:\d+|\d{1,3}(?:[.,\s’']\d{3})+)$/.test(said) ? Number(said.replaceAll(/\D/g, '')) : NaN
  return count >= least && count <= 100_000_000 ? count : NaN
}
