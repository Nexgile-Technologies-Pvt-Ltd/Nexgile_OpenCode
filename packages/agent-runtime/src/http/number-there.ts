/**
 * The number that the other side has given to our request. Whoever runs that system, or sells that model, asks for it first when something went wrong over
 * there, and without it nobody finds the one call among millions.
 */

/**
 * In which header it stands, by how its name is made, because each maker has its own one: `request-id` (Anthropic, Microsoft Graph), `x-amzn-requestid`,
 * `apim-request-id`, `x-github-request-id`; then `x-request-id` (OpenAI), which something in between can have set as well; then the names that others have for
 * it: `x-correlation-id`, `atl-traceid`, `x-transaction-id`, and `cf-ray` when nothing behind it has answered. `client-request-id` is what we have sent ourselves.
 */
const NAMES: readonly RegExp[] = [/^request-id$/, /^(?!x-request-id$|.*client-).+-req(?:uest)?-?id$/, /^x-request-id$/, /^(?!.*client-).*(?:correlation|trace|transaction)-?id$/, /^cf-ray$/]

/**
 * Another program writes this header, and our sentence goes to people and to models: so it is taken only when it can be no words. It has a digit, no blank and
 * nothing of a link or a file in it.
 */
const NUMBER = /^(?=[^\d]*\d)[A-Za-z0-9][A-Za-z0-9_-]{5,127}$/

export function numberThere(headers: Headers): string | null {
  const all = [...headers].filter(([, value]) => NUMBER.test(value.trim()))
  for (const pattern of NAMES) {
    const found = all.find(([name]) => pattern.test(name))
    if (found) return found[1].trim()
  }
  return null
}

const BEGINS = ' Number of this request over there: '
/** The same in the words of PostgreSQL: each try gets a number of its own, and that alone is no news. */
export const NUMBER_THERE_IN_TEXT = `${BEGINS}[A-Za-z0-9_-]+[.]`

/** For the end of a sentence about what went wrong. Empty: there is none, or the words of the other side have it already. */
export const saidNumberThere = (number: string | null, words: string): string => (number === null || words.includes(number) ? '' : `${BEGINS}${number}.`)
