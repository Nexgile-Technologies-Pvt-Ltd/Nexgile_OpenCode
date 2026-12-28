/** Wrong on purpose. A template of Word becomes a file of Word or a PDF, and no table. */
import { template, workflow } from '@nexgile/adk'

const letter = template('claim.docx', new Uint8Array())

export const wrong = workflow('wrong', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.order }, input: { order: 'text' }, deadline: '1d' }, (w) => {
  // tsc: TS2769 Type '"xlsx"' is not assignable to type '"docx" | "pdf"
  w.writeFile('table', { name: 'Claim', template: letter, with: { order: w.input.order }, as: 'xlsx' })
})
