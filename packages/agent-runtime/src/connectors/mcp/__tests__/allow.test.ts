/** What of a server an administrator has opened (`allow`, CNX-11): the tools, texts and prompts that a package may name. */
import { describe, expect, test } from 'bun:test'
import { McpSettingsSchema, notAllowed } from '../index.ts'

const allow = { tools: ['find_part', 'order_part'], texts: ['shop://prices/2026', 'shop://invoices/{id}', 'shop://a.b/{year}/{month}', 'shop://search{?q,page}'], prompts: ['word_a_complaint'] }
const EACH: Array<Record<string, string>> = [{ tool: 'x' }, { resource: 'x://y' }, { prompt: 'x' }]
const isOpen = (operation: Record<string, string>) => notAllowed({ allow }, operation) === null

test('without a list, everything that a package names is open, as before', () => {
  for (const operation of EACH) expect(notAllowed({}, operation)).toBeNull()
})

test('a list that is left out has nothing in it', () => {
  for (const operation of EACH) expect(notAllowed({ allow: {} }, operation)).toMatch(/^An administrator of the area has not allowed the (tool|text|prompt) "x/)
})

test('a tool and a prompt by their names, letter by letter', () => {
  expect([isOpen({ tool: 'find_part', digest: 'x' }), isOpen({ tool: 'Find_part' }), isOpen({ tool: 'find_part ' }), isOpen({ tool: 'word_a_complaint' }), isOpen({ prompt: 'word_a_complaint' }), isOpen({ prompt: 'find_part' })]).toEqual([true, false, false, false, true, false])
})

describe('a text by its address', () => {
  test.each([
    ['shop://prices/2026', true], ['shop://prices/2027', false], ['shop://prices/2026/x', false],
    ['shop://invoices/{id}', true], ['shop://invoices/{invoice}', true], ['shop://invoices/R-7', true],
    ['shop://invoices/', false], ['shop://invoices/R-7/pages', false], ['shop://invoices/R-7?all=1', false], ['shop://invoices/{+path}', false], ['shop://invoices/{id}{more}', false], ['shop://{what}/{id}', false], ['shop://{+all}', false],
    ['shop://a.b/2026/{month}', true], ['shop://aXb/2026/12', false],
    ['shop://search{?q,page}', true], ['shop://search{?q}', false], ['shop://search?q=1', false],
  ])('%s: %p', (resource, open) => {
    expect(isOpen({ resource })).toBe(open)
  })
})

test('the settings take a list of up to 2,000 names, none twice', () => {
  const taken = (tools: string[]) => McpSettingsSchema.safeParse({ url: 'https://tools.example.com/mcp', sign_in: 'none', allow: { tools } }).success
  const many = (count: number) => Array.from({ length: count }, (_, at) => `tool_${at}`)
  expect([taken(many(2_000)), taken(many(2_001)), taken(['a', 'a']), taken(['']), taken(['x'.repeat(200)]), taken(['x'.repeat(201)])]).toEqual([true, false, false, false, true, false])
})
