/**
 * Goes over the links of a checked path in the Neo4j where the facts of a base lie (KNW-4). The database says only which facts lead where. Each of them
 * is read here once more, with who may read it and whether it still holds, so a graph that somebody has changed never shows a fact that nobody has
 * approved. When the two do not say the same, the question is answered here, and somebody looks why.
 */
import { type GraphLine, IndexAway } from '../../search/stores/index.ts'
import { Beside, quoted, rows } from '../../search/stores/neo4j-ask.ts'
import { readerDigest } from '../../search/own-index.ts'
import { countGone, type FactGraphRow, type FactReader, type GraphNames, namesOfThings, type Store } from '../../store/index.ts'
import type { PathStep } from '../path.ts'
import { factsHere, type Walk } from '../walk.ts'
import { idThere } from './ours.ts'
import type { FactGraphPlace } from './place.ts'

/** What lies over there is something else than what stands here. */
export class Disagrees extends Error {}

interface There {
  store: Store
  areaId: string
  who: FactReader
  row: FactGraphRow & { names: GraphNames }
  place: FactGraphPlace
  signal?: AbortSignal
  /** All of it together. */
  withinMs: number
}
interface Said { link: string; from: string; to: string }

const TOO_LATE = new IndexAway('timeout', 'It took too long.', true)

export function walkThere({ store, areaId, who, row, place, signal, withinMs }: There): Walk {
  const { names, key, base } = row
  const until = performance.now() + withinMs
  const ask = (work: (line: GraphLine, signal: AbortSignal) => Promise<Array<Record<string, unknown>>>): Promise<Array<Record<string, unknown>>> => {
    const left = Math.ceil(until - performance.now())
    if (left < 1) throw TOO_LATE
    return place.run({ timeoutMs: left, ...(signal && { signal }) }, work)
  }
  /** Of the relation `r`: it is one of ours, and this reader may read its document. */
  const mayBe = (beside: Beside): string => `r.base = ${beside.value(base)}${who.reader === null ? '' : ` AND (r.readers IS NULL OR any(one IN r.readers WHERE one IN ${beside.value(who.reader.map((one) => readerDigest(key, one)))}))`}`
  const typeOf = ({ link }: PathStep): string => quoted(names.links[link]!)
  /** What the database has said about each fact, to compare it. */
  const said = new Map<string, Said>()

  return {
    async there(steps, start, most) {
      const beside = new Beside()
      const [first, fits, limit] = [beside.value(idThere(key, start)), mayBe(beside), Math.trunc(most) + 1]
      // each step begins with all that the one before has reached, each thing once
      const text = steps.map((step, index) => `CALL { WITH l${index} UNWIND l${index} AS a MATCH (a)${step.isBack ? '<-' : '-'}[r:${typeOf(step)}]${step.isBack ? '-' : '->'}(b) WHERE ${fits} WITH DISTINCT b LIMIT ${limit} RETURN collect(b) AS l${index + 1} }`).join(' ')
      const [found] = await ask((line, ends) => rows(line, `MATCH (s:${quoted(names.all)} { id: ${first} }) WITH [s] AS l0 ${text} RETURN ${steps.map((_, index) => `[one IN l${index + 1} | one.number] AS n${index + 1}`).join(', ')}`, beside, ends))
      const reached: string[][] = []
      for (const [index] of steps.entries()) {
        const list = (found?.[`n${index + 1}`] ?? []) as number[]
        reached.push(list.map(String))
        if (list.length === 0 || list.length > most) break
      }
      // what a document has said once lies only here
      const gone = await store.inArea(areaId, async (tx) => {
        let count = 0
        for (const [index] of reached.entries()) count += await countGone(tx, who, steps[index]!, index === 0 ? [start] : reached[index - 1]!)
        return count
      }, 'facts.gone')
      return { reached, gone, isLate: false }
    },
    names: (things, limit) => store.inArea(areaId, (tx) => namesOfThings(tx, things, limit), 'facts.names'),
    async back(steps, reached, things) {
      const beside = new Beside()
      const [asked, fits] = [beside.value(things.map((id) => idThere(key, id))), mayBe(beside)]
      let text = ''
      // of several facts that say the same the first one that was found, as here
      for (let index = steps.length; index > 0; index--) {
        const step = steps[index - 1]!
        text += ` CALL { WITH t${index} MATCH (t${index})${step.isBack ? '-' : '<-'}[r:${typeOf(step)}]${step.isBack ? '->' : '-'}(a) WHERE ${fits} AND a.number IN ${beside.value(reached[index - 1]!.map(Number))} RETURN a AS t${index - 1}, r.number AS f${index} ORDER BY f${index} LIMIT 1 }`
      }
      const each = steps.map((_, index) => index + 1)
      const found = await ask((line, ends) => rows(line, `UNWIND ${asked} AS id MATCH (t${steps.length}:${quoted(names.all)} { id: id })${text} RETURN [${[0, ...each].map((index) => `t${index}.number`).join(', ')}] AS things, [${each.map((index) => `f${index}`).join(', ')}] AS facts`, beside, ends))
      const ways = new Map<string, string[]>()
      for (const one of found) {
        const [over, facts] = [(one.things as unknown[]).map(String), (one.facts as unknown[]).map(String)]
        if (![...over, ...facts].every((id) => /^\d{1,19}$/.test(id))) throw new Disagrees()
        for (const [index, fact] of facts.entries()) {
          const { link, isBack } = steps[index]!
          said.set(fact, { link, from: over[isBack ? index + 1 : index]!, to: over[isBack ? index : index + 1]! })
        }
        ways.set(over.at(-1)!, facts)
      }
      if (ways.size < things.length) throw new Disagrees()
      return ways
    },
    async facts(ids, map) {
      const found = await store.inArea(areaId, (tx) => factsHere(tx, who, map, ids), 'facts.there')
      const known = new Map(found.facts.map((fact) => [fact.id, fact]))
      for (const id of ids) {
        const [fact, there] = [known.get(id), said.get(id)!]
        if (fact?.state !== 'approved' || fact.link !== there.link || fact.from.id !== there.from || fact.to.id !== there.to) throw new Disagrees()
      }
      return found
    },
  }
}
