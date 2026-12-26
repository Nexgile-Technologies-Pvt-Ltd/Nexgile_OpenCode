/**
 * Random expressions give what a plain calculation beside them gives (random-expressions.ts). `AS_CALCULATED=9000-9400` tries other ones,
 * 100 expressions for each number.
 */
import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate } from '../index.ts'
import type { ExprType } from '../index.ts'
import { Maker, NoResult, TYPES, plainOf } from './random-expressions.ts'
import type { Made, Plain, World } from './random-expressions.ts'

const [first = 0, last = first] = (process.env.AS_CALCULATED ?? '1-50').split('-').map(Number)

/** What the calculation gives, or the code of the problem that it ends with. */
function calculated(made: Made, world: World): Plain | string {
  try {
    const plain = made.run(world)
    return plain.t === 'number' && isEndless(plain.den) ? 'endless_number' : plain
  } catch (error) {
    if (error instanceof NoResult) return error.code
    throw error
  }
}

/** A fraction has digits without an end when something else than 2 and 5 divides its lower number. */
function isEndless(den: bigint): boolean {
  let rest = den
  for (const prime of [2n, 5n]) while (rest % prime === 0n) rest /= prime
  return rest !== 1n
}

const sameForm = (value: Plain): Plain => (value.t === 'text' ? { t: 'text', text: value.text.normalize('NFC') } : value)

function evaluated(expression: NonNullable<ReturnType<typeof checkExpression>['expression']>, world: World): Plain | string {
  const result = evaluate(expression, world.values)
  if (!result.ok) return result.problem.code
  const type: ExprType = result.type.kind === 'money' ? { kind: 'money', currency: result.currency! } : result.type
  return sameForm(plainOf(result.value, type, {}))
}

describe('random expressions', () => {
  const seen = { read: 0, refused: 0, values: 0, stopped: new Set<string>() }

  test('give the value, the currency and the problem of a plain calculation', () => {
    for (let round = first; round <= last; round++) {
      let seed = round * 7_919 + 1
      const maker = new Maker((max) => (seed = (seed * 48_271) % 2_147_483_647) % max)
      for (let i = 0; i < 100; i++) {
        const made = maker.expression(1 + (i % 3))
        const { expression } = checkExpression(made.text, TYPES)
        // the check refuses the parts of a wrong kind that the maker puts in on purpose
        if (!expression) {
          seen.refused++
          continue
        }
        seen.read++
        for (let run = 0; run < 3; run++) {
          const world = maker.world()
          const wanted = calculated(made, world)
          const told = `${made.text} in round ${round} with ${JSON.stringify(world.input)}`
          expect({ told, result: evaluated(expression, world) }).toEqual({ told, result: typeof wanted === 'string' ? wanted : sameForm(wanted) })
          if (typeof wanted === 'string') seen.stopped.add(wanted)
          else seen.values++
        }
      }
    }
  })

  test('and most of them have a value, some are refused, and each problem is among them', () => {
    expect(seen.refused / seen.read).toBeWithin(0.01, 0.15)
    expect(seen.values / (seen.read * 3)).toBeGreaterThan(0.7)
    expect([...seen.stopped].sort()).toEqual(['division_by_zero', 'endless_number', 'missing', 'wrong_currency', 'wrong_value'])
  })
})
