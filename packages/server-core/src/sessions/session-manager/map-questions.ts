/**
 * USE-2 (docs/desktop/company-map.md): `company_map_ask`, with which a chat on somebody's own computer asks the company map in words. The host (`SessionManager.setMapQuestionsHost`; the desktop
 * app's `cloud/own-map.ts`) sends the question to Nexgile Cloud with the sign-in of this computer: whoever uses it is who asks.
 *
 * What came out is for the person. The agent gets the id of the question and a block for its message, and never a number, a name or a word of the answer: what an agent reads stays in the
 * files of the chat, also in those of the program that runs the model. The card reads the answer from the memory of the app.
 */
import { randomUUID } from 'node:crypto'
import { isSpecsAgentSession } from '@nexgile/shared/agent'
import type { OwnMapAsked, OwnMapEnd, OwnMapPlace, OwnMapWhere } from '@nexgile/shared/cloud/company-map'
import { oneLine } from '@nexgile/shared/databases'
import { askedBlock } from '@nexgile/shared/databases/answer'
import { untilStopped } from './databases'
import type { ManagedSession } from './managed-session'

export interface MapQuestion {
  /** Made here: the same question, sent twice, is asked once. */
  id: string
  orgId: string
  /** Null: a question of before, opened again by its id. */
  question: string | null
  follows: string | null
}
export interface MapQuestionsHost {
  /** Looks whether this computer can ask, so that the tool is there from the first turn on. Never throws, and no turn waits long for it. */
  look(): Promise<void>
  where(): Promise<OwnMapWhere>
  /** Null: this computer knows nothing of it. */
  answerOf(id: string): OwnMapAsked | null
  /** Waits as long as the question takes, and stops it when `signal` ends. Never throws. */
  ask(question: MapQuestion, signal: AbortSignal): Promise<OwnMapAsked>
}

/** Before the agent of a turn is made ready. Never throws. */
export async function lookForMapQuestions(host: MapQuestionsHost | null, managed: ManagedSession): Promise<void> {
  if (host && !isSpecsAgentSession(managed.id)) await host.look().catch(() => undefined)
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MOST = 4_000
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const named = (places: readonly OwnMapPlace[]): string => places.slice(0, 20).map(({ name }) => `"${oneLine(name).slice(0, 100)}"`).join(', ')

const NOT_HERE = 'The company map cannot be asked from this computer just now: nobody is signed in to Nexgile Cloud here, or no organisation of the person has one that they may ask. Tell them in one sentence, and do not guess a number.'
const SIGN_IN = 'The sign-in of this computer to Nexgile Cloud was not asked for the company map yet. Tell the person to sign in once more under Settings, Account, Nexgile Cloud, and that they can ask again then. Do not guess a number.'

export async function askCompanyMap(host: MapQuestionsHost | null, managed: ManagedSession, args: Record<string, unknown>): Promise<string> {
  if (!host) return NOT_HERE
  const question = text(args.question)
  if (question === '') return 'Give the question of the person in question, in one whole sentence.'
  if (question.length > MOST) return `The question is too long: at most ${MOST} characters. Ask for less at once.`
  const follows = text(args.follows)
  if (follows !== '' && !UUID.test(follows)) return 'In follows stands the whole id of a question of this chat, as its answer has it. Leave it out for a new question, and write the question in one whole sentence.'
  const where = await host.where()
  if (where.state !== 'there') return where.state === 'sign_in' ? SIGN_IN : NOT_HERE
  const before = follows === '' ? null : host.answerOf(follows)?.organisation ?? null
  const place = placeOf(where.places, text(args.organisation), before)
  if (typeof place === 'string') return place
  const id = randomUUID()
  const { end } = await untilStopped(managed, (signal) => host.ask({ id, orgId: place.id, question, follows: follows === '' ? null : follows.toLowerCase() }, signal))
  return told(id, place, end)
}

function placeOf(places: readonly OwnMapPlace[], wanted: string, before: OwnMapPlace | null): OwnMapPlace | string {
  const fold = (name: string) => name.normalize('NFKC').toLowerCase().trim()
  if (wanted !== '') {
    const found = places.filter(({ name, slug, id }) => [name, slug, id].some((one) => fold(one) === fold(wanted)))
    if (found.length === 1) return found[0]!
    return `There is no such organisation that the person can ask in. These are there: ${named(places)}.`
  }
  const same = before && places.find(({ id }) => id === before.id)
  if (same) return same
  return places.length === 1 ? places[0]! : `The person can ask in several organisations: ${named(places)}. Ask them which one they mean, unless they said so already, and call this again with its name in organisation.`
}

const CARD = 'The person sees it on the card, and you do not: nothing of an answer is kept on this computer, and it is not in this text either. Put this block into your message as it is, and say nothing of what the number is or could be:'
/** With which the person can go on by themselves, so the card is there without an answer too. */
const WITHOUT: Readonly<Record<string, string>> = {
  none: 'There is no answer to it there. The card says why, and what can be asked instead.',
  which: 'It can mean several things. The card asks the person which one they mean, and answers then.',
  no: 'A source gave no answer just now. The card says why, and the person can ask again there.',
  asks: 'A rule of the organisation for messages wants a word of the person before the question goes out. The card asks them.',
  refused: 'A rule of the organisation for messages did not let the question through, so nothing was sent. The card says which one.',
  problem: 'It was not answered. The card says why, and where it helps the person can ask again there.',
}
const block = (why: string, id: string, place: OwnMapPlace): string => [`Question ${id}. ${why}`, askedBlock({ id, organisation: place.id })].join('\n\n')

function told(id: string, place: OwnMapPlace, end: OwnMapEnd): string {
  if ('stopped' in end) return 'The question was stopped.'
  if ('answer' in end) return end.answer.result === 'card' ? block(`It is answered. ${CARD}`, id, place) : block(`${WITHOUT[end.answer.result] ?? WITHOUT.none} Put this block into your message as it is, and do not guess a number:`, id, place)
  if ('problem' in end && end.problem.why === 'sign_in') return SIGN_IN
  if ('problem' in end && ['signed_out', 'off', 'access'].includes(end.problem.why)) return NOT_HERE
  return block(`${'asks' in end ? WITHOUT.asks : 'refused' in end ? WITHOUT.refused : WITHOUT.problem} Put this block into your message as it is, and do not guess a number:`, id, place)
}
