/** An agent that may call nothing, and what it would have to call (`../tool-calls.ts`). */
import { expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { checkPackage } from '../index.ts'

const base = example('v1/refund')
const READER = 'agents/letter-reader.yaml'
const reader = new TextDecoder().decode(base.get(READER)).replace('max_tool_calls: 5\n', 'max_tool_calls: 0\n')
const WITHOUT = reader.replace('skills:\n  - refund-letters\n', '').replace(/^tools:\n(?: +- .*\n)+/m, 'tools: []\n')
const said = (text: string, more: Readonly<Record<string, string>> = {}) => {
  const files = new Map([...base, ...Object.entries({ [READER]: text, ...more }).map(([path, content]): [string, Uint8Array] => [path, new TextEncoder().encode(content)])])
  return checkPackage(files).findings.flatMap(({ code, severity, file, message }) => (code === 'NO_TOOL_CALLS' ? [`${severity} ${file} ${/for (.*)\. So/.exec(message)![1]}`] : []))
}

test('is named with its skills and tools, and an agent with nothing to call is not', () => {
  expect(said(reader)).toEqual([`warning ${READER} "refund-letters" and "read:get-invoice"`])
  expect(said(WITHOUT)).toEqual([])
  expect(said(WITHOUT.replace('tools: []\n', 'tools: []\nskills: [refund-letters]\n'))).toEqual([`warning ${READER} "refund-letters"`])
})

test('is right as soon as it may call one, and when nothing is written', () => {
  expect(said(reader.replace('max_tool_calls: 0', 'max_tool_calls: 1'))).toEqual([])
  expect(said(reader.replace('max_tool_calls: 0\n', ''))).toEqual([])
})

test('needs no call for a text that it always reads, and one for the files beside it', () => {
  const always = WITHOUT.replace('tools: []\n', 'tools: []\nalways_read: [our-tone]\n')
  const TONE = { 'skills/our-tone/SKILL.md': '---\nname: our-tone\ndescription: How we write.\n---\n\nBe friendly.\n' }
  expect(said(always, TONE)).toEqual([])
  expect(said(always, { ...TONE, 'skills/our-tone/references/words.md': 'Never write "unfortunately".\n' })).toEqual([`warning ${READER} "our-tone"`])
})
