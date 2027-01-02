/** Whether a mail comes from the address in its "From", by the words that Google, Microsoft and a service before them write into its head. */
import { expect, test } from 'bun:test'
import { type HeadLine, senderOf, type Taken } from '../sender.ts'

const OTTO = 'otto@northwind.test'
const line = (name: string, value: string): HeadLine => ({ name, value })
const said = (value: string, more: readonly HeadLine[] = []): HeadLine[] => [line('Received', 'from mail.northwind.test by mx'), line('Authentication-Results', value), line('From', OTTO), ...more]
const google = (value: string, more: Partial<Taken> = {}) => senderOf({ head: said(`mx.google.com; ${value}`), from: OTTO, by: 'google', ...more })
const microsoft = (value: string, more: readonly HeadLine[] = [], from = OTTO) => senderOf({ head: said(value, more), from, by: 'microsoft' })

test.each([
  ['signed, sent by its own server, and the domain wants both', 'dkim=pass header.i=@northwind.test header.s=s1 header.b=abc; spf=pass (google.com: domain of otto@northwind.test designates 192.0.2.1 as permitted sender) smtp.mailfrom=otto@northwind.test; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=northwind.test', 'proven'],
  ['a domain that says nothing of its own, and has signed', 'dkim=pass header.i=@northwind.test; spf=softfail (google.com: domain of transitioning x@list.test) smtp.mailfrom=x@list.test', 'proven'],
  ['its own server only', 'spf=pass (google.com: ...) smtp.mailfrom=otto@northwind.test', 'proven'],
  ['another domain has signed', 'dkim=pass header.i=@sender.test; spf=pass smtp.mailfrom=bounce@sender.test', 'not_proven'],
  ['another one has signed beside it', 'dkim=pass header.i=@sender.test header.s=a; dkim=pass header.i=@northwind.test header.s=b; spf=none smtp.mailfrom=x@sender.test', 'proven'],
  ['somebody writes the address, and the domain asks to refuse that', 'spf=fail (google.com: domain of otto@northwind.test does not designate 203.0.113.9 as permitted sender) smtp.mailfrom=otto@northwind.test; dmarc=fail (p=REJECT sp=REJECT dis=QUARANTINE) header.from=northwind.test', 'failed'],
  ['the same, and the domain asks for nothing: many honest mails that were passed on look like this', 'dkim=fail header.i=@northwind.test; dmarc=fail (p=NONE sp=NONE dis=NONE) header.from=northwind.test', 'not_proven'],
  ['the domain says more than its signature', 'dkim=pass header.i=@northwind.test; dmarc=fail (p=NONE) header.from=northwind.test', 'not_proven'],
  ['it says nothing at all', 'none', 'not_proven'],
  ['the proof is for another address than the one that people see', 'dmarc=pass header.from=sender.test', 'not_proven'],
  ['a comment says it, and nobody else', 'spf=softfail (dmarc=pass header.from=northwind.test; dkim=pass header.i=@northwind.test) smtp.mailfrom=x@sender.test', 'not_proven'],
  ['a value in quotation marks says it', 'spf=softfail smtp.mailfrom="a; dmarc=pass header.from=northwind.test"', 'not_proven'],
])('Google, %s', (_, value, is) => void expect(google(value)).toBe(is as 'proven'))

test.each([
  ['all three', 'spf=pass (sender IP is 192.0.2.1) smtp.mailfrom=northwind.test; dkim=pass (signature was verified) header.d=northwind.test;dmarc=pass action=none header.from=northwind.test;compauth=pass reason=100', 'proven'],
  ['a domain that says nothing of its own, and would pass', 'spf=pass (sender IP is 192.0.2.1) smtp.mailfrom=northwind.test; dkim=none (message not signed) header.d=none;dmarc=bestguesspass action=none header.from=northwind.test;compauth=pass reason=109', 'proven'],
  ['it came from another company at Microsoft that owns the domain', 'spf=none smtp.mailfrom=northwind.test; dkim=none header.d=none;dmarc=none action=none header.from=northwind.test;compauth=pass reason=115', 'proven'],
  ['it only looks as if', 'spf=none smtp.mailfrom=northwind.test; dkim=none header.d=none;dmarc=none action=none header.from=northwind.test;compauth=pass reason=703', 'not_proven'],
  ['the domain wants it refused', 'spf=fail (sender IP is 203.0.113.9) smtp.mailfrom=northwind.test; dkim=none (message not signed) header.d=none;dmarc=fail action=oreject header.from=northwind.test;compauth=fail reason=000', 'failed'],
  ['somebody writes an address of the company itself', 'spf=softfail smtp.mailfrom=northwind.test; dkim=none header.d=none;dmarc=none action=none header.from=northwind.test;compauth=fail reason=601', 'failed'],
  ['nothing proves it, and the domain asks for nothing', 'spf=softfail smtp.mailfrom=northwind.test; dkim=none header.d=none;dmarc=none action=none header.from=northwind.test;compauth=fail reason=001', 'not_proven'],
  ['another service has taken it in before, and Microsoft sees only that one', 'spf=fail (sender IP is 198.51.100.7) smtp.mailfrom=northwind.test; dkim=fail (body hash did not verify) header.d=northwind.test;dmarc=fail action=oreject header.from=northwind.test;compauth=none reason=905', 'not_proven'],
])('Microsoft, %s', (_, value, is) => void expect(microsoft(value)).toBe(is as 'proven'))

test('somebody inside of the company is proven by the sign-in', () => {
  const inside = [line('X-MS-Exchange-Organization-AuthAs', 'Internal')]
  expect(senderOf({ head: [line('Received', 'from a by b'), ...inside], from: 'mia@fabrikam.test', by: 'microsoft' })).toBe('proven')
  expect(senderOf({ head: [line('X-MS-Exchange-Organization-AuthAs', 'Anonymous')], from: OTTO, by: 'microsoft' })).toBe('not_proven')
  // a check that said no is not taken back by it, and at Google the line says nothing
  expect(microsoft('spf=fail smtp.mailfrom=northwind.test;dmarc=fail action=oreject header.from=northwind.test;compauth=fail reason=000', inside)).toBe('failed')
  expect(senderOf({ head: inside, from: OTTO, by: 'google' })).toBe('not_proven')
})

test('only the word of our own service counts, and of it the one at the top', () => {
  const forged = line('Authentication-Results', 'mx.google.com; dkim=pass header.i=@northwind.test; dmarc=pass header.from=northwind.test')
  expect(senderOf({ head: [...said('mx.google.com; spf=softfail smtp.mailfrom=x@sender.test'), forged], from: OTTO, by: 'google' })).toBe('not_proven')
  expect(senderOf({ head: said('mx.sender.test; dmarc=pass header.from=northwind.test'), from: OTTO, by: 'google' })).toBe('not_proven')
  const own = 'dmarc=pass action=none header.from=northwind.test;compauth=pass reason=100'
  expect(senderOf({ head: [line('Authentication-Results', 'spf=none smtp.mailfrom=x.test;dmarc=none header.from=northwind.test;compauth=fail reason=001'), line('Authentication-Results', own)], from: OTTO, by: 'microsoft' })).toBe('not_proven')
  // with a name before it, it is not the word of Microsoft
  expect(senderOf({ head: said(`mx.sender.test; ${own}`), from: OTTO, by: 'microsoft' })).toBe('not_proven')
})

test('a service that takes the mails in before is asked when the connection names it', () => {
  const head = [
    line('Authentication-Results', 'spf=fail smtp.mailfrom=northwind.test; dkim=fail header.d=northwind.test;dmarc=fail action=oreject header.from=northwind.test;compauth=none reason=905'),
    line('Authentication-Results', 'MX1.gate.test 1; spf=pass smtp.mailfrom=northwind.test; dmarc=pass (p=reject dis=none) header.from=northwind.test'),
  ]
  const taken = { head, from: OTTO, by: 'microsoft' } as const
  expect([senderOf(taken), senderOf({ ...taken, before: 'mx1.gate.test' }), senderOf({ ...taken, before: 'mx2.gate.test' })]).toEqual(['not_proven', 'proven', 'not_proven'])
  const bad = [line('Authentication-Results', 'mx1.gate.test; dmarc=fail (p=quarantine dis=none) header.from=northwind.test')]
  expect(senderOf({ ...taken, head: bad, before: 'mx1.gate.test' })).toBe('failed')
})

test('the domain may be one above it, and one below says nothing; letters of other languages are the same domain in both ways of writing', () => {
  const by = (from: string, signed: string) => senderOf({ head: [line('Authentication-Results', `mx.google.com; dkim=pass header.i=@${signed}`)], from, by: 'google' })
  expect(by('otto@shop.northwind.test', 'northwind.test')).toBe('proven')
  expect(by('otto@northwind.test', 'mail.northwind.test')).toBe('not_proven')
  expect(by('otto@my-northwind.test', 'northwind.test')).toBe('not_proven')
  expect(by('otto@northwind.test', 'test')).toBe('not_proven')
  expect(by('otto@müller.test', 'xn--mller-kva.test')).toBe('proven')
  // the same picture with a Cyrillic letter is another domain
  expect(by('otto@nоrthwind.test', 'northwind.test')).toBe('not_proven')
  expect(by('OTTO@Northwind.Test', 'NORTHWIND.TEST')).toBe('proven')
})

test('what nobody has taken in has no word about its sender; two senders, or none, are not proven', () => {
  expect([senderOf({ head: null, from: OTTO, by: 'microsoft' }), senderOf({ head: [], from: OTTO, by: 'google' })]).toEqual([null, null])
  const good = 'mx.google.com; dmarc=pass header.from=northwind.test'
  expect(senderOf({ head: said(good, [line('From', 'boss@acme.test')]), from: OTTO, by: 'google' })).toBe('not_proven')
  expect(senderOf({ head: said(good), from: '', by: 'google' })).toBe('not_proven')
  expect(senderOf({ head: said(good), from: 'northwind.test', by: 'google' })).toBe('not_proven')
})

test('a very long or broken word is read in time, and proves nothing', () => {
  const began = performance.now()
  for (const value of ['('.repeat(1e6), `mx.google.com; ${'dkim='.repeat(2e5)}`, `mx.google.com; ${' '.repeat(1e6)}dmarc=pass`, `"${'\\'.repeat(1e6)}`, 'dmarc=x ( '.repeat(1e5)]) expect(senderOf({ head: said(value), from: OTTO, by: 'google' })).toBe('not_proven')
  expect(performance.now() - began).toBeLessThan(1_000)
})
