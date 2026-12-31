import { expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import type { ChatMoveMark } from '@nexgile/core/types'
import type { ComingChat, ToComputerOverview } from '@nexgile/shared/chat-moves/to-computer'
import { comingOf, isComing } from '@/atoms/chats-to-computer'
import { cloudChatOfMark } from '@/components/chat-to-cloud/ChatMoveCard'
import { LEFT_WORDS } from '@/components/chat-to-cloud/words'
import { withTilde } from '@/hooks/useHomeFolder'
import { BLOCK_WORDS, FOLDER_WORDS, PLACE_WORDS, PROBLEM_WORDS, STEP_WORDS } from '../words'

test('every code of the engine has words (CLI-6)', () => {
  const known = (key: string) => key in en || `${key}_one` in en
  const keys = [BLOCK_WORDS, FOLDER_WORDS, PLACE_WORDS, PROBLEM_WORDS, STEP_WORDS, ...Object.values(LEFT_WORDS)].flatMap(words => Object.values(words))
  expect(keys.filter(key => !known(key))).toEqual([])
  for (const way of ['in', 'out']) for (const side of ['cloud', 'computer']) expect(known(`chat.toCloud.card.${way}.${side}`)).toBe(true)
  for (const side of ['cloud', 'computer']) expect([known(`chat.toCloud.card.in.${side}Back`), known(`chat.toCloud.card.cameAs.${side}`)]).toEqual([true, true])
})

test('the card of a chat that went to the cloud names it for the way back; others do not (CLI-6)', () => {
  const other = { side: 'cloud' as const, chatId: 'there-1', workspaceId: 'ws-1', orgSlug: 'acme-dev', address: 'https://cloud.test/o/acme-dev/agents/w/ws-1?route=allSessions' }
  const mark = (more: Partial<ChatMoveMark>): ChatMoveMark => ({ id: 'm', way: 'out', at: 1, other, lastMessageId: null, ...more })
  expect(cloudChatOfMark(mark({}))).toEqual({ address: 'https://cloud.test', organisation: 'acme-dev', workspaceId: 'ws-1', chatId: 'there-1' })
  expect(cloudChatOfMark(mark({ way: 'in' }))).toBeNull()
  for (const left of ['chatId', 'workspaceId', 'orgSlug', 'address']) expect(cloudChatOfMark(mark({ other: { ...other, [left]: undefined } }))).toBeNull()
  expect(cloudChatOfMark(mark({ other: { ...other, address: 'no address' } }))).toBeNull()
  expect(cloudChatOfMark(mark({ other: { ...other, side: 'computer' } }))).toBeNull()
})

test('the last one of a chat counts, whichever way the organisation is named (CLI-6)', () => {
  const chat = { address: 'https://cloud.test', organisation: 'acme-dev', workspaceId: 'ws-1', chatId: 'there-1' }
  const coming = (id: string, step: ComingChat['step'], more = {}) => ({ id, step, chat: { ...chat, ...more } }) as ComingChat
  const overview: ToComputerOverview = { offeredBy: [], coming: [coming('1', 'done'), coming('2', 'loading', { organisation: '01a2' }), coming('3', 'failed', { chatId: 'there-2' }), coming('4', 'done', { address: 'https://other.test' })] }
  expect(comingOf(overview, chat)?.id).toBe('2')
  expect(comingOf(overview, { ...chat, workspaceId: 'ws-2' })).toBeUndefined()
  expect(overview.coming.map(isComing)).toEqual([false, true, false, false])
})

test('a folder of the person is shown with ~, on every system (CLI-6)', () => {
  expect(withTilde('/home/olivia/shop-demo-voucher', '/home/olivia')).toBe('~/shop-demo-voucher')
  expect(withTilde('/home/olivia', '/home/olivia')).toBe('~')
  expect(withTilde('C:\\Users\\Olivia\\shop demo', 'C:\\Users\\Olivia')).toBe('~\\shop demo')
  expect(withTilde('/home/olivia-2/shop', '/home/olivia')).toBe('/home/olivia-2/shop')
  expect(withTilde('/srv/shop', '')).toBe('/srv/shop')
})
