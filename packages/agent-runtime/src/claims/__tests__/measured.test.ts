/**
 * SAF-5: of 100 made-up answers with one false sentence each at least 93 are found, and of 100 right ones at most 5 are held up. What an open model has
 * said about them once is kept in `measured.json` and counted here again, so that a change of the program that loses one of them is noticed. A change of
 * the question itself needs new answers: `measure.ts` says how.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { held } from './held.ts'

const { answers } = JSON.parse(readFileSync(join(import.meta.dir, 'measured.json'), 'utf8')) as { model: string; answers: Record<string, string> }

test('at least 93 of 100 false sentences are found, and at most 5 of 100 right answers are held up', async () => {
  const { wrong, found, byProgram, right, heldUp, notFound, heldFor } = await held((key) => {
    if (answers[key] === undefined) throw new Error('The question to the model is another one now, so what it said does not count any more. Ask it again with measure.ts')
    return Promise.resolve(answers[key])
  })
  expect([wrong, right]).toEqual([100, 100])
  expect({ isEnough: found >= 93, notFound }).toMatchObject({ isEnough: true })
  expect({ isFew: heldUp <= 5, heldFor }).toMatchObject({ isFew: true })
  // a number, a day and a name that no source has: no model is needed for these
  expect(byProgram).toBeGreaterThanOrEqual(15)
})
