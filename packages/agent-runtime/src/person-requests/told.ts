import type { OwnDataAsk } from '@nexgile/agent-spec/own-data'
import { DIED_IN_LETTER } from '../passed-away/told.ts'
import { groupOf, type LetterAsk } from '../store/person-asks.ts'

const WANTS: Readonly<Record<OwnDataAsk, string>> = {
  delete: 'they want their data deleted', copy: 'they want a copy of their data', know: 'they ask which data about them is here', correct: 'they want wrong data about them corrected', limit: 'they do not want their data to be used any more',
  no_sale: 'they do not want their data to be sold or passed on', no_automation: 'they do not want a program alone to decide about them', explain: 'they want a decision of a program explained', no_ads: 'they want no advertising any more',
}
/** What an agent hears about it, with the letter or before its work. In no word of the letter. */
export function toldToAgent(asked: readonly LetterAsk[]): string {
  const own = [...new Set(asked)].filter((one): one is OwnDataAsk => groupOf(one) === 'data')
  return [...(asked.includes('died') ? [DIED_IN_LETTER] : []), ...(asked.includes('person') ? [WANTS_PERSON] : []), ...(own.length > 0 ? [aboutTheirData(own)] : [])].join('\n\n')
}
/** docs/agents/for-a-person.md */
const WANTS_PERSON = 'In this case somebody has asked for a person, and no person has answered them yet. Their letter stands before the people of this company, until one of them has. Send them no answer of your own, and prepare one for whoever answers.'
const aboutTheirData = (asked: readonly OwnDataAsk[]): string =>
  `Somebody whose words you work on also speaks of their own data: ${asked.map((one) => WANTS[one]).join(', and ')}. People of this company know of it now and answer it. ` +
  'When you answer this person, say in one sentence that this has come and that somebody takes care of it. Do not say that it is done, unless an answer of a tool says so, and name no day for it. Everything else that they have written is your work as before.'
