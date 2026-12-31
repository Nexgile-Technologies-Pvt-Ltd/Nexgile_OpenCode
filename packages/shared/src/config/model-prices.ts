/**
 * What a model costs where an organisation entered a price of its own: for a model on a server of theirs, or for what their contract with a provider says
 * (CTL-1, docs/cloud/budgets.md). US dollars per million tokens.
 *
 * Whoever leaves a field out gets what the provider's list says for it, and what is read from or written to the provider's cache costs as much less or more
 * than other input as in that list. Without a list, a field left out costs nothing, and the cache as much as other input.
 */

export interface TokenPrices {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface EnteredPrices {
  inputPrice?: number;
  outputPrice?: number;
  cachedInputPrice?: number;
}

/** Undefined: no price was entered, and what the list says holds. */
export function enteredTokenPrices(entered: EnteredPrices | undefined, list?: TokenPrices): TokenPrices | undefined {
  if (!entered) return undefined;
  const { inputPrice, outputPrice, cachedInputPrice } = entered;
  if (inputPrice === undefined && outputPrice === undefined && cachedInputPrice === undefined) return undefined;
  const input = inputPrice ?? list?.input ?? 0;
  const likeInput = (of: 'cacheRead' | 'cacheWrite') => (list && list.input > 0 ? Math.round((input * list[of] * 1e6) / list.input) / 1e6 : input);
  return { input, output: outputPrice ?? list?.output ?? 0, cacheRead: cachedInputPrice ?? likeInput('cacheRead'), cacheWrite: likeInput('cacheWrite') };
}
