/**
 * What a PDF of a filled template looks like (FIL-4), with the LibreOffice of this machine where there is one: the same page as if somebody had typed the
 * values into the letter by hand. Both are printed and drawn, and their dots are compared.
 */
import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { readTemplate } from '@nexgile/agent-spec/file-templates'
import type { ExprType } from '@nexgile/agent-spec/expr'
import { OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { heading, p, row, run, section, table, wordFile } from '@nexgile/file-readers/testing/word-file'
import { drawPage, pagesOf } from '../../../recognition/draw.ts'
import { createPrinter } from '../printer.ts'

const text: ExprType = { kind: 'text' }
const lines = Array.from({ length: 14 }, (_, at) => ({ part: `P-${100 + at}`, name: at % 3 === 0 ? 'Seal ring 40 mm, black, for the pumps of the second hall' : 'Impeller', missing: `${at + 1}` }))
const data = { order: 'O-4711', supplier: { name: 'Nordwind Parts Ltd', city: '20095 Hamburg' }, contact: 'Ms Jansen', lines }
const list: ExprType = { kind: 'list', of: { kind: 'object', fields: { part: { type: text }, name: { type: text }, missing: { type: text } } } }
const type: ExprType = { kind: 'object', fields: { order: { type: text }, supplier: { type: { kind: 'object', fields: { name: { type: text }, city: { type: text } } } }, contact: { type: text }, lines: { type: list } } }

/** The same letter with places in it, or with the values. */
const letter = (order: string, name: string, city: string, contact: string, rows: string[][]) =>
  wordFile({
    body: [
      p(name), p(city), heading(`Claim for order ${order}`),
      p(run('Dear ') + run(contact, '<w:b/>') + run(`, we received your delivery for the order ${order} and counted it on the same day. These parts did not come as they were ordered, and we ask you to send them within ten working days.`)),
      table([row(['Part', 'Name', 'Missing']), ...rows]), p('Yours sincerely'),
      section('<w:headerReference w:type="default" r:id="header1"/><w:pgSz w:w="11906" w:h="16838"/>'),
    ].join(''),
    parts: { header1: p(run(`Acme Pumps, ${order}`, '<w:color w:val="2563EB"/>')) },
  })

/** Of all dots, how many are not the same. */
async function differs(one: Uint8Array, other: Uint8Array): Promise<number> {
  expect(await pagesOf('pdf', one)).toBe(await pagesOf('pdf', other))
  const [a, b] = [await drawPage('pdf', one, 1), await drawPage('pdf', other, 1)]
  expect([a.width, a.height]).toEqual([b.width, b.height])
  let count = 0
  for (let at = 0; at < a.data.length; at++) if (Math.abs(a.data[at]! - b.data[at]!) > 32) count++
  return count / a.data.length
}

describe.skipIf(Bun.which(OFFICE_COMMAND) === null)('a page', () => {
  const printer = createPrinter(null)
  const print = async (bytes: Uint8Array): Promise<Uint8Array> => {
    const printed = await printer.print(TYPES.docx, bytes)
    if (!printed.ok) throw new Error(printed.why)
    return printed.pdf
  }

  test('of a filled template looks as the one that somebody typed, to one dot in a hundred', async () => {
    const template = letter('{{order}}', '{{supplier.name}}', '{{supplier.city}}', '{{contact}}', [['{{#lines}}{{part}}', '{{name}}', '{{missing}}{{/lines}}']])
    const filled = readTemplate('docx', template).fill(data, type, { timeZone: 'Europe/Berlin' })
    if (!filled.ok) throw new Error(filled.message)
    const typed = letter(data.order, data.supplier.name, data.supplier.city, data.contact, lines.map(({ part, name, missing }) => [part, name, missing]))
    const [one, other] = await Promise.all([print(filled.bytes), print(typed)])
    const share = await differs(one, other)
    console.log(`the filled letter and the typed one: ${(share * 100).toFixed(3)} % of the dots differ`)
    expect(share).toBeLessThan(0.01)
    // it is no comparison of empty pages: another letter is another page
    expect(await differs(await print(letter('X', 'Y', 'Z', 'W', [])), other)).toBeGreaterThan(0.01)
  }, 60_000)
})
