/** OLD-3: what a rule becomes after an answer (`@nexgile/spec-model/rule-verdicts` says how it goes on), and after a person's word. */
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { afterReading, afterRewriting, isRuleText, type RuleReading } from '@nexgile/spec-model/rule-verdicts'
import { wordingKey } from '../rule-certainty.ts'
import { courseOf, withCourse, type StoredVersion, type VerdictRow } from './store.ts'

const mask = (text: string, max: number) => Array.from(redactSecretsInText(text)).slice(0, max).join('')

export interface ReadAt {
  at: Date
  /** The commit whose code was read. */
  commit: string | null
  /** People confirmed the words. */
  isConfirmed: boolean
  /** What a reader that could not tell asked for is in the code. */
  found: boolean
}

/** A rule after a reader's answer; null: the answer says nothing usable of it. */
export function withReading(row: VerdictRow, reading: RuleReading | null, o: ReadAt): VerdictRow {
  const next = withCourse(row, afterReading(courseOf(row), reading, o))
  if (!reading) return next
  const said: Omit<StoredVersion, 'text'> = { verdict: reading.verdict, says: mask(reading.says, 600), why: mask(reading.why, 600), needs: reading.needs === null ? null : mask(reading.needs, 400), at: o.at.toISOString() }
  return withPlace({ ...next, verdict: reading.verdict, needs: said.needs, commitSha: o.commit ?? row.commitSha, checkedAt: o.at, versions: row.versions.map((v, i) => (i === row.versions.length - 1 ? { ...v, ...said } : v)) })
}

/** A rule after an answer that should have written it again; null, or words that are no single rule: it did not. */
export function withRewriting(row: VerdictRow, text: string | null): VerdictRow {
  const words = text !== null && isRuleText(text) ? mask(text, 4_000) : null
  const next = withCourse(row, afterRewriting(courseOf(row), words))
  if (words === null || wordingKey(words) === row.wordingKey) return next
  // what was read of the words before says nothing of these
  return { ...next, text: words, wordingKey: wordingKey(words), verdict: null, needs: null, versions: [...row.versions, { text: words, verdict: null, says: '', why: '', needs: null, at: null }] }
}

/** What has to happen outside of the check once it is over: words that are not the rule's own go into its document, and a confirmed rule becomes an open point. */
function withPlace(row: VerdictRow): VerdictRow {
  const toPlace = row.state === 'agrees' && row.wordingKey !== row.beforeKey ? 'suggestion' : row.state === 'person' && row.reason === 'confirmed' ? 'point' : null
  return { ...row, toPlace }
}

/** A person says which of the texts the rule keeps. */
export function withDecision(row: VerdictRow, version: number, by: string, at: Date): VerdictRow {
  const { text, verdict } = row.versions[version]!
  // the first text is the rule as it stands, also when a word of it was exchanged since (OLD-6)
  const key = wordingKey(text) === wordingKey(row.versions[0]!.text) ? row.beforeKey : wordingKey(text)
  return { ...row, state: 'decided', text, wordingKey: key, verdict, decidedBy: by, decidedAt: at, placeError: null, toPlace: key === row.beforeKey ? null : 'suggestion' }
}
