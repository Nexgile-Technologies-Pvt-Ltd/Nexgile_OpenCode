/** The answers that a real model gave about the notes and terms of Lumina Lamps on 1 January 2027, for the tests. A change of the sentences in `sayings.ts` needs new answers. */
import type { DraftModel } from '../src/from-sql/index.ts'
import answers from './sayings-answers.json' with { type: 'json' }

interface Asked { said?: { id: string }[]; pairs?: { id: string; first: string; second: string }[] }
/** Throws for a sentence that the real one never saw, so that no test takes silence for an answer. */
export const answeredBefore: DraftModel = {
  async ask({ text }) {
    const { said, pairs } = JSON.parse(text) as Asked
    const given = said
      ? { said: said.map(({ id }) => answers.said.find((one) => one.id === id)) }
      : { pairs: pairs!.map(({ id, first, second }) => { const one = answers.pairs.find((pair) => pair.first === first && pair.second === second); return one && { id, says: one.says, by: one.by } }) }
    const all: unknown[] = given.said ?? given.pairs!
    if (all.some((one) => one === undefined)) throw new Error('The real model was never asked about one of these.')
    return { text: JSON.stringify(given), model: 'deepseek-flash', usage: { input: Math.ceil(text.length / 4), output: 200 } }
  },
}
