/** What every email says of an answer by email, in the three forms in which somebody can read it: as text, as HTML and in the design of the company. */
import { describe, expect, test } from 'bun:test'
import { AROUND, MAIL_LANGUAGES } from '@nexgile/agent-spec/mails'
import { emailOf } from '../../alerts/words.ts'
import { codeForVisitor } from '../../public-agents/words.ts'
import type { Json } from '../../contracts/index.ts'
import { lastWords, replyFor, replyToOf } from '../mail/reply.ts'
import { mailText, wordsOfMail, type Line } from '../mail/texts.ts'
import { codeMail, outsideMail, type OutsideMail } from '../outside/words.ts'

const TO = 'service@example.com'
const LINK = 'https://agents.example.com/answer/finance#a.1.b'
const area = { name: 'Finance', timeZone: 'Europe/Berlin' }
const outside = (more: Partial<OutsideMail> = {}, replyTo?: string) =>
  outsideMail({
    kind: 'asked', language: 'en', name: 'Mia Muster', until: new Date('2027-01-08T11:00:00Z'), from: 'Annual accounts', words: { subject: 'Is the balance right?', text: 'please say whether it is right.', button: 'Yes, it is', no: 'No, it is not' },
    area: { ...area, ...(replyTo !== undefined && { replyTo }) }, ...more,
  }, LINK)
const line: Line = { about: 'approval', kind: 'asked', until: null, link: 'https://agents.example.com/areas/finance/inbox/a1' }
const inside = (replyTo?: string) => ({ area, lines: [line], hasMore: false, inbox: 'https://agents.example.com/areas/finance/inbox', ...(replyTo !== undefined && { replyTo }) })

describe('an email that asks somebody outside', () => {
  test('says below its button that an answer by email is none', () => {
    for (const language of MAIL_LANGUAGES) for (const to of [undefined, TO]) {
      const { text, html, reply } = outside({ language }, to)
      const words = AROUND[language].reply(to ?? null, true)
      expect(text.indexOf(words)).toBeGreaterThan(text.indexOf(`${LINK}.no`))
      // not among the small print: whoever is about to answer reads it
      expect(html).toContain(`<p dir="auto" style="margin:0 0 16px">${words}</p>`)
      expect(reply).toEqual(to === undefined ? { nobody: AROUND[language].nobody } : { to })
      expect(text.trimEnd()).toEndWith(AROUND[language].program)
    }
    expect(outside().text).toContain('Please answer on the page. Nobody reads a reply to this email.')
    expect(outside({}, TO).text).toContain('Please answer on the page. A reply to this email goes to service@example.com, and does not count as your answer.')
    expect(outside({ language: 'de' }, TO).text).toContain('Bitte antworten Sie auf der Seite. Eine Antwort auf diese E-Mail geht an service@example.com und zählt nicht als Ihre Antwort.')
  })

  test('and the one that asks nothing any more, or brings a code, names no page on which to answer', () => {
    for (const kind of ['taken_back', 'settled'] as const) {
      expect(outside({ kind }).text.trimEnd()).toEndWith('This email was sent by a program. Nobody reads a reply to it.')
      expect(outside({ kind }, TO).text.trimEnd()).toEndWith(`This email was sent by a program. A reply to it goes to ${TO}.`)
      expect(outside({ kind }).text).not.toContain('answer on the page')
    }
    for (const language of MAIL_LANGUAGES) for (const replyTo of [null, TO]) {
      const code = codeMail({ language, code: '123456', minutes: 10, area: { name: 'Finance', ...(replyTo !== null && { replyTo }) } })
      const visitor = codeForVisitor({ language, code: '123456', minutes: 10, name: 'Help', id: 'm1', replyTo }, null)
      for (const { text, reply } of [code, visitor]) expect([text.trimEnd().endsWith(lastWords(replyTo, language)), reply]).toEqual([true, replyFor(replyTo, language)])
    }
  })
})

test('an email to somebody who works there says that only the page decides, also in the design of the company', () => {
  const [nobody, somebody] = ['This email was sent by a program. Nobody reads a reply to it: what you decide, you decide on the page.', `This email was sent by a program. A reply to it goes to ${TO}, and decides nothing: what you decide, you decide on the page.`]
  expect([mailText(inside()).text.trimEnd().endsWith(nobody), mailText(inside(TO)).text.trimEnd().endsWith(somebody)]).toEqual([true, true])
  expect([wordsOfMail(inside()).who.at(-1), wordsOfMail(inside(TO)).who.at(-1)]).toEqual([nobody, somebody])
})

test('an alert says it too', () => {
  const said = { kind: 'test' as const, title: 'A test', lines: [], facts: [], area: { id: 'finance', name: 'Finance' }, alert: 'x' }
  expect(emailOf(said, LINK, TO).text).toEndWith(`A reply to it goes to ${TO}.`)
})

test('who reads the answers stands in the settings of the area, and anything else there is nobody', () => {
  for (const settings of [null, {}, { replyTo: null }, { replyTo: 7 }, []] as Json[]) expect(replyToOf({ settings })).toBeNull()
  expect(replyToOf({ settings: { replyTo: TO } })).toBe(TO)
})
