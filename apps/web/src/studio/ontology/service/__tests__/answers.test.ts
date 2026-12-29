/** What the worker of "Take in a service" says (CNX-12): the same entries as the command, and no secret of a pasted command. */
import { describe, expect, test } from 'bun:test'
import { draftFromOpenApi, serviceIn } from '@nexgile/agent-ontology/from-openapi'
import { answer, type ServiceDrafted, type ServiceRead } from '../answers'
import { COMMAND, filesOf, SHOP } from './made-up'

const READ_AT = '2026-12-28T10:00:00.000Z'

describe('reading', () => {
  test('a file says its operations, and the map names it after the file', async () => {
    const read = await answer(filesOf('My shop.json', SHOP), { do: 'read' }) as ServiceRead
    expect(read).toMatchObject({ ok: true, do: 'read', ref: 'My shop', clean: null, service: { title: 'Shop', form: 'openapi', version: '3.1.0' } })
    expect(read.operations.map(({ place, becomes }) => `${place} ${becomes}`)).toEqual(['GET /orders read', 'POST /orders action', 'GET /orders/{orderId} read'])
  })

  test('pasted commands are named after their host, and come back without their key', async () => {
    const read = await answer(filesOf('', COMMAND), { do: 'read' }) as ServiceRead
    expect(read).toMatchObject({ ref: 'shop.acme.test', service: { form: 'curl', taken: [{ name: 'X-Api-Key' }] } })
    expect(read.clean).toContain('curl')
    expect(JSON.stringify(read)).not.toContain('made-up-key')
  })

  test.each([
    ['', 'empty'], ['{', 'not_readable'], ['hello', 'not_openapi'], ['curl', 'not_openapi'], ['{"openapi":"3.1.0","paths":{}}', 'nothing_there'],
  ])('%j is refused as %s', async (text, code) => {
    expect(await answer(filesOf('a.json', text), { do: 'read' })).toMatchObject({ ok: false, code })
  })

  test('a picture is no text, and UTF-16 is', async () => {
    expect(await answer(new Map([['a.json', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13])]]), { do: 'read' })).toMatchObject({ ok: false, code: 'no_text' })
    const utf16 = new Uint8Array(Buffer.from(`\uFEFF${SHOP}`, 'utf16le'))
    expect(await answer(new Map([['a.json', utf16]]), { do: 'read' })).toMatchObject({ ok: true, service: { title: 'Shop' } })
    expect(await answer(new Map(), { do: 'read' })).toMatchObject({ ok: false, code: 'empty' })
  })

  test('an address with a key is found here', async () => {
    expect(await answer(new Map(), { do: 'address', address: 'https://shop.acme.test/openapi.json?api_key=abcdefghijklmnop' })).toEqual({ ok: true, do: 'address', holdsKey: true })
    expect(await answer(new Map(), { do: 'address', address: 'https://shop.acme.test/openapi.json?version=3' })).toEqual({ ok: true, do: 'address', holdsKey: false })
  })
})

describe('drafting', () => {
  test.each([['a file', SHOP], ['a command', COMMAND]])('%s gives the entries of the command, byte for byte', async (_, text) => {
    const service = serviceIn(text)
    if (!service.ok) throw new Error(service.message)
    const choose = service.operations.map(({ place }) => place)
    const question = { ref: 'shop', connection: 'shop', readAt: READ_AT, choose }
    const page = await answer(filesOf('shop.json', text), { do: 'draft', ...question }) as ServiceDrafted
    const command = await draftFromOpenApi({ text, ...question })
    if (!command.ok) throw new Error(command.message)
    expect(page.finds.length).toBeGreaterThan(0)
    expect(JSON.stringify(page.finds)).toBe(JSON.stringify(command.finds))
    expect(page.counts).toEqual(command.counts)
  })

  test('a call with a file is possible only when the page takes files, in the list and in the drafts', async () => {
    const text = 'curl https://shop.acme.test/files -F folder=Letters -F file=@letter.pdf'
    const draft = { do: 'draft', ref: 'shop', connection: 'shop', readAt: READ_AT, choose: ['POST /files'] } as const
    const before = await answer(filesOf('', text), { do: 'read' }) as ServiceRead
    expect(before.operations).toMatchObject([{ place: 'POST /files', cannot: { code: 'body_not_json' } }])
    expect(await answer(filesOf('', text), draft)).toMatchObject({ ok: true, finds: [], leftOut: [{ place: 'POST /files' }] })
    const now = await answer(filesOf('', text), { do: 'read', files: true }) as ServiceRead
    expect(now.operations).toMatchObject([{ place: 'POST /files', cannot: null }])
    expect(await answer(filesOf('', text), { ...draft, files: true })).toMatchObject({ ok: true, finds: [{ content: { call: { as: 'multipart' } } }], leftOut: [] })
  })

  test('nothing of a key is in an entry', async () => {
    const drafts = await answer(filesOf('', COMMAND), { do: 'draft', ref: 'shop', connection: 'shop', readAt: READ_AT, choose: ['GET /orders/{orderId}'] })
    expect(drafts).toMatchObject({ ok: true, counts: { chosen: 1, reads: 1 } })
    expect(JSON.stringify(drafts)).not.toContain('made-up-key')
  })
})
