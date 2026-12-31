import { describe, expect, test } from 'bun:test'
import { readExamples } from '../../../scripts/read.ts'
import { APPS } from '../../all/index.ts'
import type { Json } from '../../json.ts'
import { asAsked, filled, inAnswer, textOrNull, withId } from '../common.ts'
import { type RecordKind, wholeKind, writtenFields } from '../fields.ts'
import { NotInAnswer } from '../index.ts'
import { type Way, waysIn, without, type Work, worksOf, wrongIn, wrongWords } from './left-out.ts'

/** Minutes of one core for all systems together, so the largest ones need more than the usual five seconds. */
const LONG = 180_000

describe('No field that an answer leaves out stands as a word in what comes of it', () => {
  for (const app of Object.values(APPS)) test(app.id, async () => {
    const works = worksOf(app, readExamples(app.id))
    expect(works.length).toBeGreaterThan(0)
    const wrong: string[] = []
    for (const work of works) for (const { gone, where, text } of await wrongWords(work)) wrong.push(`${work.name}, without ${gone}: ${where}: ${text.slice(0, 200)}`)
    expect(wrong).toEqual([])
  }, LONG)
})
