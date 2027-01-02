import { expect, test } from 'bun:test'
import { addressesAt, addressesInText, addressIn, companyOf, partyOf, ReadAddresses, togetherIn } from '../index.ts'

test('a value is an address with or without a name before it, and a sentence with one in it is none', () => {
  const said: Array<[string, string | null]> = [
    ['mara@acme.test', 'mara@acme.test'], [' Mara.Hill@ACME.test ', 'mara.hill@acme.test'], ['Mara Hill <mara@acme.test>', 'mara@acme.test'], ['"Hill, Mara" <mara@acme.test>', 'mara@acme.test'],
    ["o'neil@acme.test", "o'neil@acme.test"], ['jörg@müller.test', 'jörg@müller.test'], ['mara+lamps@mail.acme.co.uk', 'mara+lamps@mail.acme.co.uk'],
    ['mara@acme', null], ['mara', null], ['@acme.test', null], ['Write to mara@acme.test', null], ['mara@@acme.test', null], ['mara@acme.test.', null], ['[[email:1]]', null], ['https://acme.test/@mara', null], ['', null], [`${'a'.repeat(700)}@acme.test`, null],
  ]
  for (const [value, is] of said) expect([value, addressIn(value)]).toEqual([value, is])
})

test('every value of an input that is an address is found with its place, also several in one text', () => {
  expect(addressesAt({ to: ['mara@acme.test', 'Bo <BO@other.test>'], subject: 'For mara@acme.test', more: { watchers: 'a@acme.test; b@acme.test,' }, text: 'a@acme.test, or somebody else', size: 3, none: null })).toEqual([
    { path: '/to/0', written: 'mara@acme.test', address: 'mara@acme.test' },
    { path: '/to/1', written: 'Bo <BO@other.test>', address: 'bo@other.test' },
    { path: '/more/watchers', written: 'a@acme.test', address: 'a@acme.test' },
    { path: '/more/watchers', written: 'b@acme.test', address: 'b@acme.test' },
  ])
  expect(addressesAt(null)).toEqual([])
  expect(addressesAt({ to: Array.from({ length: 5_000 }, (_, at) => `a${at}@acme.test`) })).toHaveLength(1_000)
})

test('everybody at one company is one party, and each address of free mail is one of its own', () => {
  for (const [domain, company] of [['acme.test', 'acme.test'], ['mail.eu.acme.test', 'acme.test'], ['acme.co.uk', 'acme.co.uk'], ['shop.acme.co.uk', 'acme.co.uk'], ['acme.com.br', 'acme.com.br'], ['a.co.de', 'a.co.de'], ['me.acme.fr', 'acme.fr']] as const) expect([domain, companyOf(domain)]).toEqual([domain, company])
  expect(['anna@acme.test', 'bo@eu.acme.test', 'mara@gmail.com', 'bo@gmail.com', 'x@web.de'].map(partyOf)).toEqual(['acme.test', 'acme.test', 'mara@gmail.com', 'bo@gmail.com', 'x@web.de'])
})

test('whoever stands in one mail or one event sees the others, and whoever stands in a list of customers does not', () => {
  const mail = { from: 'Mara <mara@acme.test>', to: ['bo@other.test'], cc: 'x@third.test; y@third.test', bcc: ['secret@hidden.test'], text: 'write to z@fourth.test' }
  expect(togetherIn({ mails: [mail, { from: 'a@one.test', to: ['us@here.test'] }] })).toEqual([['mara@acme.test', 'bo@other.test', 'x@third.test', 'y@third.test'], ['a@one.test', 'us@here.test']])
  expect(togetherIn({ toRecipients: [{ emailAddress: { name: 'Bo', address: 'bo@other.test' } }], sender: { emailAddress: { address: 'mara@acme.test' } } })).toEqual([['bo@other.test', 'mara@acme.test']])
  expect(togetherIn([{ name: 'Mara', email: 'mara@acme.test' }, { name: 'Bo', email: 'bo@other.test' }])).toEqual([])
  expect(togetherIn({ contacts: ['mara@acme.test', 'bo@other.test'] })).toEqual([])
})

const read = (...texts: string[]) => new ReadAddresses('You answer the mails of the lamp shop. Copies go to archive@lamps.test.', texts)

test('an address that was read is known, however the text writes it', () => {
  const ways = [
    'Mara Hill, mara.hill@acme.test', 'MARA.HILL@ACME.TEST', '{"from":"Mara Hill <mara.hill@acme.test>","text":"Hello"}', '{"text":"Yours\\nmara.hill@acme.test\\n"}', '<a href="mailto:mara.hill@acme.test?subject=Lamps">write</a>',
    '<a href="mailto:mara.hill%40acme.test">', '"\\u003cmara.hill@acme.test\\u003e"', '**mara.hill@acme.test**', '_mara.hill@acme.test_', 'Write to mara.hill@acme.test.', "'mara.hill@acme.test'", '(mara.hill@acme.test)', 'mara.hill (at) acme.test', 'mara.hill[at]acme[dot]test', 'mara.hill (ät) acme (Punkt) test', 'mara.hill @ acme.test',
    'It is mara dot hill at acme dot test', 'mara Punkt h i l l at acme Punkt test', 'to=mara.hill@acme.test&x=1', 'mara.hill@acme.test,bo@acme.test', 'mara.hill@acme.test;', '..mara.hill@acme.test',
  ]
  for (const text of ways) expect([text, read(text).has('mara.hill@acme.test')]).toEqual([text, true])
  expect(read().has('archive@lamps.test')).toBeTrue()
})

test('an address that only looks like one that was read is not known', () => {
  const texts = ['mara.hill@acme.test', 'Mara works at acme.test', 'x.mara@hill.test', 'mara_hill@acme.test', 'mara.hill@acme.test.example', 'bo@acme-lamps.test']
  for (const address of ['mara.hil@acme.test', 'hill@acme.test', 'mara.hill@acme.te', 'mara@hill.test', 'hill@acme.test', 'mara.hill@acme.com', 'bo@acme.test', 'mara@acme.test', 'o@acme-lamps.test']) expect([address, read(...texts).has(address)]).toEqual([address, false])
})

test('the nearest ones that were read are named, the most alike first', () => {
  const known = read('mara.hill@acme.test and m.hall@acme.test, sales@acme.test, mara.hill@other.test', 'someone@else.test')
  expect(known.near('mara.hil@acme.test')).toEqual(['mara.hill@acme.test'])
  expect(known.near('mara.hill@third.test')).toEqual(['mara.hill@acme.test', 'mara.hill@other.test'])
  expect(known.near('mara.hill@acme.example')[0]).toBe('mara.hill@acme.test')
  expect(known.near('mhill@acme.test')).toEqual(['mara.hill@acme.test'])
  expect(known.near('nobody@nowhere.test')).toEqual([])
  expect(read().near('mara@acme.test')).toEqual([])
})

test('the instructions can say how the addresses of a domain are made, and a full address in them says it of itself alone', () => {
  const by = (instructions: string, address = 'mara.hill@lamps.test') => new ReadAddresses(instructions, []).isMadeByRule(address)
  for (const rule of ['Our addresses end in @lamps.test.', 'first.last@lamps.test', 'firstname.lastname@lamps.test', 'vorname.nachname@lamps.test', '<first name>.<last name>@lamps.test', '{name}@lamps.test', 'Write to name@lamps.test']) expect([rule, by(rule)]).toEqual([rule, true])
  for (const none of ['Copies go to archive@lamps.test.', 'Our shop is lamps.test.', '@lamps.testing', '@other.test', '']) expect([none, by(none)]).toEqual([none, false])
})

test('a long text is looked through in a moment', () => {
  const long = `${'mara dot at a.b.c - _ h i l l '.repeat(20_000)} x@y`
  const began = performance.now()
  const known = read(long, long)
  expect(known.has('nobody@nowhere.test')).toBeFalse()
  known.near('nobody@nowhere.test')
  expect(performance.now() - began).toBeLessThan(2_000)
})

test('a word without an end, such as a picture that stands in the text as letters, is over in a moment', () => {
  const word = 'a'.repeat(100_000)
  const began = performance.now()
  expect(addressesInText(`${word} anna@hill.test ${word}@hill.test`)).toEqual(['anna@hill.test'])
  expect(performance.now() - began).toBeLessThan(1_000)
})
