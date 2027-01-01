/** How a bot talks in a chat program. Each of them has its own folder: `slack`, `teams`, `telegram`, and a made-up one in `testing`. */
export {
  ChannelProblem, type AnswerFile, type AskCard, type AtOnce, type Button, type CardField, type Channel, type ChannelEvent, type ChannelKind, type ChannelProblemCode, type HomePage, type Language,
  type Message, type OutgoingFile, type Place, type Proof, type RawEvent, type Read, type ReceivedFile, type Room, type SaidBefore, type SignsIn, type StandingMessage,
} from './channel.ts'
export { type Chart, CHART_LIMITS } from './chart.ts'
export type { Fetch, OpenSocket } from './http.ts'
export { codeIn, GUESSED_MS, hashOfCode, isCode, MOST_CODE_TRIES, newCode, newLinkToken, OFFER_MS } from './link-code.ts'
export { GIVE_UP_MS, NEVER, type Outgoing, problemOf, sendOnce, waitAfter, wordOf } from './sending.ts'
export { CHANNEL_WORDS, isNew, isStop, plain, withValues } from './words.ts'
