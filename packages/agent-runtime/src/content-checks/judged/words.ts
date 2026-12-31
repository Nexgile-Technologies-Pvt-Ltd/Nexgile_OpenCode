/** What whoever wrote a text reads when a sentence of it is against a rule in words, and it does not get in: the rule, how bad it is, their own sentence, and what they can do. */
import { nameOfRuleIn } from '@nexgile/agent-spec/content-rules'
import { SEVERITY_WORDS } from '@nexgile/agent-spec/own-questions'
import type { JudgedFinding } from '../../contracts/index.ts'
import { languageOf } from '../harm/says.ts'
import type { ContentNote } from '../note.ts'

const SHOWN = 300
const short = (sentence: string): string => (sentence.length > SHOWN ? `${sentence.slice(0, SHOWN).toWellFormed()}…` : sentence)

/** The rules that refuse it, each with its sentence. */
export const brokenIn = ({ checks = [] }: Pick<ContentNote, 'checks'>): Array<JudgedFinding & { name: string }> => checks.flatMap(({ check, says, judged }) => (judged && says === 'refuse' ? [{ ...judged, name: check }] : []))

/** Null: no rule in words refuses it. `said`: the text, whose language the answer has. The words may go back to whoever wrote them, and into no log and no list. */
export function saysToWriter(note: Pick<ContentNote, 'checks'>, said: string): string | null {
  const broken = brokenIn(note)
  if (broken.length === 0) return null
  if (languageOf(said) === 'de') {
    const which = broken.map(({ name, severity, sentence }) => `Dieser Satz verstößt gegen die Regel „${nameOfRuleIn(name, 'de')}“ (${SEVERITY_WORDS.de[severity]}): „${short(sentence)}“`)
    return `${which.join(' ')} Schreiben Sie es anders oder lassen Sie es weg, und senden Sie es noch einmal.`
  }
  const which = broken.map(({ name, severity, sentence }) => `This sentence is against the rule “${name}” (${SEVERITY_WORDS.en[severity]}): “${short(sentence)}”`)
  return `${which.join(' ')} Say it in another way, or leave it out, and send it again.`
}

/** The same without the sentence, for a list that others read too. */
export const saysBroken = (note: Pick<ContentNote, 'checks'>): string | null => {
  const broken = brokenIn(note)
  return broken.length === 0 ? null : `The rules of the area do not let it in, because a sentence is against ${broken.map(({ name, severity }) => `"${name}" (${SEVERITY_WORDS.en[severity]})`).join(' and ')}.`
}

/** The rules in words that hold a text back, as they are written: whoever has written it can write it in another way. Not why the judge thinks so, which is for people. */
export const rulesBehind = (note: Pick<ContentNote, 'checks'>): string =>
  [...new Map((note.checks ?? []).flatMap(({ check, says, judged }) => (judged && (says === 'refuse' || says === 'ask') ? [[check, judged.question === null ? ` The rule "${check}" says: ${judged.rule}` : ` What is against "${check}": ${judged.rule}`] as const] : []))).values()].join('')
