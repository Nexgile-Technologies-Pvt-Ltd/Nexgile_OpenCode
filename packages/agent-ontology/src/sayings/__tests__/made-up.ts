import type { Saying } from '../index.ts'
import type { DraftModel } from '../../from-sql/model.ts'

export const AT = '2027-01-01T05:00:00.000Z'
let next = 0
export const word = (word: string, text: string, more: Partial<Saying> = {}): Saying => ({ about: { word }, text, since: '2026-11-03', where: 'Note on the database “sales”', place: `${word} ${++next}`, ...more })
export const table = (table: string, text: string, more: Partial<Saying> = {}): Saying => ({ about: { table }, text, since: '2026-11-03', where: 'Note on the database “sales”', place: `${table} ${++next}`, source: 'sales', ...more })

type Sorted = Record<string, { is: string; same_as?: string; number?: Record<string, unknown> }>
/** A model that gives these answers: about a saying by its word or table, about a pair by the second text. What is not said here is a word, and "not_sure". */
export function modelThat({ sorts = {}, compares = {} }: { sorts?: Sorted; compares?: Record<string, { says: string; by?: string }> }): DraftModel & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    async ask({ text }) {
      asked.push(text)
      const { said, pairs } = JSON.parse(text) as { said?: { id: string; word?: string; table?: string }[]; pairs?: { id: string; second: string }[] }
      const answer = said
        ? { said: said.map(({ id, word, table }) => ({ id, same_as: '', ...(sorts[word ?? table!] ?? { is: table ? 'rule' : 'word' }) })) }
        : { pairs: pairs!.map(({ id, second }) => ({ id, by: '', ...(compares[second] ?? { says: 'not_sure' }) })) }
      return { text: JSON.stringify(answer), model: 'made-up', usage: { input: 10, output: 5 } }
    },
  }
}
