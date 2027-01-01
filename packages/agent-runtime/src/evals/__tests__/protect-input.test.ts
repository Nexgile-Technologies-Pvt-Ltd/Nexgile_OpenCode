/** What somebody outside has done before a test begins (STP-1): out of the list `protect`, with keys that come out of their names. */
import { describe, expect, test } from 'bun:test'
import type { ProtectInTest } from '@nexgile/agent-spec/schema'
import { asText, checkText, collected, type KeyRing, madeUpRing, once, openFile, openValue, readSignedText, textOfFields, utf8 } from '@nexgile/protect'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { protectInput } from '../protect-input.ts'
import type { GivenFile } from '../types.ts'

const NOW = new Date('2027-02-01T09:00:00Z')
const made = async (input: Json, protect: ProtectInTest[], files: Record<string, GivenFile> = {}) => {
  const done = await protectInput({ input, protect }, new Map(Object.entries(files)), NOW)
  return { input: done.test.input as JsonObject, files: done.files }
}
const opened = async (text: unknown, key: string, way: 'aes-256-gcm' | 'rsa-oaep-256' | 'openpgp', more: { boundTo?: string; layout?: Parameters<typeof openValue>[1]['layout']; signer?: KeyRing } = {}) =>
  asText((await openValue(String(text), { way, rings: [await madeUpRing(key, way)], layout: more.layout ?? null, boundTo: more.boundTo ?? null, signer: more.signer ?? null, now: NOW })).clear)
const openedFile = async ({ bytes }: GivenFile, key: string, way: 'aes-256-gcm' | 'openpgp', more: { boundTo?: string; layout?: Parameters<typeof openValue>[1]['layout'] } = {}) => {
  const file = { size: bytes!.length, read: (from: number, to: number) => once(bytes!.subarray(from, to)) }
  return asText((await collected(openFile(file, { way, rings: [await madeUpRing(key, way)], layout: more.layout ?? null, boundTo: more.boundTo ?? null, signer: null, now: NOW }, () => {})))!)
}

describe('a value of the input', () => {
  test('a test without the list stays as it is', async () => {
    const [test, files] = [{ input: { a: 1 } }, new Map<string, GivenFile>()]
    expect(await protectInput(test, files, NOW)).toEqual({ test, files })
  })
  test('is encrypted where it stands, with everything around it as it was', async () => {
    const { input } = await made({ month: '2027-01', letter: { text: 'Hello', to: 'Jo' } }, [{ at: 'letter.text', do: 'encrypt', way: 'aes-256-gcm', key: 'a-box', bound_to: 'letter 7' }])
    expect(input).toEqual({ month: '2027-01', letter: { text: expect.any(String), to: 'Jo' } })
    const { text } = input.letter as JsonObject
    expect(await opened(text, 'a-box', 'aes-256-gcm', { boundTo: 'letter 7' })).toBe('Hello')
    await expect(opened(text, 'a-box', 'aes-256-gcm')).rejects.toMatchObject({ name: 'ProtectProblem' })
    await expect(opened(text, 'other-box', 'aes-256-gcm', { boundTo: 'letter 7' })).rejects.toMatchObject({ name: 'ProtectProblem' })
  })
  test('fields of a list, and nothing for an item that has none', async () => {
    const { input } = await made({ people: [{ n: 1, iban: 'DE89' }, { n: 2 }, { n: 3, iban: null }] }, [{ at: 'people', do: 'encrypt', way: 'rsa-oaep-256', key: 'new-accounts', fields: ['iban'] }])
    const people = input.people as JsonObject[]
    expect(people.map(({ n, iban }) => [n, typeof iban])).toEqual([[1, 'string'], [2, 'undefined'], [3, 'object']])
    expect(await opened(people[0]!.iban, 'new-accounts', 'rsa-oaep-256')).toBe('DE89')
  })
  test('one after the other: what is signed second is signed as it stands then', async () => {
    const { input } = await made({ people: [{ n: '1', iban: 'DE89' }] }, [
      { at: 'people', do: 'encrypt', way: 'rsa-oaep-256', key: 'new-accounts', fields: ['iban'] }, { at: 'people', do: 'sign', way: 'ed25519', key: 'portal', fields: ['n', 'iban'] },
    ])
    const [one] = input.people as JsonObject[]
    const by = { way: 'ed25519', rings: [await madeUpRing('portal', 'ed25519')], as: 'base64', now: NOW } as const
    expect(await checkText(once(utf8(textOfFields(one!, ['n', 'iban']))), String(one!.signature), by)).toMatchObject({ valid: true })
    expect(await checkText(once(utf8(textOfFields({ ...one, iban: 'DE89' }, ['n', 'iban']))), String(one!.signature), by)).toMatchObject({ valid: false })
  })
  test('a single object gets its signature too, and a signature beside a text goes where nothing stood before', async () => {
    const { input } = await made({ order: { n: 7 }, note: 'Two lamps' }, [
      { at: 'order', do: 'sign', way: 'hmac-sha256', key: 'shared', fields: ['n'] }, { at: 'sent.signature', do: 'sign', of: 'note', way: 'hmac-sha256', key: 'shared', layout: { as: 'hex' } },
    ])
    expect(input).toEqual({ order: { n: 7, signature: expect.any(String) }, note: 'Two lamps', sent: { signature: expect.stringMatching(/^[0-9a-f]{64}$/) } })
  })
  test('a letter with its signature inside', async () => {
    const { input } = await made({ letter: 'Two lamps' }, [{ at: 'letter', do: 'sign', of: 'letter', way: 'openpgp', key: 'partner' }])
    let isRight = false
    const text = await collected(readSignedText(once(utf8(String(input.letter))), { rings: [await madeUpRing('partner', 'openpgp')], now: NOW }, ({ valid }) => { isRight = valid }))
    expect([asText(text!), isRight]).toEqual(['Two lamps', true])
  })
})

describe('a file of the input', () => {
  const FILES = { 'file-1': { name: 'prices.csv', text: 'Lamp;12\n' }, 'file-2': { name: 'more.csv.pgp', text: 'Bulb;3\n' }, 'file-3': { name: 'prices.sig' } }

  test('is locked under its number, says so in its name, and keeps the text that it had for whoever opens it', async () => {
    const { input, files } = await made({ a: 'file-1' }, [{ at: 'a', do: 'encrypt', way: 'openpgp', key: 'ours', sign_with: 'theirs' }], FILES)
    expect(input).toEqual({ a: 'file-1' })
    expect(files.get('file-1')).toMatchObject({ name: 'prices.csv.pgp', text: 'Lamp;12\n' })
    expect(await openedFile(files.get('file-1')!, 'ours', 'openpgp')).toBe('Lamp;12\n')
    // the files of the test stay as they are: another variant of it begins with them again
    expect(FILES['file-1']).toEqual({ name: 'prices.csv', text: 'Lamp;12\n' })
  })
  test('each of a list, and the ending is not written twice', async () => {
    const { files } = await made({ all: ['file-1', 'file-2'] }, [{ at: 'all', do: 'encrypt', way: 'openpgp', key: 'ours' }], FILES)
    expect(['file-1', 'file-2'].map((id) => files.get(id)!.name)).toEqual(['prices.csv.pgp', 'more.csv.pgp'])
    expect(await openedFile(files.get('file-2')!, 'ours', 'openpgp')).toBe('Bulb;3\n')
  })
  test('in an order of its parts that only a partner writes', async () => {
    const layout = { order: ['tag', 'nonce', 'text'] } as const
    const { files } = await made({ a: 'file-1' }, [{ at: 'a', do: 'encrypt', way: 'aes-256-gcm', key: 'box', layout: { order: [...layout.order] }, bound_to: 'order 7' }], FILES)
    expect(await openedFile(files.get('file-1')!, 'box', 'aes-256-gcm', { boundTo: 'order 7', layout: { as: 'base64', order: layout.order } })).toBe('Lamp;12\n')
  })
  test('its signature, as a text and as a file, over what it is at that moment', async () => {
    const { input, files } = await made({ a: 'file-1', b: 'file-3', text: '-' }, [
      { at: 'text', do: 'sign', of: 'a', way: 'ed25519', key: 'theirs' }, { at: 'a', do: 'encrypt', way: 'openpgp', key: 'ours' }, { at: 'b', do: 'sign', of: 'a', way: 'ed25519', key: 'theirs' },
    ], FILES)
    const by = { way: 'ed25519', rings: [await madeUpRing('theirs', 'ed25519')], as: 'base64', now: NOW } as const
    expect(await checkText(once(utf8('Lamp;12\n')), String(input.text), by)).toMatchObject({ valid: true })
    expect(await checkText(once(files.get('file-1')!.bytes!), asText(files.get('file-3')!.bytes!)!, by)).toMatchObject({ valid: true })
  })
})

describe('what does not work', () => {
  const refused = async (input: Json, one: ProtectInTest, files?: Record<string, GivenFile>) => made(input, [one], files).then(() => 'nothing', (error: Error & { code?: string }) => `${error.code}: ${error.message}`)

  test('says which place it is', async () => {
    expect(await refused({ a: 'x' }, { at: 'b', do: 'encrypt', way: 'openpgp', key: 'ours' })).toBe('bad_test: "protect" of the test names "b", and there is nothing in its input.')
    expect(await refused({ a: 'x' }, { at: 'b', do: 'sign', of: 'c', way: 'openpgp', key: 'ours' })).toBe('bad_test: "protect" of the test names "c", and there is nothing in its input.')
    expect(await refused({ a: [{ n: 1 }] }, { at: 'a', do: 'encrypt', way: 'openpgp', key: 'ours', fields: ['m'] })).toBe('bad_test: "protect" of the test names "a" with the fields "m", and there is nothing in its input.')
    expect(await refused({ a: ['x'] }, { at: 'a', do: 'sign', way: 'openpgp', key: 'ours', fields: ['m'] })).toBe('bad_test: "protect" of the test signs the fields of "a", and there is something without fields.')
  })
  test('and a way that cannot take it says so with the number of the entry', async () => {
    expect(await refused({ a: 'x'.repeat(500) }, { at: 'a', do: 'encrypt', way: 'rsa-oaep-256', key: 'ours', layout: { as: 'base64' } })).toStartWith('bad_test: Entry 1 of "protect" of the test does not work. ')
  })
})
