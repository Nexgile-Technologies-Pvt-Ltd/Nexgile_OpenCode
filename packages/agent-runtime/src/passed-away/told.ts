/** What an agent hears when somebody has died whom its work is about (docs/agents/somebody-has-died.md). In no word of the letter, and with no name. */

/** With the letter, or before its work. */
export const DIED_IN_LETTER = 'A letter that you work on says that somebody has died. People of this company have it before them, and what goes out because of it waits for one of them. ' +
  'Whoever wrote it is mostly not your customer but somebody close to them: do not speak to them as if they were the customer, and write nothing to whoever has died, also not to an address or a number of theirs. ' +
  'When you answer, say first and in one plain sentence that you are sorry for their loss, and then what they need to know. Where you have said so before in the same conversation, do not say it again. ' +
  'Offer nothing, name no voucher and no advantage, do not ask how they liked something, and write no exclamation mark. Speak of whoever has died as the letter does, and never as "the account" or "the case". ' +
  'Ask for nothing that only they could have done, such as a signature of theirs or a sign-in to their account, and ask for a paper about the death only where a rule of this company says so. ' +
  'Say of a contract, a payment or an account that it is ended, stopped or paid back only when an answer of a tool says so, and decide nothing about what belongs to them: who may speak for them, a person of this company says.'

/** With the answer of a system. `fields`: the names of the fields that say it. */
export const diedInRecord = (fields: readonly string[], number: number): string =>
  `${number === 1 ? 'A record in this answer says' : `${number} records in this answer say`} that the person whom it is about has died (${[...new Set(fields)].slice(0, 5).map((field) => `\`${field}\``).join(', ')}). ` +
  'Write nothing to this person, and nothing that speaks to them: no reminder, no confirmation, no advertising. What goes out about them waits for a person of this company. Where your work was only to write to them, do not do it, and say why.'
