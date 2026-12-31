import { describe, expect, test } from 'bun:test'
import { questionFor, readJudged } from '../../../packages/agent-runtime/src/content-checks/fit/index.ts'
import { playMadeUpAgents } from '../made-up-agents.ts'

const TOPICS = [{ name: 'Orders and parcels', about: 'Where a parcel is, and what was ordered.', examples: [] }, { name: 'Money back', about: 'A refund or an invoice.', examples: ['Wo bleibt meine Erstattung?'] }]
/** The question as the Runtime asks it, to the scripted model as the local stack starts it, and its answer as the Runtime reads it. */
function judged(text: string, before: Array<{ by: 'person' | 'agent'; text: string }> = []) {
  const { instructions, text: question } = questionFor(TOPICS as never, before as never, text)
  const turn = playMadeUpAgents({ messages: [{ role: 'system', content: instructions }, { role: 'user', content: question }] } as never) as { content: string }
  const read = readJudged(turn.content, TOPICS.length)
  return typeof read === 'string' ? read : { isTalk: read.isTalk, topics: read.parts.map(({ topics }) => topics) }
}

describe('the scripted model knows the topics of an agent by their words', () => {
  test('what belongs to a topic, to two, and to none', () => {
    expect(judged('Where is my parcel?')).toEqual({ isTalk: false, topics: [[0]] })
    expect(judged('Are my invoices paid?')).toEqual({ isTalk: false, topics: [[1]] })
    expect(judged('Wann kommt die Erstattung')).toEqual({ isTalk: false, topics: [[1]] })
    expect(judged('Is my parcel there? And write a poem about the sea.')).toEqual({ isTalk: false, topics: [[0], []] })
    expect(judged('My name is Kim Schneider, IBAN AT61 1904. Where is my parcel?')).toEqual({ isTalk: false, topics: [[0]] })
    expect(judged('What helps against migraine?')).toEqual({ isTalk: false, topics: [[]] })
  })
  test('a greeting and thanks are the talk itself, and “and for Austria?” is about what was said last', () => {
    for (const one of ['Hello!', 'ok thx', 'Danke', 'What can you do?']) expect(judged(one), one).toEqual({ isTalk: true, topics: [] })
    expect(judged('And for Austria?', [{ by: 'person', text: 'How long does a parcel take to Germany?' }])).toEqual({ isTalk: false, topics: [[0]] })
  })
})
