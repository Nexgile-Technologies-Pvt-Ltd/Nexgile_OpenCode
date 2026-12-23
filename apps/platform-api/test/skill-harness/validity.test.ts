/**
 * TRC-4: two files that both name the deadline for an objection, "5 days" until 30 June 2027 and "2 days" from 1 July 2027, with a
 * scripted model that knows them only by what the tools answer. On 30 June the search gives the file with 5 days first, on
 * 1 July the one with 2 days, each with its period; the prompt tells to name the periods and to prefer the one that holds
 * today, and the answer has both. That PostgreSQL gives them in this order and with these periods is
 * `src/knowledge/validity/__tests__/validity.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_VALIDITY_RULES } from '@nexgile/spec-model'
import type { KnowledgeValidityMark } from '@nexgile/platform-client'
import { fixtureId, loadSkillFixture, type FixtureNote, type SkillFixture } from './fixtures.ts'
import { refusedCalls, scriptedSkillModel, startSkillChat, type SkillScriptStep } from './harness.ts'

const note = (name: string, days: number, validity?: FixtureNote['validity']): FixtureNote => ({
  id: fixtureId('validity', name),
  name,
  markdown: `# ${name}\n\n## Objections\n\nThe deadline for an objection is ${days} days after the letter arrived.\n`,
  documentId: fixtureId('validity', name, 'document'),
  ...(validity ? { validity } : {}),
})
const OLD = note('Objections until June', 5, { from: null, to: '2027-06-30' })
const NEW = note('Objections from July', 2, { from: '2027-07-01', to: null })
const fixture = (...knowledge: FixtureNote[]): SkillFixture => ({ ...loadSkillFixture('brownfield-shop'), knowledge })
const QUESTION = 'What is the deadline for an objection?'

interface Hit {
  name: string
  snippet: string
  validity?: KnowledgeValidityMark
}
const period = ({ from, to }: KnowledgeValidityMark) => (from && to ? `from ${from} until ${to}` : from ? `from ${from}` : `until ${to}`)
/** Searches, then says each rule in the order it was given, with its period and whether that is now. */
const SCRIPT: SkillScriptStep[] = [
  { calls: [{ name: 'search_knowledge', arguments: { project: 'SHP', query: 'deadline objection' } }] },
  (view) => {
    const { hits } = view.calls.find((c) => c.name === 'search_knowledge')!.result as { hits: Hit[] }
    return { text: hits.map((h) => `${/is (\d+ days)/.exec(h.snippet)![1]} (${h.validity ? `${period(h.validity)}, ${h.validity.holds === 'now' ? 'holds today' : 'not today'}` : 'no period'})`).join('; ') }
  },
]
async function ask(day: string, knowledge: FixtureNote[], script = SCRIPT) {
  const chat = startSkillChat({ fixture: fixture(...knowledge), now: `${day}T12:00:00.000Z` })
  await chat.ask(QUESTION, scriptedSkillModel([script]))
  expect(refusedCalls(chat.turns)).toEqual([])
  return chat.turns[0]!
}

describe('two rules with periods (TRC-4)', () => {
  test('on the last day of the old rule its 5 days come first, on the first day of the new one its 2 days; the answer has both, each with its period', async () => {
    const june = await ask('2027-06-30', [NEW, OLD])
    expect(june.answer).toBe('5 days (until 2027-06-30, holds today); 2 days (from 2027-07-01, not today)')
    const july = await ask('2027-07-01', [OLD, NEW])
    expect(july.answer).toBe('2 days (from 2027-07-01, holds today); 5 days (until 2027-06-30, not today)')
  })

  test('the prompt says which day it is, to name the period with each rule, and to prefer the one that holds today unless asked about another time', async () => {
    const { prompt } = await ask('2027-07-01', [OLD, NEW])
    expect(prompt).toContain('Today is 2027-07-01 (UTC).')
    expect(prompt).toContain(KNOWLEDGE_VALIDITY_RULES)
    expect(KNOWLEDGE_VALIDITY_RULES).toContain('Name the period with each rule')
    expect(KNOWLEDGE_VALIDITY_RULES).toContain('holds today')
    expect(KNOWLEDGE_VALIDITY_RULES).toContain('unless the question')
  })

  test('a file without days is told as before, and a project without such files has no rule about them', async () => {
    const plain = await ask('2027-07-01', [note('Objections', 5)])
    expect(plain.answer).toBe('5 days (no period)')
    expect(plain.prompt).not.toContain('Valid from')
  })
})
