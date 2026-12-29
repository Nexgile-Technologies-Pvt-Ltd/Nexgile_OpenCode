/**
 * Discord: a bot that writes into channels. https://docs.discord.com/developers/resources/message
 *
 * Discord remembers the number of a message ("nonce") for some minutes only. After that we look ourselves: among what our bot has written there
 * since the attempt began.
 */
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { numberIn } from '../messages/index.ts'
import { attemptAt, CLOCKS_MS, isText, squeezed } from './common.ts'
import type { AppFunctions, AppPrepares, FunctionParts } from './index.ts'

const ID = /^\d{17,20}$/
const channelOf = ({ channel }: JsonObject): string => numberIn(channel, ID, 'The channel is not named by its number, such as 1100000000000000001. In Discord it is under "Copy Channel ID" when the developer mode is on.')
/** `[our bank](https://…)` would hide where a link goes. */
const textOf = ({ text }: JsonObject): string => {
  const sent = String(text).replaceAll('](', ']\\(')
  if (squeezed(sent) === '' || sent.length > 2_000) throw new BadInput('A message in Discord has 1 to 2,000 characters.')
  return sent
}
/** At most 25 characters, so the 32 digits of the attempt are written with letters. */
const nonceOf = (run: FunctionParts['run']): string => BigInt(`0x${String(run.attempt).replaceAll('-', '')}`).toString(36).padStart(25, '0')

export const PREPARE: AppPrepares[string] = {
  message: ({ input, run }) => ({ text: textOf(input), channel: channelOf(input), nonce: nonceOf(run), ...(isText(input.answerTo) && { reply: { message_id: numberIn(input.answerTo, ID, 'The message to answer is not named by its number.') } }) }),
}

interface Message { id: string; content: string; nonce?: string | number; author: { id: string }; timestamp: string; channel_id: string }
/** The number of a message begins with its time: https://docs.discord.com/developers/reference#snowflakes */
const numberAt = (ms: number): string => String(BigInt(ms - 1_420_070_400_000) << 22n)
const [PAGE, PAGES] = [100, 10]
/** Always from the newest to the oldest. */
const written = async (ask: FunctionParts['ask'], input: JsonObject, query: Record<string, string>): Promise<Message[]> =>
  (await ask({ method: 'GET', path: '/channels/{channel}/messages', query }, { channel: channelOf(input) })).value as unknown as Message[]

export const RUN: AppFunctions[string] = {
  async sent({ input, run, ask }) {
    const { value: me } = await ask({ method: 'GET', path: '/users/@me' })
    const all: Message[] = []
    let from = numberAt(Date.parse(attemptAt(run)) - CLOCKS_MS)
    for (let page = 1; ; page++) {
      const there = await written(ask, input, { after: from, limit: String(PAGE) })
      all.push(...there)
      if (there.length < PAGE) break
      if (page === PAGES) throw new BadInput('So much was written in this channel since then that nobody can say whether the message is there.')
      from = there[0]!.id
    }
    const ours = all.filter(({ author }) => author.id === (me as JsonObject).id)
    const same = ours.filter(({ nonce }) => String(nonce) === nonceOf(run))
    // Discord does not promise to show the number again. Then the text says it
    return { found: (same.length > 0 ? same : ours.filter(({ nonce, content }) => nonce === undefined && squeezed(content) === squeezed(textOf(input)))) as unknown as Json }
  },
  async read({ input, limit, ask }) {
    const all: Message[] = []
    for (let page = PAGE; page === PAGE && all.length <= limit; ) {
      const there = await written(ask, input, { ...(all.length > 0 && { before: all.at(-1)!.id }), limit: String(Math.min(PAGE, limit + 1 - all.length)) })
      all.push(...there)
      page = there.length
    }
    // Discord says it of programs only
    return all.map((one) => ({ ...one, author: { bot: false, ...one.author } })) as unknown as Json
  },
}
