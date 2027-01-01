/**
 * RUL-2: how far a rule can be relied on, as the pages say it: always a word and a symbol, never a colour alone. The
 * states and their numbers come from the server (`specs.featureRules.list`); nothing is worked out again here.
 */
import { isOtherToday } from '@nexgile/platform-client'
import type { FeatureRuleCertainty, FeatureRuleList, FeatureRuleView, RuleCertaintyCounts } from '@nexgile/platform-client'
import { isMarked, isNoSourceNamed, rulesIn, type RuleCertainty } from '@nexgile/spec-model/rule-certainty'
import type { Words } from './model'

export interface CertaintyWords {
  /** Filled, about equal, an eye, a check, empty: told apart without a colour. */
  symbol: string
  /** One word: the mark in the text. */
  word: string
  /** The state in the Rules tab, and what a screen reader hears at the mark. */
  sentence: string
  /** Nothing in the text: the mark of its sources says it, or there is nothing to say. */
  unmarked?: true
}

export const CERTAINTY_WORDS: Readonly<Record<RuleCertainty, CertaintyWords>> = {
  read: { symbol: '●', word: 'specs.rules.certainty.read', sentence: 'specs.rules.certainty.readSentence' },
  concluded: { symbol: '≈', word: 'specs.rules.certainty.concluded', sentence: 'specs.rules.certainty.concludedSentence' },
  observed: { symbol: '◉', word: 'specs.rules.certainty.observed', sentence: 'specs.rules.certainty.observedSentence' },
  confirmed: { symbol: '✓', word: 'specs.rules.certainty.confirmed', sentence: 'specs.rules.certainty.confirmedSentence' },
  without_evidence: { symbol: '○', word: 'specs.rules.certainty.without', sentence: 'specs.rules.certainty.withoutSentence' },
}

/** A rule that was given other words after its code was read has evidence, but not for these words: "no evidence" would hide that somebody looked. */
const REWORDED: CertaintyWords = { symbol: '○', word: 'specs.rules.certainty.reworded', sentence: 'specs.rules.certainty.rewordedSentence' }

/** DPH-4: a file, a ticket or a person says it, and no code is named: "no code named" alone would read as if nobody had asked for it. */
export const TOLD: CertaintyWords = { symbol: '◆', word: 'specs.rules.certainty.told', sentence: 'specs.rules.certainty.toldSentence', unmarked: true }

/** #2231: the same two in a project that has no code: that none is named says nothing there. */
const TOLD_WITHOUT_CODE: CertaintyWords = { ...TOLD, sentence: 'specs.rules.certainty.toldNewSentence' }
const NOTHING_NAMED: CertaintyWords = { symbol: '○', word: 'specs.rules.certainty.without', sentence: 'specs.rules.certainty.withoutNewSentence', unmarked: true }

/** DPH-4: the agent named no source for it. Nobody looked for it in the code: "not read in the code" would send the reader there. */
const UNNAMED: CertaintyWords = { ...CERTAINTY_WORDS.concluded, sentence: 'specs.rules.certainty.concludedUnnamedSentence' }

/** #2287: a source stands beside it and says less than it. On a page whose product is not built yet "not read in the code" says nothing. */
const FURTHER: CertaintyWords = { ...CERTAINTY_WORDS.concluded, sentence: 'specs.rules.certainty.concludedFurtherSentence' }

/** QAL-2: it was read in the code, and the code does something else today: "read" beside such a rule was taken for "so it is". */
const READ_EARLIER: CertaintyWords = { symbol: '○', word: 'specs.rules.certainty.readEarlier', sentence: 'specs.rules.certainty.readEarlierSentence' }

/** `isOther`: whether the code does something else today, as far as the project knows (`isOtherRule`). `withoutCode`: the project has none (`FeatureRuleList.withoutCode`). */
export function certaintyWordsOf({ state, evidence, reason }: Pick<FeatureRuleCertainty, 'state' | 'evidence'> & Partial<Pick<FeatureRuleCertainty, 'reason'>>, isOther = false, withoutCode = false): CertaintyWords {
  if (state === 'concluded') return reason && isNoSourceNamed(reason) ? UNNAMED : evidence.told && evidence.pieces === 0 ? FURTHER : withoutCode ? UNNAMED : CERTAINTY_WORDS.concluded
  if (state === 'without_evidence') return evidence.earlierWording > 0 ? REWORDED : evidence.told ? (withoutCode ? TOLD_WITHOUT_CODE : TOLD) : withoutCode ? NOTHING_NAMED : CERTAINTY_WORDS.without_evidence
  return state === 'read' && isOther ? READ_EARLIER : CERTAINTY_WORDS[state]
}

/** Why a rule was concluded, or what was seen of it. DPH-4: that no source was named is said in the reader's language, and not in the document's. */
export const reasonWords = ({ state, reason }: Pick<FeatureRuleCertainty, 'state' | 'reason'>): Words | null =>
  !reason ? null : state === 'observed' ? { key: 'specs.rules.certainty.seen', values: { reason } } : state !== 'concluded' ? null : isNoSourceNamed(reason) ? { key: 'specs.rules.certainty.noSourceNamed' } : { key: 'specs.rules.certainty.why', values: { reason } }

/** Whether something is known that speaks against the rule being what the code does today: a difference, an answer that the code is wrong, new words that wait, changed lines. */
export const isOtherRule = (rule: Pick<FeatureRuleView, 'codeToday' | 'codeWrong'>): boolean => (rule.codeToday ?? []).some(isOtherToday) || Boolean(rule.codeWrong)

/** "42 rules: 30 read, 9 concluded, 3 confirmed", and how many were only seen on a screen (DBR-10) or have nothing to show, when there are any. Without code: "11 rules: 8 concluded, 2 confirmed, 1 neither". */
export const countsWords = (c: RuleCertaintyCounts, withoutCode = false): Words => ({
  key: withoutCode
    ? c.withoutEvidence > 0
      ? 'specs.rules.certainty.countsNewWithout'
      : 'specs.rules.certainty.countsNew'
    : c.observed > 0
      ? c.withoutEvidence > 0
        ? 'specs.rules.certainty.countsObservedWithout'
        : 'specs.rules.certainty.countsObserved'
      : c.withoutEvidence > 0
        ? 'specs.rules.certainty.countsWithout'
        : 'specs.rules.certainty.counts',
  values: { count: rulesIn(c), read: c.read, concluded: c.concluded, observed: c.observed, confirmed: c.confirmed, without: c.withoutEvidence },
})

/** The numbers of a list, once anybody said anything of its rules; null for a feature written by hand and while the switch is off. */
export const markedCounts = (list: Pick<FeatureRuleList, 'certainty'>): RuleCertaintyCounts | null => (list.certainty && isMarked(list.certainty) ? list.certainty : null)

/** The rules of the text that no person has confirmed in the words they have now. */
export const notConfirmed = (rules: readonly FeatureRuleView[]): FeatureRuleView[] => rules.filter((r) => r.inText && r.certainty !== null && r.certainty.state !== 'confirmed')

/**
 * QAL-2: what a rule said when its code was read, while nobody read the code for the words it has now: a decision may have changed it, and
 * the code follows later. Null for a rule that a person confirmed since.
 */
export const wordsOfTheCode = ({ certainty, inText }: Pick<FeatureRuleView, 'certainty' | 'inText'>): string | null => (inText && certainty && certainty.state !== 'confirmed' ? (certainty.evidence.readText ?? null) : null)

/** What a reader should know of a rule's evidence beside its state. */
export function evidenceNotes({ state, evidence }: FeatureRuleCertainty): Words[] {
  const { tests = 0, testsOff = 0 } = evidence
  const onlyTests = evidence.onlyTests ?? (tests > testsOff && tests === evidence.pieces)
  return [
    // DBR-7: a test says what somebody expects, and no routine is named that does it
    ...(onlyTests ? [{ key: 'specs.rules.certainty.onlyTests', values: {} }] : []),
    ...(testsOff > 0 ? [{ key: 'specs.rules.certainty.testsOff', values: { count: testsOff } }] : []),
    ...(evidence.changed > 0 ? [{ key: 'specs.rules.certainty.codeChanged', values: { count: evidence.changed } }] : []),
    ...(evidence.unchecked > 0 ? [{ key: 'specs.rules.certainty.unchecked', values: { count: evidence.unchecked } }] : []),
    // of a rule that a person confirmed since, the old lines are no question any more
    ...(evidence.earlierWording > 0 && state !== 'confirmed'
      ? [evidence.readText ? { key: 'specs.rules.certainty.readWords', values: { text: evidence.readText } } : { key: 'specs.rules.certainty.earlierEvidence', values: { count: evidence.earlierWording } }]
      : []),
  ]
}
