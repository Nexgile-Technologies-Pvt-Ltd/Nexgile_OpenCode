/** An address as it comes out of a sentence, a chat or a mail program (pasted-address.ts). */
import { describe, expect, test } from 'bun:test'
import { pastedEmail, pastedWebAddress } from '../pasted-address'

describe('the address of a page or a server', () => {
  const ADDRESS = 'https://tools.shop.test/mcp?team=1'
  for (const text of [ADDRESS, ` ${ADDRESS} `, `<${ADDRESS}>`, `(${ADDRESS})`, `(${ADDRESS}).`, `"${ADDRESS}",`, `“${ADDRESS}”`, `${ADDRESS}.`, `${ADDRESS}…`, `[the server](${ADDRESS})`, `\`${ADDRESS}\``, `**${ADDRESS}**`])
    test(text, () => expect(pastedWebAddress(text)).toBe(ADDRESS))

  for (const text of ['https://wiki.shop.test/Order_(shop)', 'https://shop.test/a/', 'https://[::1]:8080', 'wss://shop.test', 'https://shop.test/{id}', 'https://shop.test/%7Bid%7D', 'shop.test/mcp', 'see https://shop.test.', 'https://a.test https://b.test', '(', '', ' ', 'sftp.shop.test.'])
    test(`is kept: ${text}`, () => expect(pastedWebAddress(text)).toBe(text))

  test('out of the settings that the maker of a server gives', () => {
    expect(pastedWebAddress('{ "mcpServers": { "parts": { "type": "http", "url": "https://tools.shop.test/mcp?team=1" } } }')).toBe(ADDRESS)
    expect(pastedWebAddress('"parts": { "command": "npx", "args": ["-y", "mcp-remote", "https://tools.shop.test/mcp?team=1"] }')).toBe(ADDRESS)
    for (const two of ['{ "a": "https://a.test", "b": "https://b.test" }', '{ "command": "npx" }']) expect(pastedWebAddress(two)).toBe(two)
  })

  test('a long text takes no time', () => {
    const from = performance.now()
    for (const text of [`https://a.test/${')'.repeat(2_000)}`, `https://a.test/${'.'.repeat(200_000)}`, '<'.repeat(200_000), `[${'a'.repeat(200_000)}`]) pastedWebAddress(text)
    for (const text of ['<'.repeat(100_000), 'a@'.repeat(50_000), `<${'a'.repeat(100_000)}@`]) pastedEmail(text)
    expect(performance.now() - from).toBeLessThan(500)
  })
})

describe('the address of a person', () => {
  const ADDRESS = 'lena@shop.test'
  for (const text of [ADDRESS, `Lena Fischer <${ADDRESS}>`, `"Fischer, Lena" <${ADDRESS}>;`, `Fischer, Lena <mailto:${ADDRESS}>`, `"${ADDRESS}" <${ADDRESS}>`, `<${ADDRESS}>`, `mailto:${ADDRESS}`, `${ADDRESS};`, `${ADDRESS}.`, `(${ADDRESS})`, ` ${ADDRESS}`])
    test(text, () => expect(pastedEmail(text)).toBe(ADDRESS))

  for (const text of ['a@shop.test, b@shop.test', 'a@shop.test, B <b@shop.test>', 'A <a@shop.test>; B <b@shop.test>', 'a@shop.test, B <b@shop.test>, c@shop.test', 'Lena', 'lena at shop.test', '', '@'])
    test(`is kept: ${text}`, () => expect(pastedEmail(text)).toBe(text))
})
