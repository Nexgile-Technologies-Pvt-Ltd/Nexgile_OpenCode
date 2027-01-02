import { describe, expect, test } from 'bun:test'
import {
  addRules, changesOfRules, checkIn, joinMessagesRules, kindOfException, looserMessages, MESSAGES_CHECK, type MessagesBefore, messagesRuleOf, messagesWords, OrganizationRulesSchema,
} from '../index.ts'
import { messagesIn } from '../messages-to-one.ts'

const rule = messagesRuleOf
const isRight = (messagesToOne: unknown): boolean => OrganizationRulesSchema.safeParse({ content: { messagesToOne } }).success

describe('the rule', () => {
  test('an empty one is three messages, and from the fourth on a person is asked', () => {
    expect(rule({})).toEqual({ most: 3, over: 'ask', except: [] })
    for (const right of [{}, { most: 1 }, { most: 100, over: 'refuse' }, { except: ['acme.com', 'Team@Partner.example', '+49 30 1234567', 'münchen.example', 'mail.acme.co.uk'] }]) expect([right, isRight(right)]).toEqual([right, true])
    for (const wrong of [{ most: 0 }, { most: 101 }, { most: 2.5 }, { most: '3' }, { over: 'wait' }, { per: 'day' }, { except: ['acme'] }, { except: ['acme.com', ' ACME.com '] }, { except: [''] }, { except: ['030 1234567'] }, { except: ['*.acme.com'] }, { except: ['a@b@'] }]) {
      expect([wrong, isRight(wrong)]).toEqual([wrong, false])
    }
  })

  test('what an entry is that leaves somebody out', () => {
    expect(['acme.com', 'eva@acme.com', '+49 (30) 1234567', 'acme', 'eva acme@acme.com', '+49', '@acme.com', 'eva@acme', 'acme.c', 'https://acme.com', '1.2.3.4'].map(kindOfException)).toEqual(['domain', 'email', 'phone', null, null, null, null, null, null, null, null])
  })

  test('of two rules fewer messages, the stricter word, and only whom both leave out', () => {
    const [a, b] = [rule({ most: 5, over: 'refuse', except: ['acme.com', 'x@partner.example'] }), rule({ most: 2, except: ['ACME.com'] })]
    const both = { most: 2, over: 'refuse', except: ['acme.com'] } as const
    expect([joinMessagesRules(a, b), joinMessagesRules(b, a)]).toEqual([both, both])
    expect([joinMessagesRules(a, null), joinMessagesRules(null, b), joinMessagesRules(null, null)]).toEqual([a, b, null])
    // what was joined lets nothing through that one of them does not
    expect([looserMessages(a, both), looserMessages(b, both)]).toEqual([[], []])
  })

  test('what lets more through', () => {
    const was = rule({ most: 3, over: 'refuse', except: ['acme.com'] })
    expect([looserMessages(null, was), looserMessages(was, null), looserMessages(was, was), looserMessages(was, rule({ most: 2, over: 'refuse' }))]).toEqual([[], ['all'], [], []])
    expect(looserMessages(was, rule({ most: 4, over: 'ask', except: ['acme.com', 'other.example'] }))).toEqual(['most', 'over', 'except'])
  })

  test('a set of rules that is added joins it, and a change of it is told line by line', () => {
    expect(addRules({ content: { messagesToOne: { most: 5, except: ['acme.com'] } } }, { content: { messagesToOne: {} } }).content).toEqual({ messagesToOne: { most: 3, over: 'ask' } })
    expect(addRules({}, { content: { messagesToOne: {} } }).content).toEqual({ messagesToOne: {} })
    expect(addRules({ content: { messagesToOne: {} } }, {}).content).toEqual({ messagesToOne: {} })
    expect(changesOfRules({}, { content: { messagesToOne: {} } })).toEqual([{ part: 'messages', before: null, after: '3' }, { part: 'messages_over', before: null, after: 'ask' }])
    expect(changesOfRules({ content: { messagesToOne: { except: ['acme.com'] } } }, { content: { messagesToOne: { most: 2, over: 'refuse', except: ['one.example', 'two.example'] } } })).toEqual([
      { part: 'messages', before: '3', after: '2' }, { part: 'messages_over', before: 'ask', after: 'refuse' }, { part: 'messages_except', before: null, after: null, added: 2, removed: 1 },
    ])
  })
})

const SENT: MessagesBefore = { count: 9, from: [{ package: 'invoices', count: 2 }, { package: 'deliveries', count: 4 }, { package: 'quality', count: 1 }, { package: 'a-b', count: 1 }, { package: 'b', count: 1 }] }
const ALL = [messagesWords(rule({}), SENT), messagesWords(rule({ most: 1 }), { count: 1, from: [{ package: 'invoices', count: 1 }] }), messagesWords(rule({ over: 'refuse' }), SENT)]

test('whoever decides reads how many there were, from which packages, and from which one on they are asked', () => {
  expect(ALL).toEqual([
    'Somebody who gets this has had 9 messages from agents within 24 hours (deliveries: 4, invoices: 2, a-b: 1, b: 1, quality: 1). From no. 4 on, a person decides.',
    'Somebody who gets this has had one message from agents within 24 hours (invoices: 1). From no. 2 on, a person decides.',
    'Somebody who would get this has had 9 messages from agents within 24 hours (deliveries: 4, invoices: 2, a-b: 1, b: 1, quality: 1). No. 4 does not go out.',
  ])
  expect(ALL.map((words) => messagesIn('de', words))).toEqual([
    'Eine Person, die das hier bekommt, hat in 24 Stunden schon 9 Nachrichten von Agenten bekommen (deliveries: 4, invoices: 2, a-b: 1, b: 1, quality: 1). Ab Nr. 4 entscheidet ein Mensch.',
    'Eine Person, die das hier bekommt, hat in 24 Stunden schon eine Nachricht von Agenten bekommen (invoices: 1). Ab Nr. 2 entscheidet ein Mensch.',
    'Eine Person, die das hier bekäme, hat in 24 Stunden schon 9 Nachrichten von Agenten bekommen (deliveries: 4, invoices: 2, a-b: 1, b: 1, quality: 1). Nr. 4 geht nicht hinaus.',
  ])
  for (const words of ALL) expect(messagesIn('en', words)).toBe(words)
  expect(checkIn('de', MESSAGES_CHECK, ALL[0]!)).toEqual({ name: 'Viele Nachrichten', reason: messagesIn('de', ALL[0]!), isOurs: true })
})

test('five packages are named, and the others are counted together', () => {
  const words = messagesWords(rule({}), { count: 12, from: Array.from({ length: 8 }, (_, at) => ({ package: `p${at}`, count: at < 4 ? 2 : 1 })) })
  expect(words).toContain('(p0: 2, p1: 2, p2: 2, p3: 2, p4: 1, others: 3)')
  expect(messagesIn('de', words)).toContain('p4: 1, andere: 3)')
  // a package can have this name
  expect(messagesIn('de', messagesWords(rule({}), { count: 4, from: [{ package: 'others', count: 3 }, { package: 'z', count: 1 }] }))).toContain('(others: 3, z: 1)')
})

test('words of somebody else stay as they are, also when they look like ours', () => {
  for (const words of ['', `${ALL[0]} And more.`, ALL[0]!.replace('9', 'nine'), ALL[0]!.replace('no. 4', 'no. x'), ALL[0]!.replace('(', '').replace(')', '')]) expect(messagesIn('de', words)).toBe(words)
})
