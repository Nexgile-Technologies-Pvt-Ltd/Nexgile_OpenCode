/** Telegram: a bot that writes to a chat. https://core.telegram.org/bots/api */
import { numberIn } from '../messages/index.ts'
import type { AppPrepares } from './index.ts'

const CHAT = 'The chat is not named by its number, such as 5500112233, or -1001234567890 for a group. A name such as "@drivers" can belong to somebody else tomorrow, so it is not taken.'

export const PREPARE: AppPrepares[string] = { 'to-chat': ({ input }) => ({ chat: numberIn(input.chat, /^-?\d{1,20}$/, CHAT) }) }
