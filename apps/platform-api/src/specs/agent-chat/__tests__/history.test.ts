/** AGT-5: the pure parts of a chat's Markdown download: an answer's citations as links. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatCitation } from '@nexgile/platform-client'
import { linkedAnswerText } from '../history.ts'

const place = { publicUrl: 'https://app.example.test', orgSlug: 'acme', projectKey: 'SHOP', projectName: 'Shop' }
const code: AgentChatCitation = { kind: 'code', marker: '[[code:acme/shop/src/pay.ts:12]]', repository: 'acme/shop', path: 'src/pay.ts', line: 12, url: 'https://github.com/acme/shop/blob/main/src/pay.ts#L12' }
const LINK = '[acme/shop/src/pay.ts:12](<https://github.com/acme/shop/blob/main/src/pay.ts#L12>)'

describe('linkedAnswerText', () => {
  test('each marker becomes a link; one written as code loses its backticks, so that it is a link and not its source', () => {
    expect(linkedAnswerText(`Paid at ${code.marker}.`, [code], place)).toBe(`Paid at ${LINK}.`)
    expect(linkedAnswerText(`- \`${code.marker}\` calls \`pay()\`, see ${code.marker}`, [code], place)).toBe(`- ${LINK} calls \`pay()\`, see ${LINK}`)
  })
})
