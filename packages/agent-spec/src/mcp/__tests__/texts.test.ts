/** Texts and prompts of an MCP server: their addresses, what pins a prompt, and where values go. */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { addressFields, addressProblem, addressWith, askedWith, MAX_PROMPT_BYTES, promptDigest, promptParts, promptText, readPrompt, readResource, toolEffect, type PinnedPrompt } from '../index.ts'

describe('the address of a text', () => {
  test('takes a value and never lets it change the address', () => {
    expect(addressWith('invoices://{id}', { id: 'RE/2026 #7' })).toBe('invoices://RE%2F2026%20%237')
    expect(addressWith('invoices://{id}', { id: '../../other?x=1' })).toBe('invoices://..%2F..%2Fother%3Fx%3D1')
    expect(addressWith('a://{x}{x}', { x: 1 })).toBe('a://11')
  })

  test('knows the forms of RFC 6570 that servers use', () => {
    const values = { path: 'a b/c', x: '1', y: '2 3', none: null }
    for (const [form, address] of [
      ['file:///{+path}', 'file:///a%20b/c'],
      ['file://{/x,y}', 'file:///1/2%203'],
      ['s://find{?x,y,none}', 's://find?x=1&y=2%203'],
      ['s://find?a=0{&x}', 's://find?a=0&x=1'],
      ['s://a{#path}', 's://a#a%20b/c'],
      ['s://a{.x,y}', 's://a.1.2%203'],
      ['s://a{;x,none}', 's://a;x=1'],
      ['s://a{?none}', 's://a'],
    ] as const) expect(addressWith(form, values)).toBe(address)
    expect(addressFields('s://{a}/{+b}{?c,a}')).toEqual(['a', 'b', 'c'])
  })

  test('has to be one', () => {
    expect(addressProblem('docs://handbook/returns')).toBeNull()
    for (const wrong of ['handbook/returns', 'docs://a b', 'docs://{', 'docs://{a b}', 'docs://{a:3}', 'docs://{a*}', 'docs://${input.id}', 'docs://{}', `docs://${'x'.repeat(1_000)}`]) expect(addressProblem(wrong)).toBeString()
  })

  test('comes from the list of the server, or its form does', () => {
    expect(readResource({ uri: 'price://2026', name: 'prices', title: 'Price list 2026', mimeType: 'text/plain', size: 41_000 })).toEqual({ address: 'price://2026', fields: [], name: 'prices', title: 'Price list 2026', description: null, mediaType: 'text/plain', size: 41_000, problem: null })
    expect(readResource({ uriTemplate: 'invoices://{id}', name: 'invoice' })).toMatchObject({ address: 'invoices://{id}', fields: ['id'], problem: null })
    expect(readResource({ uri: 'x://{id}', name: 'odd' })!.problem).toContain('braces')
    expect(readResource({ uriTemplate: 'x://{id*}', name: 'odd' })).toMatchObject({ fields: [], problem: expect.any(String) })
    for (const none of [null, {}, { uri: '' }, { uri: 7 }, 'x://y']) expect(readResource(none)).toBeNull()
  })
})

const PROMPT = { name: 'complaint', description: 'How to word a complaint', arguments: [{ name: 'customer', required: true }, { name: 'tone', description: 'formal or not' }] }
const answer = (text: string, role = 'user') => ({ messages: [{ role, content: { type: 'text', text } }] })

describe('a prompt', () => {
  const pinned = (more: Partial<PinnedPrompt> = {}): PinnedPrompt => ({ ...readPrompt(PROMPT)!, fixed: { tone: 'formal' }, parts: [{ role: 'user', text: 'Write to {{customer}}.' }], ...more })

  test('has a digest over everything that the model could read of it, which every language can make', async () => {
    const text = '{"arguments":[{"description":null,"name":"customer","required":true},{"description":"formal or not","name":"tone","required":false}],"description":"How to word a complaint","fixed":{"tone":"formal"},"messages":[{"role":"user","text":"Write to {{customer}}."}],"name":"complaint"}'
    expect(await promptDigest(pinned())).toBe(`sha256:${createHash('sha256').update(text).digest('hex')}`)
    const changes = [{ name: 'Complaint' }, { description: null }, { values: [] }, { fixed: {} }, { fixed: { tone: 'warm' } }, { parts: [{ role: 'user', text: 'Write to {{customer}}!' }] }, { parts: [{ role: 'assistant', text: 'Write to {{customer}}.' }] }] as Array<Partial<PinnedPrompt>>
    const digests = await Promise.all([pinned(), ...changes.map(pinned)].map(promptDigest))
    expect(new Set(digests).size).toBe(digests.length)
  })

  test('is asked for with signs in place of the values, which the server never sees', () => {
    expect(askedWith({ tone: 'formal' }, ['customer'])).toEqual({ tone: 'formal', customer: '{{customer}}' })
    const { parts } = promptParts(answer('Write to {{customer}} in a {{tone}} way.'), ['customer'])
    expect(promptText(parts!, { customer: 'Ada {{tone}}', tone: 'cold' })).toBe('Write to Ada {{tone}} in a cold way.')
    expect(promptText(parts!, { customer: 'Ada' })).toBe('Write to Ada in a {{tone}} way.')
  })

  test('with several speakers says who says what', () => {
    expect(promptText([{ role: 'user', text: 'Say hello' }, { role: 'assistant', text: 'Hello' }], {})).toBe('Question:\nSay hello\n\nAnswer:\nHello')
    expect(promptText([{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }], {})).toBe('a\n\nb')
  })

  test('that nobody can pin is refused in words', () => {
    const problem = (result: Parameters<typeof promptParts>[0], open: string[] = []) => promptParts(result, open).problem
    expect(problem(answer('WRITE TO {{CUSTOMER}}'), ['customer'])).toContain('fixed value')
    expect(problem({ messages: [{ role: 'user', content: { type: 'image', data: '', mimeType: 'image/png' } }] })).toContain('something else than text')
    expect(problem({ messages: [{ role: 'system', content: { type: 'text', text: 'x' } }] })).toContain('unknown kind')
    expect(problem({ messages: [] })).toContain('no text')
    expect(problem({})).toContain('no text')
    expect(problem(answer('x'.repeat(MAX_PROMPT_BYTES)))).toContain('64 KB')
    expect(problem({ messages: [{ role: 'user', content: { type: 'resource', resource: { uri: 'a://b', text: 'inside' } } }] })).toBeNull()
  })
})

describe('what a tool does', () => {
  const effect = (name: string, hints = {}, properties = {}) => toolEffect({ name, hints, inputSchema: { type: 'object', properties } })
  test('is said by its server, and by a form that takes a program', () => {
    expect(effect('find_part', { readOnlyHint: true }, { query: { type: 'string' } })).toBe('reads')
    expect(effect('order_part')).toBe('changes')
    expect(effect('order_part', { destructiveHint: false })).toBe('changes')
    expect(effect('close_case', { destructiveHint: true })).toBe('final')
    expect(effect('delete_order')).toBe('final')
    expect(effect('deleteOrder')).toBe('final')
    expect(effect('undelete_order')).toBe('changes')
    // it may say that it only reads. Nobody can know that
    expect(effect('run_query', { readOnlyHint: true }, { query: { type: 'string' } })).toBe('wide')
    expect(effect('db', { readOnlyHint: true }, { sql: { type: 'string' } })).toBe('wide')
    expect(effect('set_unit', {}, { code: { type: 'string', enum: ['kg', 'g'] } })).toBe('changes')
  })
})
