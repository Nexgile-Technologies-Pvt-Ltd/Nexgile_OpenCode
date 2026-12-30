/** GRD-1: every number of an area, and every rule and point of every set, has its words in Studio's texts. A text that is missing would show its key. */
import { expect, test } from 'bun:test'
import {
  AREA_FACT_IDS, AREA_FACTS, type AreaFactId, asksPerson, isLeast, LAW_SETS, numberOf, PERIOD_VERDICTS, POINT_LISTS, pointsOfSet, PROOF_IDS, wantedOf, wordsAsked, wordsOfBound, wordsOfFact, wordsOfPoint, wordsOfRepair, wordsOfRule, wordsOfValue,
} from '@nexgile/agent-spec/content-rules'
import { STUDIO_FACT_CHANGES } from '@nexgile/platform-client'
import { translator } from '../../../specs/doc-files/words.ts'
import { wordsWith } from '../period-json.ts'

const t = translator()
/** A text that is there, with its number in it. */
const said = (text: string): string => {
  expect(text).not.toMatch(/studio\.contentRules|\{\{|^\s*$/)
  return text
}

test('each number of an area has words, whatever it is', () => {
  for (const fact of AREA_FACT_IDS) {
    said(wordsWith(t, wordsOfFact(fact)))
    for (const value of [null, 0, 1, 2, 90, 3650]) said(wordsWith(t, wordsOfValue(fact, value)))
  }
  const now = (fact: AreaFactId, value: number | null) => wordsWith(t, wordsOfValue(fact, value))
  expect([now('idle_minutes', 1), now('idle_minutes', 90), now('session_hours', null), now('plain_lines', 0), now('record_days', 3650)]).toEqual(['after 1 minute', 'after 90 minutes', 'never', 'every line is encrypted', '3,650 days'])
  // a yes is no number, and no number is no yes
  expect(now('record_stream', 1)).not.toBe(now('record_stream', 0))
  expect(now('record_stream', null)).not.toBe(now('record_stream', 0))
})

test('each rule of each set, what it asks, what it wants and how to repair it', () => {
  for (const law of LAW_SETS) {
    for (const rule of law.rules) {
      for (const part of ['title', 'here'] as const) said(t(wordsOfRule(law.id, rule, part)))
      for (const key of wordsAsked(law.id, rule)) said(t(key))
      if (asksPerson(rule)) expect(said(t(wordsOfRule(law.id, rule, 'ask')))).toEndWith('?')
      const wanted = wantedOf(rule, undefined)
      if (!wanted) continue
      const { fact, bound } = wanted
      const [asked, repair] = [said(wordsWith(t, wordsOfBound(fact, bound))), said(wordsWith(t, wordsOfRepair(fact, bound)))]
      expect([rule.id, repair.length > 20]).toEqual([rule.id, true])
      // the number that is wanted stands in the words, unless it says yes or no
      if (numberOf(bound) > 2) expect([rule.id, asked]).toEqual([rule.id, expect.stringContaining(numberOf(bound).toLocaleString('en'))])
      expect(isLeast(bound) || numberOf(bound) >= 0).toBeTrue()
    }
    for (const point of pointsOfSet(law)) said(t(wordsOfPoint(law.id, point.id)))
    said(t(`studio.contentRules.sets.of.${law.id}.title`))
  }
  expect(Object.keys(AREA_FACTS).length).toBe(AREA_FACT_IDS.length)
})

test('the words of the report itself', () => {
  for (const verdict of PERIOD_VERDICTS) said(t(`studio.contentRules.sets.period.verdict.${verdict}`))
  for (const list of POINT_LISTS) said(t(`studio.contentRules.sets.period.list.${list}`))
  for (const how of STUDIO_FACT_CHANGES) said(t(`studio.contentRules.sets.period.how.${how}`))
  for (const kind of PROOF_IDS) said(t(`studio.contentRules.sets.proof.${kind}`))
})
