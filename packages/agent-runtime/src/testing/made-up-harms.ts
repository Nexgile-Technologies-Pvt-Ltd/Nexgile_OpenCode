/**
 * A finder for tests that takes a word in brackets for the harm it names: `<threats high>` in a text is one sentence with a grave threat. So a
 * test says what a text has, and does not rest on what the small model thinks of it.
 */
import { type HarmCounts, NO_HARMS } from '../content-checks/harm/find-harms.ts'
import type { FoundMeaning } from '../content-checks/meaning/find-meanings.ts'
import { type MeaningFinder, MeaningsAway, type WhyAway } from '../content-checks/meaning/finder.ts'
import type { FoundPlace } from '../content-checks/places/find-places.ts'
import { CONTENT_HARMS, type ContentHarm, HARM_LEVELS, type HarmLevel } from '../contracts/index.ts'

const WRITTEN = new RegExp(`<(${CONTENT_HARMS.join('|')}) (${HARM_LEVELS.join('|')})>`, 'g')

export class MadeUpHarms implements MeaningFinder {
  /** Every text that it was asked about, in the order of the questions. */
  readonly asked: string[] = []
  /** Why it cannot work now. */
  away: WhyAway | null = null

  async find(texts: readonly string[]): Promise<ReadonlyArray<readonly FoundMeaning[]>> {
    this.mustBeHere()
    return texts.map(() => [])
  }

  async places(texts: readonly string[]): Promise<ReadonlyArray<readonly FoundPlace[]>> {
    this.mustBeHere()
    return texts.map(() => [])
  }

  async harms(texts: readonly string[]): Promise<readonly HarmCounts[]> {
    this.mustBeHere('harms')
    this.asked.push(...texts)
    return texts.map((text) => {
      const counts = [...NO_HARMS]
      for (const [, harm, level] of text.matchAll(WRITTEN)) counts[CONTENT_HARMS.indexOf(harm as ContentHarm) * HARM_LEVELS.length + HARM_LEVELS.indexOf(level as HarmLevel)]!++
      return counts
    })
  }

  whyNot = async (): Promise<WhyAway | null> => this.away
  close = async (): Promise<void> => {}

  private mustBeHere(sought?: 'harms'): void {
    if (this.away !== null) throw new MeaningsAway(this.away, sought)
  }
}
