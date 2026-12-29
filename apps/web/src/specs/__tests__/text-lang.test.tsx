/** What people and the agent wrote says its language to the browser and to a screen reader; short words do not guess one. */
import { describe, expect, test } from 'bun:test'
import type { KnowledgeText, KnowledgeTextPart } from '@nexgile/platform-client'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { CommentMarkdown } from '../comments/markdown'
import { KnowledgeTextView } from '../knowledge/KnowledgeText'
import { langOf } from '../text-lang'
import { render } from './fixtures'

const GERMAN = 'Der Prüfer sieht nur die Verträge, die ihm zugeteilt sind, und nicht die der anderen.'
const FRENCH = 'Le vérificateur ne voit que les contrats qui lui sont attribués, et pas ceux des autres.'
const ENGLISH = 'The reviewer sees only the contracts that are assigned to them, and not those of the others.'

const answer = (text: string) => render(<AnswerMarkdown text={text} citations={[]} place={null} />)
const comment = (body: string) => render(<CommentMarkdown body={body} mentionLabel={(name) => name} />)
const file = (...texts: string[]) => {
  const parts = texts.map((text, part) => ({ part, page: null, headings: [], text, leftOut: [] }) as unknown as KnowledgeTextPart)
  const text = { total: parts.length, parts, contents: [], contentsLeftOut: 0, passage: null } as unknown as KnowledgeText
  return render(<KnowledgeTextView text={text} loading={null} onEarlier={() => {}} onLater={() => {}} onPart={() => {}} target={null} />)
}

describe('the language of a text on the page', () => {
  test.each([
    [GERMAN, 'de'],
    [FRENCH, 'fr'],
    [ENGLISH, 'en'],
  ])('an answer, a comment and a file: %s', (text, lang) => {
    expect(langOf(text)).toBe(lang as 'de')
    expect(answer(text)).toMatch(new RegExp(`<div[^>]* lang="${lang}"[^>]*data-answer-body`))
    expect(comment(text)).toMatch(new RegExp(`<div[^>]* lang="${lang}"[^>]*data-comment-body`))
    expect(file(text)).toMatch(new RegExp(`<div[^>]*data-knowledge-text-view=""[^>]* lang="${lang}"`))
  })

  test('words that do not say it are left in the page’s language', () => {
    for (const text of ['', 'OK', 'Passt!', '`const x = 1`']) {
      expect(answer(text)).not.toContain('lang=')
      expect(comment(text)).not.toContain('lang=')
    }
    expect(file('A1; B2; C3')).not.toContain('lang=')
  })

  test('a file is told by the parts that are here, together', () => {
    expect(file('| Code | Betrag |', GERMAN)).toContain('lang="de"')
  })
})
