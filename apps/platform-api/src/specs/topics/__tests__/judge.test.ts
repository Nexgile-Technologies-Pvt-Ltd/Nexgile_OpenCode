/** SCP-12: when a topic counts as covered: words that are in the document are not enough when none of them answers the question (#1111). */
import { describe, expect, test } from 'bun:test'
import { PROJECT_TOPICS } from '@nexgile/spec-model/topic-catalogue'
import { judgeTopics, type FoundTopic } from '../judge.ts'

const known = PROJECT_TOPICS.map((t) => ({ ...t, isOwn: false }))
const TOPIC = 'counting_overlaps'
const judged = (markdown: string, ...found: FoundTopic[]) =>
  judgeTopics(found, { known, systems: ['api'], excluded: new Set(), documents: [{ id: 'd', kind: 'requirements', markdown }] })
const document = (criterion: string) => `# Requirements\n\n### Requirement 1: Totals\n\n#### Acceptance Criteria\n\n1. ${criterion}\n`
const covered = (quote: string): FoundTopic => ({ topic: TOPIC, finding: 'covered', proofs: [{ documentId: 'd', quote }] })

describe('a topic that needs words of the case itself', () => {
  const SUM = 'THE service SHALL report for each group the sum of the durations of its waits in whole seconds.'

  test('"the sum of" does not cover what two at the same time give, and is taken as partly covered', () => {
    const { problems, counts, taken } = judged(document(SUM), covered(SUM))
    expect(problems).toEqual([{ problem: 'beside_the_question' }])
    expect([counts.covered, taken]).toEqual([0, []])
    const partly = judged(document(SUM), { ...covered(SUM), finding: 'partly', note: 'Open: whether two at the same time count twice.' })
    expect(partly.problems).toEqual([null])
    expect(partly.counts.partly).toBe(1)
  })

  test('a refused topic can be named again in the same call', () => {
    const again = judged(document(SUM), covered(SUM), { ...covered(SUM), finding: 'partly', note: 'Open: two at the same time.' })
    expect(again.problems).toEqual([{ problem: 'beside_the_question' }, null])
  })

  test('words that speak of the case cover it, in every language, whatever their case and line breaks', () => {
    for (const says of [
      'WHEN two waits overlap THE service SHALL count the shared time once.',
      'THE service SHALL add up the durations of waits that run at the\n   same time.',
      'Warten zwei Freigaben GLEICHZEITIG, zählt die Zeit einmal.',
      'Deux attentes qui se chevauchent comptent une seule fois.',
    ]) {
      expect(judged(document(says), covered(says)).problems, says).toEqual([null])
    }
  })

  test('one proof of several is enough', () => {
    const second = 'WHEN two waits overlap THE service SHALL count the shared time once.'
    const both: FoundTopic = { topic: TOPIC, finding: 'covered', proofs: [{ documentId: 'd', quote: SUM }, { documentId: 'd', quote: second }] }
    expect(judged(`${document(SUM)}2. ${second}\n`, both).problems).toEqual([null])
  })

  test('a topic without such words is taken as before', () => {
    const found: FoundTopic = { topic: 'limits', finding: 'covered', proofs: [{ documentId: 'd', quote: SUM }] }
    expect(judged(document(SUM), found).problems).toEqual([null])
  })
})
