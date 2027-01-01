/** What a rule for texts is called that found something (GRD-4, docs/agents/checks-by-a-model.md), and how an address names it. */
import { CONTENT_HARMS, CONTENT_SHAPES, isQuestionId, nameOfQuestion } from '@nexgile/agent-spec/content'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

const MARKS = ['coded_part', 'foreign_sign', 'invisible_characters', 'speaks_to_model', 'unseen_text'] as const
const known = <T extends string>(all: readonly T[], word: string): T | undefined => all.find((one) => one === word)

/** `Promises a gain`, `Account numbers (IBAN)`, `Discounts`. */
export function nameOfRule({ t, language }: Pick<Texts, 't' | 'language'>, { what, rule }: { what: string; rule: string }): string {
  const [shape, mark, harm] = [known(CONTENT_SHAPES, rule), known(MARKS, rule), known(CONTENT_HARMS, rule)]
  // one that a newer Runtime knows stands there as it came
  if (what === 'rule' && isQuestionId(rule)) return nameOfQuestion(rule, language)
  if (what === 'value' && shape) return t(`content.kind.${shape}`)
  if (what === 'mark' && mark) return t(`content.mark.${mark}`)
  if (what === 'harm' && harm) return t(`content.harm.${harm}`)
  return visible(rule)
}

/** Of a kind of value, a mark or a question, by its id alone. */
export const nameOfAny = (texts: Pick<Texts, 't' | 'language'>, id: string): string => {
  const what = isQuestionId(id) ? 'rule' : known(CONTENT_SHAPES, id) ? 'value' : known(MARKS, id) ? 'mark' : 'own'
  return nameOfRule(texts, { what, rule: id })
}

/** As the filter of the runs asks for them: `rule/promises-return`. */
export const keyOfRule = ({ what, rule }: { what: string; rule: string }): string => `${what}/${rule}`
export function ruleOfKey(key: string): { what: string; rule: string } {
  const at = key.indexOf('/')
  return { what: key.slice(0, at), rule: key.slice(at + 1) }
}
