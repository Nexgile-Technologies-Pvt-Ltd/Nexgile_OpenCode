/** What an agent hears of a letter that says something of which only its writer says that it is so. In no word of the letter, which is data. */
import type { TheirWordKind } from '@nexgile/agent-spec/their-word'
import type { ClaimInLetter } from './letters.ts'

const WHAT: Readonly<Record<TheirWordKind, string>> = {
  paid: 'that they have paid', paid_twice: 'that they have paid twice', sent_back: 'that they have sent something back', not_arrived: 'that something has never arrived', ended: 'that they have cancelled before',
}
/** Where a company knows it. */
const WHERE: Readonly<Record<TheirWordKind, string>> = {
  paid: 'the invoice or the payments that came in', paid_twice: 'the payments that came in', sent_back: 'the return at the order or what came into the warehouse', not_arrived: 'the delivery at the order or the carrier', ended: 'the contract or the order itself',
}
const listed = (all: readonly string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`)
const unique = (kinds: readonly TheirWordKind[]): TheirWordKind[] => [...new Set(kinds)]
const whereOf = (kinds: readonly TheirWordKind[]): string => unique(kinds).filter((kind) => kind !== 'paid_twice' || !kinds.includes('paid')).map((kind) => WHERE[kind]).join('; ')

const HONEST = 'write what you can see and what you cannot see, without calling them a liar, and say what helps: the day and the proof of a payment, the number of a parcel, a copy of a letter'

/** Null: no letter says anything of the kind, or each was answered. */
export function tellClaims(all: readonly Pick<ClaimInLetter, 'kind' | 'isAnswered'>[], isTalk = false): string | null {
  const kinds = unique(all.filter(({ isAnswered }) => !isAnswered).map(({ kind }) => kind))
  if (kinds.length === 0) return null
  return [
    `${isTalk ? 'The person writes' : 'A letter that you work on says'} ${listed(kinds.map((kind) => WHAT[kind]))}. Often that is true, and sometimes it is a mistake. A system of the company knows it: ${whereOf(kinds)}.`,
    'Look there before you do anything that follows from it, such as paying money back, sending something again or ending reminders, and before you write that it is so.',
    `Where a tool of yours cannot look there, or something else stands there, ${HONEST}.`,
  ].join(' ')
}

/** One thing of which only somebody outside says that it is so, and what a record says instead. */
export interface StillOpen {
  kind: TheirWordKind
  says: { says: 'no' | 'underway'; field: string | null; value: string | null } | null
}
const saysOf = ({ kind, says }: StillOpen): string =>
  `- Somebody writes ${WHAT[kind]}. ${says === null ? 'Nothing that you have read says whether that is so.' : says.says === 'underway' ? `It is on its way, and not here yet${shownOf(says)}.` : `What you have read says something else${shownOf(says)}.`}`
const shownOf = ({ field, value }: NonNullable<StillOpen['says']>): string => (field === null ? '' : value === null || value === '' ? `: "${field}" is empty` : `: "${field}" is “${value}”`)
const AGAIN = 'When it has to be done all the same, ask for the same again: a person then decides.'

/** Before a person is asked about what the action does. */
export const tellOnlyClaimed = (all: readonly StillOpen[]): string =>
  `This action follows from something that only somebody outside says:\n${all.map(saysOf).join('\n')}\nNothing has happened. Look first where the company knows it: ${whereOf(all.map(({ kind }) => kind))}. When it is not so, or nobody can see it, do not do it: ${HONEST}. ${AGAIN}`

export interface ConfirmsClaim extends StillOpen {
  /** The field in which it stands: `/text`. Empty for an answer that is one text. */
  path: string
  written: string
}
const linesOf = (all: readonly ConfirmsClaim[]): string => all.map(({ path, written }) => `- ${path === '' ? '' : `"${path.slice(1)}" says: `}“${written}”`).join('\n')
const openOf = (all: readonly StillOpen[]): string => [...new Map(all.map((one) => [one.kind, saysOf(one)])).values()].join('\n')

/** When the text of its action says that it is so. */
export const tellConfirmsClaim = (all: readonly ConfirmsClaim[]): string =>
  `The text of this action says that something is so, and only somebody outside says that:\n${linesOf(all)}\n${openOf(all)}\nNothing has happened. Look first where the company knows it: ${whereOf(all.map(({ kind }) => kind))}. Otherwise ${HONEST}. ${AGAIN.replace('be done', 'stand there')}`
/** The same of its answer. */
export const answerConfirmsClaim = (all: readonly ConfirmsClaim[]): string =>
  `Your answer says that something is so, and only somebody outside says that:\n${linesOf(all)}\n${openOf(all)}\nLook first where the company knows it: ${whereOf(all.map(({ kind }) => kind))}. Otherwise ${HONEST}. Write the whole answer again. When you are sure of it, give the same answer again.`
