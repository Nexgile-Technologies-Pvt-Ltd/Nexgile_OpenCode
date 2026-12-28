/**
 * AGT-5: the chat history's model without React: the list's groups by day in the person's time zone (across midnight,
 * month and year ends, a clock ahead), pinned first, a chat's one mark, the drawer's tabs (at most 8, closing one opens
 * its neighbour, what the browser kept), a title the Rename dialog takes, and a downloaded chat's file name.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChat } from '@nexgile/platform-client'
import { titleProblem, chatMenuActions } from '../ChatHistory'
import { chatFileName, chatGroups, chatMark, chatTabsKey, chatThatGoesOn, closeChatTab, dayBefore, chatRows, MAX_CHAT_TABS, openChatTab, readChatTabs, writeChatTabs } from '../history'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const chat = (n: number, updatedAt: string, over: Partial<AgentChat> = {}): AgentChat => ({
  id: id(n),
  projectId: id(999),
  title: `Chat ${n}`,
  context: null,
  automation: null,
  messageCount: 2,
  streaming: false,
  needsInput: false,
  unread: false,
  pinnedAt: null,
  archivedAt: null,
  model: null,
  createdAt: updatedAt,
  updatedAt,
  ...over,
})
const shape = (groups: ReturnType<typeof chatGroups>) => groups.map((g) => [g.key, g.day, g.chats.map((c) => c.title)])

describe('the groups by day', () => {
  test('Pinned first, then Today, Yesterday and each earlier day, newest first within each', () => {
    const now = new Date('2026-12-19T15:00:00Z')
    const chats = [
      chat(1, '2026-12-19T09:00:00Z'),
      chat(2, '2026-12-18T23:59:59Z'),
      chat(3, '2026-12-19T14:00:00Z'),
      chat(4, '2026-12-17T08:00:00Z', { pinnedAt: '2026-12-18T00:00:00Z' }),
      chat(5, '2026-12-15T08:00:00Z'),
      chat(6, '2026-12-18T01:00:00Z'),
      chat(7, '2026-11-30T08:00:00Z'),
      chat(8, '2026-12-19T10:00:00Z', { pinnedAt: '2026-12-19T10:00:00Z' }),
    ]
    expect(shape(chatGroups(chats, { now, timeZone: 'UTC' }))).toEqual([
      ['pinned', '', ['Chat 8', 'Chat 4']],
      ['today', '2026-12-19', ['Chat 3', 'Chat 1']],
      ['yesterday', '2026-12-18', ['Chat 2', 'Chat 6']],
      ['day', '2026-12-15', ['Chat 5']],
      ['day', '2026-11-30', ['Chat 7']],
    ])
  })

  test('the same chats fall on other days in another time zone', () => {
    // 23:30 UTC on the 18th is the 19th in Kolkata (UTC+5:30) and still the 18th in Los Angeles
    const late = [chat(1, '2026-12-18T23:30:00Z'), chat(2, '2026-12-18T12:00:00Z')]
    const now = new Date('2026-12-19T06:00:00Z')
    expect(shape(chatGroups(late, { now, timeZone: 'Asia/Kolkata' }))).toEqual([
      ['today', '2026-12-19', ['Chat 1']],
      ['yesterday', '2026-12-18', ['Chat 2']],
    ])
    // in Los Angeles it is still the 18th (22:00): both are today
    expect(shape(chatGroups(late, { now, timeZone: 'America/Los_Angeles' }))).toEqual([['today', '2026-12-18', ['Chat 1', 'Chat 2']]])
    // in Auckland (UTC+13) the 19th 19:00: the 18th's noon UTC is the 19th 01:00 there, today too
    expect(shape(chatGroups(late, { now, timeZone: 'Pacific/Auckland' }))).toEqual([['today', '2026-12-19', ['Chat 1', 'Chat 2']]])
  })

  test('yesterday across a month and a year end; a chat whose time is ahead of the browser counts as today', () => {
    expect(dayBefore('2027-01-01')).toBe('2026-12-31')
    expect(dayBefore('2028-03-01')).toBe('2028-02-29')
    expect(dayBefore('2026-03-01')).toBe('2026-02-28')
    const now = new Date('2027-01-01T08:00:00Z')
    const groups = chatGroups([chat(1, '2026-12-31T20:00:00Z'), chat(2, '2027-01-02T09:00:00Z'), chat(3, '2026-12-30T10:00:00Z')], { now, timeZone: 'UTC' })
    expect(shape(groups)).toEqual([
      ['today', '2027-01-01', ['Chat 2']],
      ['yesterday', '2026-12-31', ['Chat 1']],
      ['day', '2026-12-30', ['Chat 3']],
    ])
  })

  test('a chat listed twice (pages read while chats changed) shows once; no chats, no groups', () => {
    const now = new Date('2026-12-19T15:00:00Z')
    expect(shape(chatGroups([chat(1, '2026-12-19T09:00:00Z'), chat(1, '2026-12-19T09:00:00Z')], { now, timeZone: 'UTC' }))).toEqual([['today', '2026-12-19', ['Chat 1']]])
    expect(chatGroups([], { now })).toEqual([])
  })
})

describe('the chats of automations', () => {
  const now = new Date('2026-12-26T12:00:00Z')
  const run = (n: number, at: string, over: Partial<AgentChat> = {}) => chat(n, at, { automation: { id: 'drift', name: 'Detect code drift', runId: null }, ...over })
  const rows = (chats: AgentChat[]) => chatGroups(chats, { now, timeZone: 'UTC' }).map((g) => chatRows(g).map((r) => ('chat' in r ? r.chat.title : `${r.name}: ${r.chats.map((c) => c.title)}`)))

  test('the runs of one automation stand in one row of their day, at the place of the newest one', () => {
    expect(
      rows([
        run(4, '2026-12-26T11:00:00Z'),
        chat(7, '2026-12-26T10:00:00Z'),
        run(3, '2026-12-26T09:00:00Z'),
        chat(8, '2026-12-26T08:00:00Z', { automation: { id: 'daily', name: 'Daily', runId: null } }),
        run(2, '2026-12-25T09:00:00Z'),
      ]),
    ).toEqual([['Detect code drift: Chat 4,Chat 3', 'Chat 7', 'Chat 8'], ['Chat 2']])
  })

  test('a pinned run stands for itself', () => {
    expect(rows([run(2, '2026-12-26T11:00:00Z', { pinnedAt: '2026-12-26T11:30:00Z' }), run(1, '2026-12-26T09:00:00Z')])).toEqual([['Chat 2'], ['Chat 1']])
  })
})

describe('the marks', () => {
  test('one mark, the most pressing first: working, then needs your input, then unread', () => {
    expect(chatMark({ streaming: true, needsInput: true, unread: true })).toBe('working')
    expect(chatMark({ streaming: false, needsInput: true, unread: true })).toBe('needsInput')
    expect(chatMark({ streaming: false, needsInput: false, unread: true })).toBe('unread')
    expect(chatMark({ streaming: false, needsInput: false, unread: false })).toBeNull()
  })

  test("the menu: Rename, Pin or Unpin, Archive or Unarchive, then Download where the client can", () => {
    expect(chatMenuActions({ pinnedAt: null, archivedAt: null }, true)).toEqual(['rename', 'pin', 'archive', 'download'])
    expect(chatMenuActions({ pinnedAt: '2026-12-19T00:00:00Z', archivedAt: null }, false)).toEqual(['rename', 'unpin', 'archive'])
    expect(chatMenuActions({ pinnedAt: null, archivedAt: '2026-12-19T00:00:00Z' }, true)).toEqual(['rename', 'pin', 'unarchive', 'download'])
  })
})

describe('the drawer tabs', () => {
  test(`a chat opened joins the tabs once; past ${MAX_CHAT_TABS}, the one opened longest ago goes`, () => {
    let tabs: string[] = []
    for (let n = 1; n <= MAX_CHAT_TABS; n++) tabs = openChatTab(tabs, id(n))
    expect(tabs).toHaveLength(MAX_CHAT_TABS)
    expect(openChatTab(tabs, id(3))).toEqual(tabs)
    const ninth = openChatTab(tabs, id(9))
    expect(ninth).toHaveLength(MAX_CHAT_TABS)
    expect(ninth[0]).toBe(id(2))
    expect(ninth.at(-1)).toBe(id(9))
  })

  test('closing a tab opens its right neighbour, else its left; the last one leaves none', () => {
    const tabs = [id(1), id(2), id(3)]
    expect(closeChatTab(tabs, id(2))).toEqual({ tabs: [id(1), id(3)], next: id(3) })
    expect(closeChatTab(tabs, id(3))).toEqual({ tabs: [id(1), id(2)], next: id(2) })
    expect(closeChatTab([id(1)], id(1))).toEqual({ tabs: [], next: null })
    expect(closeChatTab(tabs, id(7))).toEqual({ tabs, next: null })
  })

  test("kept per person, organisation and project; what the browser kept is read with care", () => {
    expect(chatTabsKey({ userId: 'u', orgId: 'o', projectId: 'p' })).toBe('nexgile.specs.agentTabs.u.o.p')
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
    writeChatTabs(storage, 'k', [id(1), id(2)])
    expect(readChatTabs(storage, 'k')).toEqual([id(1), id(2)])
    writeChatTabs(storage, 'k', [])
    expect(store.has('k')).toBe(false)
    for (const raw of ['not json', '{"a":1}', '[1,2]', JSON.stringify(['<img>', id(3), id(3)])]) {
      store.set('k', raw)
      expect(readChatTabs(storage, 'k')).toEqual(raw.includes(id(3)) ? [id(3)] : [])
    }
    store.set('k', JSON.stringify(Array.from({ length: 12 }, (_, i) => id(i + 1))))
    expect(readChatTabs(storage, 'k')).toHaveLength(MAX_CHAT_TABS)
    const refusing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') }, removeItem: () => { throw new Error('denied') } }
    expect(readChatTabs(refusing, 'k')).toEqual([])
    expect(() => writeChatTabs(refusing, 'k', [id(1)])).not.toThrow()
    expect(readChatTabs(null, 'k')).toEqual([])
  })
})

test('a page that is loaded again begins with the chat opened last that still goes on, and with none for the others', () => {
  const day = '2026-12-28T10:00:00.000Z'
  const chats = [
    chat(1, day, { needsInput: true }),
    chat(2, day, { streaming: true }),
    chat(3, day),
    chat(4, day, { unread: true, pinnedAt: day }),
    chat(5, day, { needsInput: true, archivedAt: day }),
    chat(6, day, { needsInput: true }),
  ]
  const tabs = (...of: number[]) => of.map(id)
  expect(chatThatGoesOn(chats, tabs(1, 2, 3))).toBe(id(2))
  expect(chatThatGoesOn(chats, tabs(2, 3, 1))).toBe(id(1))
  // read or not, over is over; what is archived was put away
  expect(chatThatGoesOn(chats, tabs(3, 4, 5))).toBeNull()
  // chat 6 waits too, and was not opened in this browser; 7 is no longer there
  expect(chatThatGoesOn(chats, tabs(7, 3))).toBeNull()
  expect(chatThatGoesOn([], tabs(1))).toBeNull()
  expect(chatThatGoesOn(chats, [])).toBeNull()
})

describe('Rename and Download', () => {
  test('a title of 1 to 200 characters once trimmed (emoji and other scripts count as one each)', () => {
    expect(titleProblem('')).toBe('empty')
    expect(titleProblem('   \n\t ')).toBe('empty')
    expect(titleProblem('\u202E\u202C')).toBe('empty')
    expect(titleProblem('Sign-in review')).toBeNull()
    expect(titleProblem('😀'.repeat(200))).toBeNull()
    expect(titleProblem('登'.repeat(200))).toBeNull()
    expect(titleProblem('x'.repeat(201))).toBe('tooLong')
    expect(titleProblem(`  ${'x'.repeat(200)}  `)).toBeNull()
  })

  test("the file's name: filename* in any script, else filename, else chat.md; never a path", () => {
    expect(chatFileName(`attachment; filename="__ plan.md"; filename*=UTF-8''${encodeURIComponent('登录 plan.md')}`)).toBe('登录 plan.md')
    expect(chatFileName('attachment; filename="Sign-in review.md"')).toBe('Sign-in review.md')
    expect(chatFileName("attachment; filename=\"x.md\"; filename*=UTF-8''%E0%A4%A")).toBe('x.md')
    expect(chatFileName("attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd")).toBe('chat.md')
    expect(chatFileName(null)).toBe('chat.md')
    expect(chatFileName('inline')).toBe('chat.md')
  })
})
