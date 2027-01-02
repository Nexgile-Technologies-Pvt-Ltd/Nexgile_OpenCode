import { describe, expect, test } from 'bun:test'
import type { MailDesign } from '@nexgile/agent-spec/mail-designs'
import { codeMail, type Look, outsideMail } from '../outside/words.ts'

const LINK = 'https://agents.example.test/o/AbCdEf?x=1&y=2'
const asked = (words: Partial<NonNullable<Parameters<typeof outsideMail>[0]['words']>>) =>
  outsideMail({ kind: 'asked', language: 'en', name: 'Mia Muster', until: new Date('2027-01-08T11:00:00Z'), area: { name: 'Finance', timeZone: 'Europe/Berlin' }, from: 'Annual accounts', words: { subject: 'Is the balance right?', text: 'Is it right?', ...words } }, LINK).html

describe('an email to somebody outside, in every mail program', () => {
  test('Outlook on Windows, which draws with Word, reads the width from a table and the button from a cell with room around its words', () => {
    const html = asked({ button: 'Yes, it is', no: 'No, it is not' })
    expect(html).toContain('<!--[if mso]><table role="presentation" align="center" width="560"')
    expect(html).toMatch(/<td class="nx-button"[^>]* bgcolor="#0f766e" style="[^"]*mso-padding-alt:13px 22px"><a href="https:\/\/agents\.example\.test\/o\/AbCdEf\?x=1&amp;y=2\.yes"/)
    expect(html).toContain('>Yes, it is</a></td>')
    // no other link has room that it would lose there
    expect(html.match(/<a [^>]*padding/g)).toHaveLength(1)
  })

  test('a word of 200 letters makes no telephone wider, and each text has its own direction', () => {
    const long = 'x'.repeat(200)
    const html = asked({ text: `The file ${long} of שרה`, facts: [{ label: 'File', value: long }] })
    for (const [, before] of html.matchAll(/([^<]*<[^<]*)x{200}/g)) expect(before).toMatch(/dir="auto"/)
    expect(html).toMatch(/<div style="[^"]*overflow-wrap:anywhere">/)
    expect(html.match(/<td dir="auto"[^>]*overflow-wrap:anywhere">/g)).toHaveLength(2)
  })

  test('the email with a code has no button and no link', () => {
    const { html, text } = codeMail({ language: 'en', code: '123456', minutes: 10, area: { name: 'Finance' } })
    expect(html).not.toContain('href')
    expect(text).toContain('123 456')
  })
})

describe('what the company has below each email', () => {
  const BELOW = 'Example GmbH & Co. KG\nMusterstadt, HRB 12345'
  const BASE = { language: 'en', name: null, until: new Date('2027-01-08T11:00:00Z'), from: 'Annual accounts', words: { subject: 'Is it right?', text: 'Is it right?' } } as const
  const area = { name: 'Finance', timeZone: 'Europe/Berlin', below: BELOW }
  const look = (footer: string): Look => ({ id: 'mail-1', used: { name: 'suppliers', number: 1, front: null, design: { colours: { header: '#0b3d2e', button: '#1f7a4d' }, texts: { en: { header: 'Example', footer } } } satisfies MailDesign } })
  const times = (html: string): number => html.split('HRB 12345').length - 1

  test('are the last words of each of them, in the text and on the page, and in the one that the record keeps', () => {
    for (const kind of ['asked', 'remind', 'again', 'taken_back', 'settled'] as const) {
      const mail = outsideMail({ ...BASE, kind, area }, LINK)
      expect(mail.text.trimEnd()).toEndWith(BELOW)
      expect(mail.html).toContain('Example GmbH &amp; Co. KG<br>Musterstadt, HRB 12345</p></div>')
      expect(outsideMail({ ...BASE, kind, area }, null).text.trimEnd()).toEndWith(BELOW)
    }
    const code = codeMail({ language: 'en', code: '123456', minutes: 10, area })
    expect([code.text.trimEnd().endsWith(BELOW), times(code.html)]).toEqual([true, 1])
    expect(codeMail({ language: 'en', code: '123456', minutes: 10, area: { name: 'Finance' } }).text).not.toContain('Example')
  })

  test('stand in a design too, and not twice where its footer has the same', () => {
    for (const mail of [(used: Look) => outsideMail({ ...BASE, kind: 'asked', area }, LINK, used), (used: Look) => codeMail({ language: 'en', code: '123456', minutes: 10, area }, used)]) {
      expect(mail(look('1 Harbour Road')).html).toMatch(/Example GmbH &amp; Co\. KG<br ?\/?>Musterstadt, HRB 12345/)
      const same = mail(look('Example GmbH & Co. KG, Musterstadt, HRB 12345'))
      expect([times(same.html), same.text.trimEnd().endsWith(BELOW)]).toEqual([1, true])
    }
  })
})
