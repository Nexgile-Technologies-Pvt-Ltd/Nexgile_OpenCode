/** GRD-5: Studio's own server as the one who says to which topics a text belongs, with a made-up language model. How right the real one is, stands in docs/agents/only-these-topics.md. */
import { describe, expect, test } from 'bun:test'
import { madeUpMeaning } from '@nexgile/agent-runtime/testing'
import { onlyTopicsOf } from '@nexgile/agent-spec/content-rules'
import { type EmbedKind, EmbedUnavailable } from '@nexgile/text-vectors/embedder'
import { topicsHere } from '../topics-here.ts'

const { topics } = onlyTopicsOf({ topics: [{ name: 'Money back', about: 'Refund and reimbursement' }, { name: 'Holidays', about: 'Vacation and leave' }] })
function model(before: (kind: EmbedKind, signal?: AbortSignal) => Promise<void> | void = () => {}) {
  const asked: Array<[EmbedKind, number]> = []
  return {
    asked, model: 'made-up@1:384',
    async embed(kind: EmbedKind, texts: readonly string[], { signal }: { signal?: AbortSignal } = {}) {
      asked.push([kind, Math.max(...texts.map(({ length }) => length))])
      await before(kind, signal)
      return texts.map((text) => madeUpMeaning(text))
    },
  }
}

describe('to which topics a text belongs, in Studio', () => {
  test('is said by meaning, and what never changes is read once', async () => {
    const embedder = model()
    const says = topicsHere(() => embedder)
    expect(await says(topics, [], 'Erstattung', undefined)).toMatchObject({ by: 'meaning', judged: { isTalk: false, parts: [{ topics: [0] }] } })
    const passages = () => embedder.asked.filter(([kind]) => kind === 'passage').length
    const before = passages()
    expect(await says(topics, [], 'Kosten', undefined)).toMatchObject({ by: 'meaning', judged: { parts: [{ topics: [] }] } })
    expect(await says(topics, [{ by: 'person', text: 'Urlaub' }], 'and then?', undefined)).toMatchObject({ by: 'meaning' })
    expect(passages()).toBe(before)
  })
  test('a long text is read from its beginning, as the service that has the model takes it', async () => {
    const embedder = model()
    await topicsHere(() => embedder)(topics, [], `Erstattung ${'word '.repeat(20_000)}`, undefined)
    expect(Math.max(...embedder.asked.flatMap(([kind, length]) => (kind === 'question' ? [length] : [])))).toBe(8_000)
  })
  test('a model that is away is named, and asked again for the next text', async () => {
    let isAway = true
    const embedder = model(() => { if (isAway) throw new EmbedUnavailable('made up') })
    const says = topicsHere(() => embedder)
    expect(await says(topics, [], 'Erstattung', undefined)).toEqual({ problem: 'model_unavailable' })
    isAway = false
    expect(await says(topics, [], 'Erstattung', undefined)).toMatchObject({ by: 'meaning' })
  })
  test('nobody waits for ever, and who has gone hears nothing', async () => {
    const slow = model((_kind, signal) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason as Error), { once: true })))
    expect(await topicsHere(() => slow, 20)(topics, [], 'Erstattung', undefined)).toEqual({ problem: 'too_slow' })
    const gone = new AbortController()
    const asked = topicsHere(() => slow)(topics, [], 'Erstattung', gone.signal)
    gone.abort(new Error('gone'))
    expect(await asked.then(() => 'an answer', (error: Error) => error.message)).toBe('gone')
  })
})
