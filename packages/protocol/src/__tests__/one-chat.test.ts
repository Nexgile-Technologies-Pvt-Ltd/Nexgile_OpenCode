/** SHW-4: somebody with whom one chat was shared may call what the list says, for that chat, and nothing else of the whole table of channels. */
import { describe, expect, it } from 'bun:test'
import { CLOUD_CHANNELS } from '../cloud-availability.ts'
import { ONE_CHAT_CHANNELS, oneChatRefusal } from '../one-chat.ts'

const CHAT = '261231-quiet-lake'
const about = (chatId: unknown) => [{ chatId, text: 'hello' }]

describe('one chat', () => {
  it('opens two channels of the whole table, whatever a call names', () => {
    const open = Object.keys(CLOUD_CHANNELS).filter((channel) => [[], [CHAT], about(CHAT), [{ sessionId: CHAT }], ['workspace', CHAT]].some((args) => oneChatRefusal(channel, args, CHAT) === null))
    expect(open.sort()).toEqual(['sharedChats:answer', 'sharedChats:say'])
    expect([...ONE_CHAT_CHANNELS].sort()).toEqual(open)
  })

  it('refuses a channel that somebody adds later, until it is on the list', () => {
    for (const channel of ['sharedChats:readFile', 'sessions:somethingNew', '', '__proto__', 'constructor', 'toString']) expect(oneChatRefusal(channel, about(CHAT), CHAT)).toBe('channel')
  })

  it('refuses every other chat, and a call that names none', () => {
    for (const channel of ONE_CHAT_CHANNELS) {
      expect(oneChatRefusal(channel, about(CHAT), CHAT)).toBeNull()
      for (const args of [about('261231-other-lake'), about(''), about(null), about([CHAT]), about({ toString: () => CHAT }), about(undefined), [null], [undefined], [], [CHAT], [{}, { chatId: CHAT }]]) expect(oneChatRefusal(channel, args, CHAT)).toBe('chat')
      expect(oneChatRefusal(channel, about(''), '')).toBe('chat')
    }
  })

  it('keeps the list for such people: a call without the one chat is refused there, and everything else is not its business', () => {
    for (const channel of ONE_CHAT_CHANNELS) expect(oneChatRefusal(channel, about(CHAT), undefined)).toBe('chat')
    expect(oneChatRefusal('allWork:answer', [], undefined)).toBeNull()
  })

  it('names only channels that the runner has for platform-api', () => {
    for (const channel of ONE_CHAT_CHANNELS) expect(CLOUD_CHANNELS[channel as keyof typeof CLOUD_CHANNELS]).toMatchObject({ host: 'runner', status: 'available', callers: 'platform', kind: 'invoke' })
  })
})
