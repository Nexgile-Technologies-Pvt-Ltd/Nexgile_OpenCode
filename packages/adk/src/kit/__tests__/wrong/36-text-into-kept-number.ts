/** Wrong on purpose. The value that is kept is a number, and a text is written into it. */
import { kept, workflow } from '@nexgile/adk'

const lastLetter = kept('last-letter', { holds: 'integer', keep: '400d' })

export const wrong = workflow('wrong', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.letterId }, input: { letterId: 'text' }, kept: [lastLetter], deadline: '1d' }, (w) => {
  // tsc: TS2322 Type 'TextExpr<string>' is not assignable to type
  w.remember('keep-last', lastLetter, { set: w.input.letterId })
})
