/** The cases of a rule in plain words (CMP-4): "When Amount is at least 1,000 EUR: Delivery is free: yes." */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { formatList, formatNumber } from '../format'
import * as v from '../studio/changes/values'
import { speakerOf } from '../studio/changes/phrase'
import { amountWords } from '../studio/ontology/questions/asked-words'
import type { Fields } from '../studio/ontology/questions/form-parts'
import { dataFieldsOf, fieldWords, type DataField } from './write/data-fields'
import { casesOf, conditionOf } from './write/rule-cases'

/** So many cases are said in the head of the entry. All of them stand below, field by field. */
const SAID = 6

/** A value as people write it: an amount with its currency, a day, yes or no. */
function valueWords(t: TFunction, value: unknown, schema: DataSchema): string {
  const say = speakerOf(t, 'action')
  if (schema.type === 'string' && schema.format === 'decimal') return [amountWords(String(value)), schema.currency].filter(Boolean).join(' ')
  if (schema.type === 'integer') return amountWords(String(value))
  if (schema.type === 'string' && schema.format === 'date') return v.day(value as Json, say)
  return v.any(value as Json, say)
}
function conditionWords(t: TFunction, name: string, cell: unknown, field: DataField): string | null {
  const { how, text } = conditionOf(field.name, cell, field.schema)
  if (how === 'any') return null
  const said = how === 'text' ? v.cell(cell as Json, speakerOf(t, 'action')) : valueWords(t, how === 'is' ? cell : how === 'isNot' ? text : Object.values(cell as Record<string, unknown>)[0], field.schema)
  return how === 'text' ? t('companyMap.plain.ruleWhen', { name, how: t('studio.map.questions.condition.op.is'), value: said }) : t('companyMap.plain.ruleWhen', { name, how: t(`studio.map.questions.condition.op.${how}`), value: said })
}

/** Null: no case says anything yet, or the rule decides in another way than with cases that the form shows. */
export function casesInWords(t: TFunction, content: Fields): string[] | null {
  const cases = casesOf(content)
  if (cases === null) return null
  const [needs, gives] = [dataFieldsOf(content.input) ?? [], dataFieldsOf(content.output) ?? []]
  const results = (then: Fields) => formatList(gives.flatMap((field, at) => (then[field.name] === undefined ? [] : [t('companyMap.plain.ruleThen', { name: fieldWords(t, field, at + 1), value: valueWords(t, then[field.name], field.schema).replace(/\.$/, '') })])))
  const rows = cases.rows.filter(({ when, then }) => Object.keys(when).length + Object.keys(then).length > 0)
  if (rows.length === 0 && cases.otherwise === null) return null
  const more = rows.length - SAID
  return [
    ...rows.slice(0, SAID).map(({ when, then }) => {
      const conditions = needs.flatMap((field, at) => conditionWords(t, fieldWords(t, field, at + 1), when[field.name], field) ?? [])
      return t(conditions.length > 0 ? 'companyMap.plain.ruleCase' : 'companyMap.plain.ruleCaseAlways', { when: formatList(conditions), then: results(then) || t('companyMap.plain.ruleNothing') })
    }),
    ...(more > 0 ? [t('companyMap.plain.ruleMore', { count: more, number: formatNumber(more) })] : []),
    ...(cases.otherwise !== null ? [t('companyMap.plain.ruleOtherwise', { then: results(cases.otherwise) || t('companyMap.plain.ruleNothing') })] : []),
    ...(rows.length > 1 ? [t(cases.fits === 'first' ? 'companyMap.plain.ruleFirst' : 'companyMap.plain.ruleOne')] : []),
  ]
}
