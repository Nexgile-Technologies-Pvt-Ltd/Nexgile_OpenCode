import { describe, expect, test } from 'bun:test'
import { codeMail, outsideMail } from '../outside/words.ts'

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
