import { type FormField, readAnswer } from '@nexgile/agent-spec/answers'
import type { Times } from '../../runs/times.ts'
import type { Question } from '../words.ts'
import { Values } from './Values.tsx'

/** A form as somebody has filled it in, with the names of its fields. */
export function Filled({ answer, fields, times }: { answer: Question['answer']; fields: readonly FormField[]; times: Times }) {
  // without its files: where the number of one stands, `Values` has the file
  const read = readAnswer(fields, answer, [], (at) => times.moment(at))
  return <Values value={read} fields={{ titles: Object.fromEntries(fields.map(({ name, title }) => [name, title])), forms: Object.fromEntries(fields.flatMap(({ name, kind, currency }) => (kind === 'decimal' ? [[name, { format: kind, currency, currencyField: null }]] : []))) }} times={times} />
}
