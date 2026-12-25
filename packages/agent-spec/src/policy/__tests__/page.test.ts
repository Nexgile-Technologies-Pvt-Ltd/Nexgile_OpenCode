/** The examples of docs/agents/policies.md, compared with a package as the check does it. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPackage } from '../../check/index.ts'
import { swap, write } from '../../check/examples/index.ts'
import { changed } from '../../check/__tests__/helpers.ts'

const page = readFileSync(join(import.meta.dir, '../../../../../docs/agents/policies.md'), 'utf8').replaceAll('\r\n', '\n')
/** Fields for every line of the page. */
const FIELDS = swap('ontology/actions/book-refund.yaml', '  required: [invoiceId, amount]\noutput', `    country: { type: string }
    tags: { type: array, items: { type: string } }
    note: { type: string, nullable: true }
  required: [invoiceId, amount, country, tags]
output`)
const said = (policies: string) => checkPackage(changed('refund', write('policies/page.cedar', policies), FIELDS), { cedar }).findings.filter(({ file }) => file.startsWith('policies/'))

test('every policy of the page fits', () => {
  const blocks = [...page.matchAll(/^```cedar\n([\s\S]*?)^```$/gm)].map(([, text]) => text!)
  expect(blocks.join('').match(/^(?:permit|forbid)/gm)?.length).toBeGreaterThanOrEqual(3)
  for (const block of blocks) expect([block, said(block)]).toEqual([block, []])
})

test('every condition in a table of the page fits', () => {
  const conditions = [...page.matchAll(/^\|.*\|$/gm)].flatMap(([row]) => [...row.matchAll(/`((?:principal|action|resource|context)\b[^`]* (?:==|<|in|is|has) ?[^`]+|context[^`]*\))`/g)].map(([, code]) => code!.replace('"…"', '"x"')))
  expect(conditions.length).toBeGreaterThanOrEqual(12)
  for (const condition of conditions) {
    // these are true for some actions only
    if (/^(?:resource|action)/.test(condition)) expect([condition, said(`permit (principal, action, resource) when { ${condition} || true };`).filter(({ message }) => !message.includes('customer_record'))]).toEqual([condition, []])
    else expect([condition, said(`permit (principal, action == Action::"book-refund", resource) when { ${condition} };`)]).toEqual([condition, []])
  }
})

test('the finding of the page is what the check says', () => {
  const [, line, message, fix] = /^policies\/refund\.cedar:4:(\d+) POLICY_DOES_NOT_FIT (.+)\n {4}(.+)$/m.exec(page)!
  const [finding] = said(`// The workflow may book refunds, up to 5,000 euros each.\n@id("refunds-up-to-5000")\npermit (principal == Workflow::"refund", action == Action::"book-refund", resource)\nwhen { context.input.amuont.lessThanOrEqual(decimal("5000.00")) };\n`)
  expect(finding).toMatchObject({ line: 4, column: Number(line), message: message!, fix: fix!.replace('refund.cedar', 'page.cedar') })
})
