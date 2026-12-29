/** A base of a test begins with facts that a person has approved, without a model that reads its documents (docs/agents/tests.md). */
import { finderIn } from '@nexgile/agent-spec/graph'
import { addFacts, type AreaTx, getBase, getBaseDocument, partsAfter, putThings, setFactMap } from '../store/index.ts'
import { type FactMap, FactMapSchema } from './map.ts'
import { keyOf, looseOf } from './names.ts'

export interface FilledFact {
  /** By its name in the base. */
  document: string
  from: { kind: string; name: string }
  link: string
  to: { kind: string; name: string }
  words: string
}

/** Gives back the first fact whose words do not stand in its document: then nothing of the test may begin. */
export async function fillFacts(tx: AreaTx, id: string, map: Omit<FactMap, 'trusted'>, facts: readonly FilledFact[], by: string, at: Date): Promise<FilledFact | null> {
  const base = (await getBase(tx, id))!
  await setFactMap(tx, base, { ...FactMapSchema.parse({ ...map, trusted: [] }), version: 0, by }, at)
  for (const [document, own] of Map.groupBy(facts, (fact) => fact.document)) {
    const row = await getBaseDocument(tx, base.shelf, { name: document, edition: base.inUse, reader: null })
    const parts = row === null ? [] : await partsAfter(tx, row.id, 0, 10_000)
    const find = finderIn(parts.map(({ text }) => text))
    const said = own.map((fact) => ({ ...fact, part: parts[find(fact.words)] }))
    const missing = said.find(({ part }) => part === undefined)
    if (missing) return missing
    const nameOf = ({ kind, name }: FilledFact['from']) => ({ kind, name, key: keyOf(name), loose: looseOf(name) })
    const idOf = await putThings(tx, id, said.flatMap(({ from, to }) => [nameOf(from), nameOf(to)]), at)
    await addFacts(tx, id, row!.id, said.map(({ from, link, to, words, part }) => ({ from: idOf(nameOf(from)), link, to: idOf(nameOf(to)), words, part: part!.number, place: part!.place })), { reading: null, rule: by }, at)
  }
  return null
}
