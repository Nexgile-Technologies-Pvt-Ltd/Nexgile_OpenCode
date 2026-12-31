import { expect, test } from 'bun:test'
import { cloudChatLink, cloudChatOf, type CloudChat } from '../to-computer'

const CHAT: CloudChat = { address: 'https://cloud.test', organisation: 'acme-dev', workspaceId: '01a2273d-97a2-7000-9e62-918f72541c92', chatId: '261231-brave-otter' }
const params = (link: string) => {
  const url = new URL(link)
  const [organisation, workspace, chat] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  return { organisation, workspace, chat, at: url.searchParams.get('at') ?? undefined }
}

test('a link names one chat of one cloud, and is read back as the same (CLI-6)', () => {
  const link = cloudChatLink(CHAT)
  expect(link).toBe('nexgilecode://cloud-chat/acme-dev/01a2273d-97a2-7000-9e62-918f72541c92/261231-brave-otter?at=https%3A%2F%2Fcloud.test')
  expect(new URL(link).hostname).toBe('cloud-chat')
  expect(cloudChatOf(params(link))).toEqual(CHAT)
  expect(cloudChatOf(params(cloudChatLink({ ...CHAT, address: 'http://localhost:5180' })))).toEqual({ ...CHAT, address: 'http://localhost:5180' })
})

test('nothing else of a link is taken: a path, a name and a password of an address go, and what is no name of a chat is refused (CLI-6)', () => {
  const good = { organisation: 'acme-dev', workspace: CHAT.workspaceId, chat: CHAT.chatId, at: 'https://olivia:secret@cloud.test/o/acme-dev?token=1#x' }
  expect(cloudChatOf({ ...good, folder: '/home', place: 'in' })).toEqual(CHAT)
  for (const bad of [
    {}, { ...good, at: undefined }, { ...good, at: '' }, { ...good, at: 'cloud.test' }, { ...good, at: 'file:///etc/passwd' }, { ...good, at: 'javascript:alert(1)' }, { ...good, at: `https://cloud.test/${'x'.repeat(300)}` },
    { ...good, organisation: undefined }, { ...good, organisation: '../acme' }, { ...good, workspace: 'a/b' }, { ...good, chat: '' }, { ...good, chat: 'a b' }, { ...good, chat: 'x'.repeat(201) }, { ...good, chat: '<b>' },
  ]) expect(cloudChatOf(bad)).toBeNull()
})
