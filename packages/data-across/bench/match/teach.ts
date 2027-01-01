/**
 * How many answers of a person it takes until the sure pairs are right, on made-up lists whose truth is known. The person here is a program that knows the truth and slips now and then.
 *
 *   bun packages/data-across/bench/match/teach.ts                       lists of several kinds, 100 answers each
 *   bun packages/data-across/bench/match/teach.ts --seeds 1,2,3 --answers 60 --slips 0.02
 */
import { parseArgs } from 'node:util'
import { BORDERS, bordersNow, cleanRecord, decide, type FoundPair, inOrder, type Lessons, resorted, type Taught, teach, TEACHES_EVERY, untaught } from '../../src/match/index.ts'
import { Chance } from './chance.ts'
import { type ListsOf, makeLists } from './lists.ts'

export interface AfterAnswers {
  answers: number
  /** From here on a pair is sure. */
  border: number
  /** Of the pairs about which nobody was asked: what the program takes by itself, and how many of them are right. */
  sure: number
  sureRight: number
  look: number
}
export function teachBy(of: ListsOf, { answers: most, slips = 0 }: { answers: number; slips?: number }): AfterAnswers[] {
  const { left, right, truth } = makeLists(of)
  const chance = new Chance(of.seed + 1_000)
  const { pairs, learned } = decide(left.map(cleanRecord), right.map(cleanRecord))
  const isRight = (pair: FoundPair): boolean => truth.get(left[pair.left]![0]) === right[pair.right]![0]
  let open = pairs
  const said: Taught[] = []
  let lessons: Lessons | null = null
  const now = (): AfterAnswers => {
    const sure = open.filter(({ result }) => result === 'same')
    return { answers: said.length, border: lessons?.sure ?? BORDERS.sure, sure: sure.length, sureRight: sure.filter(isRight).length, look: open.length - sure.length }
  }
  const after = [now()]
  while (said.length < most) {
    const [next] = inOrder(open, said, 1)
    if (!next) break
    open = open.filter((pair) => pair !== next)
    said.push({ said: isRight(next) !== chance.is(slips) ? 'same' : 'other', sure: untaught(next.sure, next.pattern, lessons), pattern: next.pattern })
    if (said.length % TEACHES_EVERY !== 0) continue
    const alone = open.map((pair) => ({ ...pair, sure: untaught(pair.sure, pair.pattern, lessons) }))
    lessons = teach(said, alone, learned)
    open = resorted(alone, learned, lessons, bordersNow(BORDERS, lessons))
    after.push(now())
  }
  return after
}

/** Lists of several kinds: as in a company, with few partners, with people or companies alone, and small ones. */
export const KINDS: ReadonlyArray<{ name: string; of: Omit<ListsOf, 'seed'> }> = [
  { name: 'as in a company', of: {} },
  { name: 'one in thirteen has a partner', of: { both: 300 } },
  { name: 'one in four has a partner', of: { both: 1_000 } },
  { name: 'people alone', of: { people: 1 } },
  { name: 'people alone, one in thirteen has a partner', of: { people: 1, both: 300 } },
  { name: 'companies alone', of: { people: 0 } },
  { name: 'small lists', of: { left: 300, right: 300, both: 200 } },
]

if (import.meta.main) {
  const { values } = parseArgs({ options: { seeds: { type: 'string', default: '1,2,3' }, answers: { type: 'string', default: '100' }, slips: { type: 'string', default: '0' } } })
  for (const { name, of } of KINDS) {
    for (const seed of values.seeds.split(',').map(Number)) {
      const steps = teachBy({ seed, ...of }, { answers: Number(values.answers), slips: Number(values.slips) })
      console.log(`${name}, seed ${seed}: ${steps.map(({ answers, border, sure, sureRight, look }) => `${answers}: ${sureRight}/${sure} = ${((100 * sureRight) / sure).toFixed(2)} % [${border}] ${look} to look at`).join(' → ')}`)
    }
  }
}
