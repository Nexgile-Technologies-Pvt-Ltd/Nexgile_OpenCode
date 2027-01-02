/** MCH-2: the chats of a thread, told from its machine to the workspace. The two sides are the real ones; the engine's chats are lists. */
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core/types'
import { HeardChats, ToldChats, type FarChats } from './chats'
import { CHAT_PART_CHARS } from './protocol'

type Chat = { fields: Record<string, unknown>; messages: Message[] }
const message = (id: string, content = id): Message => ({ id, role: 'assistant', content, timestamp: 1 }) as Message

/** The engine's chats of one machine, as far as they matter here. */
class Chats implements Pick<FarChats, 'sessionIdsOf' | 'sessionPicture' | 'takeFarSession'> {
  readonly all = new Map<string, Chat>()
  sessionIdsOf = () => [...this.all.keys()]
  sessionPicture = (id: string) => {
    const chat = this.all.get(id)
    return chat && { picture: { id, fields: chat.fields, isProcessing: false }, messages: chat.messages }
  }

  takeFarSession = (_workspace: string, { picture, from, messages }: Parameters<FarChats['takeFarSession']>[1]) => {
    const has = this.all.get(picture.id)?.messages ?? []
    if (has.length < from) return false
    this.all.set(picture.id, { fields: picture.fields, messages: [...has.slice(0, from), ...messages] })
    return true
  }
}

let there: Chats
let here: Chats
let told: ToldChats
let heard: HeardChats
const say = (...messages: Message[]) => { there.all.set('a', { fields: there.all.get('a')?.fields ?? {}, messages: [...there.all.get('a')?.messages ?? [], ...messages] }) }
/** One look, that arrives. */
const tell = (whole = false) => {
  const news = told.news(whole)
  told.said(heard.take('thr_1', JSON.parse(JSON.stringify(news))))
  return news
}
const isSame = () => { expect(here.all.get('a')).toEqual(there.all.get('a')!) }

beforeEach(() => {
  there = new Chats()
  here = new Chats()
  told = new ToldChats(there, 'ws')
  heard = new HeardChats(here, 'ws')
})

describe('the chats of a thread elsewhere', () => {
  it('are told once, and from then on what is new', () => {
    say(message('1'), message('2'))
    expect(tell()[0]!.messages.length).toBe(2)
    isSame()
    expect(tell()).toEqual([])
    say(message('3'))
    expect(tell()).toMatchObject([{ from: 2, messages: [{ id: '3' }] }])
    // A row that changes where it is, and a field without a message
    there.all.get('a')!.messages[2] = message('3', 'with its result')
    there.all.get('a')!.fields = { name: 'New name' }
    expect(tell()).toMatchObject([{ from: 2, messages: [{ content: 'with its result' }] }])
    isSame()
  })

  it('an answer that is lost changes nothing: the same is told again, and is there once', () => {
    say(message('1'))
    tell()
    say(message('2'))
    heard.take('thr_1', told.news(false))
    say(message('3'))
    expect(tell()).toMatchObject([{ from: 1, messages: [{ id: '2' }, { id: '3' }] }])
    // The workspace took the lost one: it does not have the number that this builds on, and asks for all of it
    tell()
    isSame()
  })

  it('another run of the workspace asks for what it does not have', () => {
    say(message('1'), message('2'))
    tell()
    heard = new HeardChats(here, 'ws')
    here.all.clear()
    say(message('3'))
    tell()
    expect(here.all.size).toBe(0)
    tell()
    isSame()
    told.startOver()
    expect(tell()).toMatchObject([{ from: 0, after: 0 }])
    isSame()
  })

  it('another run of the workspace, whose disk has an older text of a row, asks for all of it and does not add the new rows to the old text', () => {
    say(message('1', 'half of'))
    tell()
    there.all.get('a')!.messages[0] = message('1', 'half of it, and the rest')
    tell()
    heard = new HeardChats(here, 'ws')
    here.all.get('a')!.messages[0] = message('1', 'half of')
    say(message('2'))
    tell()
    expect(here.all.get('a')!.messages.map(m => m.id)).toEqual(['1'])
    tell()
    isSame()
  })

  it('a chat that was cut back is cut back, and an old message that changed is found when all are compared', () => {
    say(...Array.from({ length: 60 }, (_, n) => message(String(n))))
    tell()
    there.all.get('a')!.messages.length = 50
    tell()
    isSame()
    there.all.get('a')!.messages[2] = message('2', 'with a reaction')
    expect(tell()).toEqual([])
    expect(tell(true)).toMatchObject([{ from: 2 }])
    isSame()
  })

  it('a long one comes in parts, and is shown when all of it is here', () => {
    say(message('old'))
    tell()
    const long = 'x'.repeat(Math.ceil(CHAT_PART_CHARS * 0.7))
    say(message('1', long), message('2', long), message('3', long))
    expect(tell()).toMatchObject([{ more: true }])
    expect([here.all.get('a')!.messages.length, told.isTold()]).toEqual([1, false])
    let looks = 1
    while (!told.isTold() && looks++ < 5) tell()
    expect(looks).toBeLessThan(5)
    isSame()
  })

  it('one that is not read from the disk yet is left out, and another one is told beside it', () => {
    say(message('1'))
    const { sessionPicture } = there
    there.sessionPicture = id => (id === 'b' ? undefined : sessionPicture(id))
    there.all.set('b', { fields: {}, messages: [message('x')] })
    expect(tell().map(news => news.picture.id)).toEqual(['a'])
    there.sessionPicture = sessionPicture
    expect(tell().map(news => news.picture.id)).toEqual(['b'])
    expect(here.all.size).toBe(2)
  })
})
