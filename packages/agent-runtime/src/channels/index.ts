/** People talk with the agents of an area where they already are (CHN-1). docs/agents/channels.md is the page. */
export type { AskAnswer, AskedHere, AskNow, Asks, AskTaken } from './asks.ts'
export { CARDS_MS, MOST_CARDS } from './cards.ts'
export { ChannelProblem, type AnswerFile, type AskCard, type AtOnce, type Button, type CardField, type Channel, type ChannelEvent, type ChannelKind, type ChannelProblemCode, type Language, type Message, type OutgoingFile, type Place, type Proof, type HomePage, type RawEvent, type Read, type ReceivedFile, type SaidBefore, type SignsIn } from '../chat/index.ts'
export { ChannelDesk, linkAddress, type ChannelDeskDeps, type ChannelOfArea, type TakenEvent, type TestSent, type WaitsForPerson } from './desk.ts'
export { ChannelLinks, OFFER_MS, type Claimed, type OfferToSee } from './links.ts'
export { noTalks, type Asked, type Said, type Taken, type TalkAgent, type TalkAnswer, type Talks, type Turn } from './talks.ts'
