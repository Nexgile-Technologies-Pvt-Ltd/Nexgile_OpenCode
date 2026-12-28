/** Wrong on purpose. A long list only answers whether something is in it: it has no value to look at. */
import { kept, text, workflow } from '@nexgile/adk'

const seen = kept('seen', { entries: text({ maxLength: 40 }), keep: '90d' })

export const wrong = workflow('wrong', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.letterId }, input: { letterId: 'text' }, kept: [seen], deadline: '1d' }, (w) => {
  const before = w.remember('seen-before', seen, { put: w.input.letterId })
  // tsc: TS2339 Property 'value' does not exist on type 'NamedExpr<{ wasThere: BooleanExpr; }>'.
  w.end('done', { message: `It is number ${before.output.value}.` })
})
