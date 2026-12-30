/** SRC-13 (#916): who sent an email, as far as it is proven: what our mail service checked, and forged headers. */
import { describe, expect, test } from 'bun:test'
import type { MadeMessage } from '@nexgile/file-readers/testing/message-file'
import { addressesOf, headerFields, resultsOf, senderOf } from '../sender.ts'
import { goodResults, mailFile, resultsField, signature } from './mail-file.ts'

const TO = 'eml-abcdefgh2345@in.nexgile.test'
const FROM = 'editor@acme.test'
const message = (over: Partial<MadeMessage> = {}): MadeMessage => ({ subject: 'Decision', from: ['Eddie Editor', FROM], to: [['Specs', TO]], text: 'Thirty days.', ...over })
const sent = (fields: readonly string[], over: Partial<MadeMessage> = {}) => senderOf(mailFile(message(over), fields), TO)
const problem = (fields: readonly string[], over: Partial<MadeMessage> = {}) => {
  const found = sent(fields, over)
  return 'problem' in found ? found.problem : found.address
}
const SPF: [string, string] = ['pass', 'acme.test']
const DKIM: Array<[string, string]> = [['pass', 'acme.test']]

describe('the sender of an email', () => {
  test('an email whose domain stands behind it: its address in small letters, and its id', () => {
    expect(sent([goodResults('acme.test'), 'Message-ID: <a1@acme.test>'], { from: ['Eddie', 'Editor@ACME.test'] })).toEqual({ address: FROM, messageId: '<a1@acme.test>' })
    expect(sent([goodResults('acme.test')])).toEqual({ address: FROM, messageId: null })
    // a domain above the address's own signs and sends for it, and one without a DMARC record of its own is fine
    expect(problem([resultsField({ spf: SPF, dkim: DKIM, dmarc: ['none', 'eu.acme.test'] })], { from: ['Eddie', 'editor@eu.acme.test'] })).toBe('editor@eu.acme.test')
  })

  test('a failed check of the own domain refuses it, whatever else passed', () => {
    for (const result of ['fail', 'softfail', 'permerror']) expect(problem([resultsField({ spf: [result, 'acme.test'], dkim: DKIM, dmarc: ['pass', 'acme.test'] })])).toBe('spf_failed')
    expect(problem([resultsField({ spf: SPF, dkim: [['fail', 'acme.test'], ['pass', 'acme.test']], dmarc: ['pass', 'acme.test'] })])).toBe('dkim_failed')
    expect(problem([resultsField({ spf: SPF, dkim: [['fail', 'mail.acme.test']], dmarc: ['pass', 'acme.test'] })])).toBe('dkim_failed')
    expect(problem([resultsField({ spf: SPF, dkim: DKIM, dmarc: ['fail', 'acme.test'] })])).toBe('dmarc_failed')
    // what a list or a relay on the way signed says nothing about the sender
    expect(problem([resultsField({ spf: SPF, dkim: [['fail', 'relay.test'], ['pass', 'acme.test']] })])).toBe(FROM)
  })

  test('a forged sender: another domain passes its own checks, and stands behind nobody here', () => {
    const others = resultsField({ spf: ['pass', 'evil.test'], dkim: [['pass', 'evil.test']] })
    expect(problem([others])).toBe('not_proven')
    // a name that only ends the same, a top-level name, and a domain below the address's own
    for (const domain of ['notacme.test', 'test', 'sub.acme.test']) expect(problem([resultsField({ spf: ['pass', domain], dkim: [['pass', domain]] })])).toBe('not_proven')
    expect(problem([resultsField({ spf: ['none', 'acme.test'], dkim: [['neutral', 'acme.test']] })])).toBe('not_proven')
    // DMARC is about the domain in From: that of another one is not
    expect(problem([resultsField({ spf: SPF, dkim: DKIM, dmarc: ['pass', 'evil.test'] })])).toBe('dmarc_failed')
  })

  test('results that came with the email do not count: only the first field does, and only with the name of our service', () => {
    const forged = goodResults('acme.test')
    const real = resultsField({ spf: ['pass', 'evil.test'] })
    expect(problem([real, forged])).toBe('not_proven')
    expect(problem(['Received: from evil.test'])).toBe('no_results')
    expect(problem([resultsField({ spf: SPF, dkim: DKIM }, 'mx.evil.test'), forged])).toBe('no_results')
    expect(problem([resultsField({ spf: SPF, dkim: DKIM }, 'mx.cloudflare.net.evil.test')])).toBe('no_results')
    // words in a comment, or in quotes, are no result
    expect(problem(['Authentication-Results: mx.cloudflare.net; spf=none (spf=pass smtp.mailfrom=a@acme.test; dkim=pass header.d=acme.test) smtp.mailfrom="x; dkim=pass header.d=acme.test"@evil.test'])).toBe('not_proven')
  })

  test('two senders are none', () => {
    const good = goodResults('acme.test')
    expect(problem([good, 'From: admin@acme.test'])).toBe('no_sender')
    expect(problem([good], { from: ['A" <admin@acme.test>, "B', FROM] })).toBe('no_sender')
    expect(problem([good], { from: ['Eddie', 'not-an-address'] })).toBe('no_sender')
    // the name may say another address: only the one in <> counts
    expect(problem([good], { from: ['admin@acme.test', FROM] })).toBe(FROM)
    expect(senderOf(new TextEncoder().encode('no header at all'), TO)).toEqual({ problem: 'no_header' })
  })

  test('a signed email that somebody else sends on as it is does not count: the address has to be among the signed ones', () => {
    const replayed = resultsField({ spf: ['pass', 'evil.test'], dkim: DKIM, dmarc: ['pass', 'acme.test'] })
    expect(problem([replayed, signature('acme.test')], { to: [['Mallory', 'mallory@evil.test']] })).toBe('sent_to_others')
    expect(problem([replayed, signature('acme.test')])).toBe(FROM)
    expect(problem([replayed, signature('acme.test')], { to: [['Mia', 'member@acme.test']], cc: [['Specs', TO.toUpperCase()]] })).toBe(FROM)
    // a line that the signature does not cover, one that was put in besides, and a text with a part that is not signed
    expect(problem([replayed, signature('acme.test', 'from:to:subject')], { to: [['Mallory', 'mallory@evil.test']], cc: [['Specs', TO]] })).toBe('sent_to_others')
    expect(problem([replayed, `To: ${TO}`, signature('acme.test')], { to: [['Mallory', 'mallory@evil.test']] })).toBe('sent_to_others')
    expect(problem([replayed, signature('acme.test', undefined, ' l=120;')])).toBe('sent_to_others')
    expect(problem([replayed, signature('evil.test')])).toBe('sent_to_others')
    // with SPF of the own domain it was sent from there, also as a blind copy
    expect(problem([goodResults('acme.test')], { to: [['Mia', 'member@acme.test']] })).toBe(FROM)
  })

  test('what a machine sent is nobody\'s choice', () => {
    const good = goodResults('acme.test')
    for (const field of ['Auto-Submitted: auto-replied', 'Auto-Submitted: auto-generated (rejected)', 'List-Id: <all.acme.test>', 'Precedence: bulk']) expect(problem([good, field])).toBe('automatic')
    expect(problem([good, 'Auto-Submitted: no'])).toBe(FROM)
  })
})

describe('reading a header', () => {
  test('fields on several lines, other line ends, and nothing of the text', () => {
    const raw = new TextEncoder().encode('Subject: one\n two\r\n\tthree\r\nX-Odd : 4\r\nno field\r\n\r\nFrom: text@evil.test\r\n')
    expect(headerFields(raw)).toEqual([{ name: 'subject', value: 'one two three' }, { name: 'x-odd', value: '4' }])
    expect(headerFields(new TextEncoder().encode(`X: ${'a'.repeat(300_000)}\r\n\r\n`))).toEqual([])
  })

  test('addresses: names with commas, groups, comments, and what is none', () => {
    expect(addressesOf('"Editor, Eddie" <Editor@acme.test>, mia@acme.test (Mia, (the member)), Team: a@acme.test, b@acme.test;')).toEqual(['editor@acme.test', 'mia@acme.test', 'a@acme.test', 'b@acme.test'])
    expect(addressesOf('undisclosed-recipients:;')).toEqual([])
    expect(addressesOf('<>, x@y, "a@b.test"')).toEqual([null, null, null])
  })

  test('results: methods with a version, quoted values', () => {
    expect(resultsOf('mx.cloudflare.net 1; dkim/1=pass (good) header.d="Acme.test"; none')).toEqual({ by: 'mx.cloudflare.net', checks: [{ method: 'dkim', result: 'pass', properties: new Map([['header.d', 'acme.test']]) }] })
  })

  test('results: an address with a quoted name is one of the domain behind it (SWI-4)', () => {
    const domainsOf = (value: string) => resultsOf(`mx.cloudflare.net; spf=pass smtp.mailfrom=${value}`).checks.map((c) => (c.properties.get('smtp.mailfrom') ?? '').replace(/^.*@/, ''))
    expect(domainsOf('"ada@acme.test"@evil.test')).toEqual(['evil.test'])
    expect(domainsOf('"a; spf=pass smtp.mailfrom=ada@acme.test"@evil.test')).toEqual(['evil.test'])
    expect(domainsOf('"a\\"@acme.test"@evil.test')).toEqual(['evil.test'])
    expect(domainsOf('"ada@acme.test"')).toEqual(['acme.test'])
    // a quote without an end proves nothing
    expect(domainsOf('"ada@acme.test')).not.toContain('acme.test')
  })

  test('an empty first line ends the header', () => {
    expect(headerFields(new TextEncoder().encode('\r\nFrom: ada@acme.test\r\n\r\nHello'))).toEqual([])
  })

  test('a long header of brackets and quotes is read at once', () => {
    const at = performance.now()
    resultsOf(`mx.cloudflare.net; spf=pass ${'a.b="\\"'.repeat(20_000)}`)
    resultsOf(`mx.cloudflare.net; spf=pass a.b=${'""x'.repeat(40_000)}`)
    senderOf(mailFile(message(), [`Authentication-Results: mx.cloudflare.net; ${'("\\'.repeat(20_000)}`, `Cc: ${'"a'.repeat(30_000)}`]), TO)
    expect(performance.now() - at).toBeLessThan(1_000)
  })
})
