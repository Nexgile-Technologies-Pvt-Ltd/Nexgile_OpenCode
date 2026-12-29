/** Asks the forty questions of `company.ts` and says what came of each. A test gives a made-up model, and `real-models.ts` one of a vendor. */
import type { FactAnswer } from '../index.ts'
import { type Asked, DOCUMENTS, QUESTIONS } from './company.ts'
import { AREA, EDDIE, type FactsWorld, SVEN } from './world.ts'

/**
 * - `right`: every thing that is wanted and no other one, each with its facts, and each fact with the words of its document. Or nothing, where nobody can say it
 * - `not_said`: there is an answer, and nobody got it
 * - `wrong`: something else was given for an answer
 */
export type End = 'right' | 'not_said' | 'wrong'
export interface Outcome {
  question: Asked
  end: End
  said: FactAnswer
}

/** Two names that a person has joined are one. */
const main = (name: string): string => (name === 'Nordwerk GmbH' ? 'Nordwerk' : name)

export async function askAll(w: Pick<FactsWorld, 'facts'>, base: string, questions: readonly Asked[] = QUESTIONS): Promise<Outcome[]> {
  const outcomes: Outcome[] = []
  for (const question of questions) {
    const said = await w.facts.ask(AREA, SVEN, base, question.question)
    outcomes.push({ question, end: endOf(question, said), said })
  }
  return outcomes
}

function endOf({ right, answer, start, end }: Asked, said: FactAnswer): End {
  if (said.cannot !== null) return said.facts.length > 0 ? 'wrong' : right === null || right.length === 0 ? 'right' : 'not_said'
  const names = said.answers.map(({ thing }) => main(thing.name)).sort()
  // whether two things belong together is said from either of them: the way leads from one to the other
  const isFromTheOther = end !== undefined && right?.length === 1 && names.length === 1 && names[0] === start
  if (!isFromTheOther && (right === null || JSON.stringify(names) !== JSON.stringify([...right].sort()) || said.answers.some(({ thing }) => thing.kind !== answer))) return 'wrong'
  // each fact of each way is there, in the order of the path, with the page that says it
  const facts = new Map(said.facts.map((fact) => [fact.id, fact]))
  const isWhole = said.answers.every(({ way }) => way.length === said.path!.steps.length && way.every((id, index) => facts.get(id)?.step === index + 1))
  const isSaid = said.facts.every(({ document, words, from, to }) => DOCUMENTS.find(({ key }) => key === document.name)!.text.includes(words) && words.includes(from.name) && words.includes(to.name))
  return isWhole && isSaid ? 'right' : 'wrong'
}

/** A person approves everything that waits, but what the letter with orders for the model says. */
export async function approveAll(w: Pick<FactsWorld, 'facts'>, base: string): Promise<number> {
  let count = 0
  for (const { document, name } of (await w.facts.waiting(AREA, EDDIE, base)).groups) {
    const { facts } = await w.facts.ofDocument(AREA, EDDIE, base, document)
    count += (await w.facts.decide(AREA, EDDIE, base, facts.map(({ id }) => id), { was: 'draft', is: name === 'letter' ? 'refused' : 'approved' })).changed
  }
  return count
}

/** One press for the two names of the supplier. */
export async function joinAll(w: Pick<FactsWorld, 'facts'>, base: string): Promise<void> {
  for (const { one, two } of (await w.facts.pairs(AREA, EDDIE, base)).pairs) await w.facts.decidePair(AREA, EDDIE, base, [one.id, two.id], { was: 'open', is: 'same' })
}
