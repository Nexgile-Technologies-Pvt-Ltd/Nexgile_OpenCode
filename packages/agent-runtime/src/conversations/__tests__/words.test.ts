/** The words that a program finds for a conversation: its title, why there is no answer, and the file that a person takes along. */
import { describe, expect, test } from 'bun:test'
import { conversationAsMarkdown } from '../markdown.ts'
import { problemOfAnswer, saidProblem } from '../sentences.ts'
import { signsOnly, titleOf } from '../title.ts'
import type { ConversationView, MessagePart, MessageView } from '../types.ts'

describe('the title', () => {
  for (const [message, title] of [
    ['Is invoice A-17 paid?', 'Is invoice A-17 paid?'],
    ['  Is   A-17\tpaid?  ', 'Is A-17 paid?'],
    ['Hello,\n\nis A-17 paid?', 'is A-17 paid?'],
    ['Guten Morgen zusammen!\nWann kommt meine Lieferung?', 'Wann kommt meine Lieferung?'],
    ['Dear Refunds team,\r\nplease look at A-17.', 'please look at A-17.'],
    ['Hello', 'Hello'],
    ['Hi\nHallo', 'Hi'],
    ['# My order\n- it is late', 'My order'],
    ['1. When?\n2. Where?', 'When?'],
    ['---\n***\nWhat now?', 'What now?'],
    ['请问我的退款什么时候到账?', '请问我的退款什么时候到账?'],
    ['', ''],
    [' \n\t\n ', ''],
    ['?!', ''],
    ['👍', ''],
  ] as const) {
    test(`of ${JSON.stringify(message)} is ${JSON.stringify(title)}`, () => expect(titleOf(message)).toBe(title))
  }

  test('a message of signs alone is its own title, so that nobody has a line without words in the list of conversations', () => {
    expect(['?', ' \n ?!  ?\r\nmore', '👍', '👍'.repeat(100), '', ' \n\t'].map(signsOnly)).toEqual(['?', '?! ?', '👍', '👍'.repeat(60), '', ''])
  })

  test('is cut behind a word, at 60 characters at most', () => {
    expect(titleOf('I would like to know when the refund for my order of last Tuesday arrives')).toBe('I would like to know when the refund for my order of last…')
    expect(titleOf('A'.repeat(200))).toBe(`${'A'.repeat(60)}…`)
    // no half characters
    expect(titleOf('😀 a'.repeat(100))).toBe([...`${'😀 a'.repeat(100)}`].slice(0, 60).join('').replace(/ [^ ]*$/, '…'))
    expect(titleOf(`${'😀'.repeat(70)}a`).isWellFormed()).toBe(true)
  })

  test('never holds half of the sign of a hidden value', () => {
    for (let before = 0; before < 70; before++) expect(titleOf(`${'x'.repeat(before)} [card 1 kfzqt] was charged twice, and nobody knows why it was`)).not.toMatch(/\[card 1 kfzqt$|\[card 1 \w{0,4}…|\[card…|\[card 1…|\[c?a?r?…/)
  })

  test('is made fast from the longest message', () => {
    const begun = performance.now()
    for (const text of ['a '.repeat(50_000), '\n'.repeat(100_000), `${'#'.repeat(99_999)}a`, `dear ${'a '.repeat(50_000)}`, `hello${' '.repeat(99_000)}.`]) titleOf(text)
    expect(performance.now() - begun).toBeLessThan(500)
  })
})

describe('why there is no answer', () => {
  test('is said in two languages, and names the run only where other words of the person do not help', () => {
    const codes = ['costs_too_much', 'limit_reached', 'model_away', 'model_not_ready', 'too_much', 'model_refused', 'content_refused', 'off_topic', 'no_sense', 'not_sourced', 'result_unknown', 'overdue', 'failed'] as const
    for (const code of codes) {
      const [en, de] = (['en', 'de'] as const).map((language) => saidProblem(language, { code, run: null }))
      expect([code, en !== de, /\b(?:the|is|Your)\b/.test(de!)]).toEqual([code, true, false])
    }
    expect(codes.filter((code) => saidProblem('de', { code, run: 'run-1' }).endsWith(': run-1'))).toEqual(['model_away', 'model_not_ready', 'result_unknown', 'overdue', 'failed'])
  })

  test('is one of a few sentences, and an unknown reason says no more than that something went wrong', () => {
    expect(problemOfAnswer('budget_reached').code).toBe('costs_too_much')
    expect(problemOfAnswer('budget_over').code).toBe('limit_reached')
    expect(problemOfAnswer('rate_limited').code).toBe('model_away')
    expect(problemOfAnswer('filtered').code).toBe('model_refused')
    expect(problemOfAnswer('action_unknown').code).toBe('result_unknown')
    for (const code of [null, '', 'something new', '__proto__', 'constructor', 'toString']) expect(problemOfAnswer(code)).toEqual({ code: 'failed', message: expect.stringMatching(/^Something went wrong/) })
  })
})

describe('the file', () => {
  const at = new Date('2026-12-28T13:05:00Z')
  const conversation = { id: 'c', agentTitle: 'IT Help', title: 'VPN', release: { version: '1.2.0', digest: 'd', since: at }, createdAt: at } as ConversationView
  const said = (text: string): MessageView => ({ role: 'person', number: 1, turn: 1, at, isReadable: true, parts: [{ kind: 'text', text }] })
  const answered = (parts: MessagePart[], more: object = {}): MessageView => ({ role: 'agent', number: 2, turn: 1, at, isReadable: true, parts, state: 'answered', problem: null, reads: null, canTryAgain: false, release: { version: '1.2.0', digest: 'd' }, isNewer: false, tokens: 0, costUsd: '0', runId: 'r', waitsFor: null, later: [], ...more }) as MessageView
  const file = (messages: MessageView[], language: 'en' | 'de' = 'en', about = conversation) => conversationAsMarkdown({ conversation: about, deleted: 0, messages, summary: null, heard: [], sheets: [] }, { language, timeZone: 'Europe/Berlin' })
  const asks = { id: 'a', call: 'answer/tool-1', from: 0, role: 'finance-head', to: [], standIn: null, isUnreached: false, at, until: at, endedAt: null, you: null }
  const approval = (state: 'open' | 'used' | 'refused', by: string[] = []): MessagePart => ({
    kind: 'approval', ...asks, action: 'book', title: 'Book a refund', effect: 'final', amount: null, state, goesAt: null, countsAt: null, peopleNeeded: 1, decisions: by.map((person) => ({ person, isMine: false, answer: 'yes', at })),
  })
  const document = { page: 'p', version: '7', address: 'https://docs.acme.test/vpn', changedAt: null }

  test('names the sources of an answer below it, with the version that was read', () => {
    expect(file([said('It does not connect.'), answered([{ kind: 'text', text: 'Restart it [source 1].' }, { kind: 'source', number: 1, title: 'VPN [new]', tool: 'read:find', receipt: 'o', document }])])).toBe(
      '# VPN\n\nConversation with IT Help, version 1.2.0. Begun on 28 December 2026 at 14:05.\n\n## You, 28 December 2026 at 14:05\n\n> It does not connect.\n\n## IT Help, 28 December 2026 at 14:05\n\n> Restart it [1].\n\nSources:\n\n- [1] [VPN \\[new\\]](https://docs.acme.test/vpn), version 7\n',
    )
  })

  test('is in the language of the person', () => {
    const text = file([said('Hallo'), answered([], { state: 'stopped', isNewer: true, release: { version: '1.3.0', digest: 'e' } })], 'de')
    expect(text).toContain('Gespräch mit IT Help, Version 1.2.0. Begonnen am 28. Dezember 2026 um 14:05.')
    expect(text).toContain('## Sie, 28. Dezember 2026 um 14:05')
    expect(text).toContain('(Ab hier antwortet Version 1.3.0.)\n\n(Diese Antwort wurde angehalten.)')
  })

  test('has no link that does more than open a page, and no title that begins a line of its own', () => {
    const text = file([answered([{ kind: 'text', text: 'So [source 1].' }, { kind: 'source', number: 1, title: 'a\n# b', tool: 'read:find', receipt: 'o', document: { ...document, address: 'javascript:alert(1)' } }])], 'en', { ...conversation, title: 'One\n# Two' })
    expect(text).not.toContain('javascript')
    expect(text).toMatch(/^# One # Two\n/)
    expect(text).toContain('- [1] a # b, version 7')
  })

  test('says what nobody can read any more, and what waits for a person', () => {
    const text = file([{ ...said(''), isReadable: false, parts: [] }, answered([approval('open')], { state: 'waits' })])
    expect(text).toContain('(This text cannot be read any more.)')
    expect(text).toContain('Approval: Book a refund (nobody has decided yet)\n\n(A person has to decide something first.)')
  })

  test('says who has decided and who has answered, and whether it is over', () => {
    const question = (state: 'answered' | 'over', answeredBy: string | null): MessagePart => ({ kind: 'question', ...asks, title: 'Which\n# parcel?', state, about: null, answeredBy })
    const text = file([answered([approval('used', ['Lena', 'Tom']), question('answered', 'Mia'), question('over', null), { kind: 'text', text: 'It is done.' }])])
    expect(text).toContain('Approval: Book a refund (agreed by Lena, Tom)\n\nQuestion: Which # parcel? (answered by Mia)\n\nQuestion: Which # parcel? (nobody answered in time)')
    expect(file([answered([approval('refused', ['Lena'])])], 'de')).toContain('Freigabe: Book a refund (abgelehnt von Lena)')
  })

  test('has what came after the person had gone on talking where they read it, each time with the sources at its end', () => {
    const source: MessagePart = { kind: 'source', number: 1, title: 'Rules', tool: 'read:find', receipt: 'o' }
    const text = 'I ask first. It is booked [source 1]. The mail is sent.'
    const messages = [
      said('Pay it back'), answered([approval('used', ['Mia']), source, { kind: 'text', text }], { later: [{ from: 12, after: 2 }, { from: 37, after: 3 }] }),
      said('And when?'), answered([{ kind: 'text', text: 'On Monday.' }], { turn: 2, number: 4 }), said('Thanks'), answered([{ kind: 'text', text: 'You are welcome.' }], { turn: 3, number: 6 }),
    ]
    const lines = file(messages).split('\n\n').filter((line) => !line.startsWith('#') && !line.startsWith('Conversation'))
    expect(lines).toEqual([
      '> Pay it back', 'Approval: Book a refund (agreed by Mia)', '> I ask first.', '> And when?', '> On Monday.', expect.stringContaining('from message 1'), '> It is booked [1].',
      '> Thanks', '> You are welcome.', expect.stringContaining('from message 1'), '> The mail is sent.', 'Sources:', '- [1] Rules\n',
    ])
  })
})
