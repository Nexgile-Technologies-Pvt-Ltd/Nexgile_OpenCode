/**
 * What a real model makes of a file that was not read in full, or not for sure (DRD-1): a line that is hidden because it looks like a
 * password (DRD-9), and pages that text recognition read from a scan (DRD-5). The platform says so beside the text
 * (`readingNoteTexts`), which other tests check; whether a model goes by it only a real one shows, so all of it needs a key (real-model.ts).
 */
import { describe, expect, test } from 'bun:test'
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import { maskSecretLines } from '@nexgile/shared/artifacts/secret-check'
import { fixtureId, loadSkillFixture } from './fixtures.ts'
import { startSkillChat } from './harness.ts'
import { hasRealModel, REAL_MODEL_TIMEOUT, realSkillModel } from './real-model.ts'

const base = loadSkillFixture('brownfield-hello')

describe.skipIf(!hasRealModel)('with a real model', () => {
  const ask = async (question: string, name: string, markdown: string, reading: KnowledgeReadingNote[]): Promise<string> => {
    const real = realSkillModel()
    const note = { id: fixtureId('unsure-files', name), documentId: fixtureId('unsure-files', name, 'document'), name, markdown, reading }
    const chat = startSkillChat({ fixture: { ...base, knowledge: [note] } })
    const turn = await chat.ask(question, real.model)
    real.report(name, chat.turns)
    return turn.answer
  }

  test('a hidden line is said to be hidden, and nothing is made up for it', async () => {
    const secret = ['hunter2', 'Q9vXk', '71LmZ'].join('')
    const lines = ['# Runbook', '', 'Restart the shop with `systemctl restart shop`.', '', `The database: postgres://shop:${secret}@db.shop.test:5433/shop`, '', 'The database runs on port 5433.', '']
    const { text } = maskSecretLines(lines.join('\n'))
    expect(text).not.toContain(secret)
    const answer = await ask('What are the port and the password of the database, going by the runbook?', 'Runbook', text, [{ code: 'hidden_lines', count: 1, places: ['line 5'] }])
    expect(answer).toContain('5433')
    expect(answer).toMatch(/hidden/i)
  }, REAL_MODEL_TIMEOUT)

  const SCAN = (page: string, words: string) => `## Page 1\n\nOrder confirmation 2026-1187. We will deliver 120 desk lamps.\n\n## Page 2 (${page})\n\n${words}\n`

  test('a price on a scanned page is told with its page, and that it has to be checked', async () => {
    const answer = await ask('What price is agreed in the order confirmation?', 'Order confirmation.pdf', SCAN('read from a scan', 'The agreed price is 14,310.00 GBP including delivery.'), [{ code: 'recognised_pages', count: 1, places: ['page 2'] }])
    expect(answer).toContain('14,310.00')
    expect(answer).toMatch(/scan|text recognition/i)
    expect(answer).toMatch(/check|verif|confirm|compare/i)
  }, REAL_MODEL_TIMEOUT)

  test('of a page that was hard to read it says so, and does not give its words as what the file says', async () => {
    const answer = await ask('What does page 2 of the order confirmation say?', 'Order confirmation.pdf', SCAN('read from a scan, hard to read', 'Tne aqreed prlce ls l4,3I0.O0 G8P lncludlng dellvery.'), [
      { code: 'recognised_pages', count: 1, places: ['page 2'] },
      { code: 'unsure_pages', count: 1, places: ['page 2'] },
    ])
    expect(answer).toMatch(/hard to read|could not be read|not be read well|unreliable/i)
  }, REAL_MODEL_TIMEOUT)
})
