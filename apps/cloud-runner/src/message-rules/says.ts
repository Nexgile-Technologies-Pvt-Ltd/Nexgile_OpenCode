/** What a model, and through it a person, reads where the rules for messages (CTL-13) held something back. */

const names = (rules: readonly string[]): string => [...new Set(rules)].map((name) => `“${name}”`).join(', ')
const whomToAsk = (contact: string): string => (contact ? ` Whom to ask: ${contact}.` : '')

/** In the place of a whole file or result. */
export const refusedBy = (rules: readonly string[], contact: string): string =>
  `[left out: the rule${new Set(rules).size > 1 ? 's' : ''} ${names(rules)} of this organisation did not let this go to a model.${whomToAsk(contact)}]`

export const LEFT_OUT = {
  file: '[left out: a file that travels whole, because the rules of this organisation look at every text and nobody can look into it here. Its text can be read with a command.]',
  pattern: '[left out: a text that could not be looked at within the time allowed, so it did not go to a model.]',
  notKnownYet: 'This workspace has not got the rules of the organisation for messages yet, so nothing goes to a model. Try again in a minute.',
  notReadable: 'The rules of the organisation look at every text before a model gets it, and this request cannot be read. It was not sent.',
  namesAway: 'The rules of the organisation hide names, and they cannot be looked for now because too little memory is free in this workspace. Nothing was sent. Close programs that nobody needs, or give the workspace a larger size, and try again.',
  failed: 'The rules of the organisation look at every text before a model gets it, and that did not work just now. Nothing was sent. Try again.',
} as const
