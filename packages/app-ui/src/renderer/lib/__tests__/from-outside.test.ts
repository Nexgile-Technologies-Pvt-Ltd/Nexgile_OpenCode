/** DOR-1: what a thread and a message from outside the app say about where they came from. */
import { describe, expect, test } from 'bun:test'
import { COWORK_THREAD_DOORS } from '../../../../../platform-client/src/schemas/cowork-threads'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { messageFromOutside, outsideAddress, threadFromOutside } from '../from-outside'

setupI18n()
const mia = { id: 'user-mia', name: 'Mia Member' }
const started = (over: Partial<Parameters<typeof threadFromOutside>[0]>) => {
  const { key, values } = threadFromOutside({ door: 'slack', person: mia, ...over })
  return i18n.t(key, values)
}
const sent = (door: string, from?: string, author: typeof mia | undefined = mia) => {
  const { key, values } = messageFromOutside({ door, ...(from ? { from } : {}) }, author)
  return i18n.t(key, values)
}

describe('a thread from outside', () => {
  test('says the door, the token, channel or tool, and the person', () => {
    expect(started({ from: '#shop' })).toBe('Started from Slack, #shop, by Mia Member')
    expect(started({ door: 'api', from: 'build' })).toBe('Started through the API with the token “build” of Mia Member')
    expect(started({ door: 'api', from: 'build', service: true })).toBe('Started through the API with the service token “build” for Mia Member')
    expect(started({ door: 'mcp', from: 'Desk assistant' })).toBe('Started from another AI tool, “Desk assistant”, by Mia Member')
    expect(started({ door: 'comment', from: 'acme/shop#7' })).toBe('Started with a comment on acme/shop#7 by Mia Member')
    expect(started({ door: 'ticket', from: 'Jira SHOP-412' })).toBe('Started from the ticket Jira SHOP-412 by Mia Member')
    expect(started({ door: 'security' })).toBe('Started from the security findings by Mia Member')
  })

  test('says it without a name too, and never a raw key, for every door that the platform has', () => {
    for (const door of [...COWORK_THREAD_DOORS, 'a_later_door', 'constructor', '__proto__']) {
      for (const from of [undefined, '', '  ', 'build']) {
        for (const line of [started({ door, from }), sent(door, from)]) {
          expect(line).toContain('Mia Member')
          expect(line).not.toContain('threads.outside')
          expect(line).not.toMatch(/\{\{|“”|, ,|undefined/)
        }
      }
    }
    // Each door that the platform has is named: none is only "outside the app"
    for (const door of COWORK_THREAD_DOORS) expect(started({ door })).not.toContain('outside the app')
    expect(started({ door: 'a_later_door', from: 'x' })).toBe('Started from outside the app by Mia Member')
  })

  test('shows a name as it is, also one with signs', () => {
    expect(started({ from: '<b>&"{{person}}', person: { id: 'x', name: "O'Neil <i>" } })).toBe('Started from Slack, <b>&"{{person}}, by O\'Neil <i>')
    expect(started({ person: { id: 'x', name: ' ' } })).toBe('Started from outside the app')
  })
})

describe('a message from outside', () => {
  test('says who wrote it and where', () => {
    expect(sent('slack', '#shop')).toBe('Mia Member, from Slack, #shop')
    expect(sent('cli')).toBe('Mia Member, from the terminal')
    expect(sent('shared_chat')).toBe('Mia Member, with whom this chat is shared')
    expect(sent('preview')).toBe('Mia Member, from the preview of the app')
    expect(messageFromOutside({ door: 'slack', from: '#shop' }, undefined)).toEqual({ key: 'threads.outside.sent.nobody', values: {} })
  })
})

describe('the way back', () => {
  test('is an address of the web, and nothing else', () => {
    expect(outsideAddress('https://ci.example.test/runs/7?a=1#b')).toBe('https://ci.example.test/runs/7?a=1#b')
    for (const url of [undefined, '', 'runs/7', 'javascript:alert(1)', ' javascript:alert(1)', 'file:///etc/passwd', 'nexgile://open', 'data:text/html,x']) expect(outsideAddress(url)).toBeUndefined()
  })
})
