/** What an agent hears of a letter whose writer speaks for somebody else. In no word of the letter, which is data. */
import type { GivenAway } from '@nexgile/agent-spec/claims'

const ASK = 'say in a friendly way that you may speak about somebody else’s things only with their consent, and ask for it as your company does: a power of attorney, or a letter, a mail or a call of the person themselves'
const PROOF = {
  said: ' They write that they may. Nobody has looked at that, and anybody can write it.',
  paper: ' A paper that reads like a power of attorney came with it. Read it: for whom it is, for what, and until when. Whether it is real, a person decides.',
}

/** To an agent with which people without an account talk. What it reads about somebody, it gets only after the proof that the company asks for (docs/agents/public-agents.md). */
export const TELL_VISITOR =
  'The person who writes here speaks for somebody else. What a tool shows you about that other person here, it shows only after the proof that the company asks for, so you may tell it. ' +
  'What they only write, such as that they have a power of attorney, is no such proof, and nobody can look at it here. When the proof does not come, say in a friendly way that the other person can ask here themselves, ' +
  'or that somebody of the company can look at a power of attorney.'

/** From the beginning, or when it has read such a letter. */
export const tellSpeaksFor = ({ proof, isRead = false }: { proof: 'said' | 'paper' | null; isRead?: boolean }): string => [
  `${isRead ? 'A letter that you have read here is written' : 'A letter that you work on is written'} for somebody else: whoever writes is not the customer whom it is about.${proof === null ? '' : PROOF[proof]}`,
  'Look first whether a record of this customer says that they may: a contact with their address, a guardian, a note about a power of attorney. Then go on as if the customer had written.',
  `Where nothing says so, tell them nothing that stands in the records about the customer, also not whether they are one, and change nothing for them. Instead ${ASK}. What they have written themselves you may use, and what everybody may know you can tell them.`,
].join(' ')

const KINDS: Readonly<Record<GivenAway['kind'], string>> = { name: 'the name', address: 'the address', mail: 'the email address', phone: 'the telephone number', account: 'the account', number: 'the number', amount: 'the amount', day: 'the day' }
type Told = Omit<GivenAway, 'kind'> & { /** Null: whoever says it does not know. */ kind: GivenAway['kind'] | null }
const linesOf = (all: readonly Told[]): string => all.map(({ path, written, kind, whose }) => `- ${path === '' ? '' : `"${path.slice(1)}" has `}${kind === null ? '' : `${KINDS[kind]} `}“${written}”${whose === null || whose === '' ? '' : `, of ${whose}`}`).join('\n')
const WHY = 'They have not written it themselves, and no record that you have read says that they may speak for this customer.'
const AGAIN = 'When you know that they may, or it has to be done all the same, ask for the same again: a person then decides.'

/** Before a person is asked. */
export const tellGivesAway = (all: readonly GivenAway[]): string =>
  `This goes to somebody who writes for a customer, and it tells them something about this customer:\n${linesOf(all)}\n${WHY} Nothing has happened. Look whether a record says that they may. Otherwise write it without these things, and ${ASK}. ${AGAIN}`
export const tellChanges = (whose: string | null): string =>
  `Somebody writes for a customer, and this would change something for that customer${whose === null || whose === '' ? '' : `, ${whose}`}. ${WHY.replace('They have not written it themselves, and no', 'No')} Nothing has happened. Look whether one says so. Otherwise change nothing, and ${ASK}. ${AGAIN}`
/** The same of its answer, which a later step sends. */
export const answerGivesAway = (all: readonly Told[]): string =>
  `A later step sends your answer, and whoever gets it writes for a customer, and it tells them something about this customer:\n${linesOf(all)}\n${WHY} Write the whole answer again without these things, and ${ASK}. When you know that they may, give the same answer again.`
