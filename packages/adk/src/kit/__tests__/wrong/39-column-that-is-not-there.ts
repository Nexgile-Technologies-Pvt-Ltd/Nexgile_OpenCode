/** Wrong on purpose. A table has columns of the fields that its entries have. */
import { list, workflow } from '@nexgile/adk'

export const wrong = workflow('wrong', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.order }, input: { order: 'text', lines: list({ part: 'text', pieces: 'integer' }) }, deadline: '1d' }, (w) => {
  // tsc: TS2769 Type '"price"' is not assignable to type '"part" | "pieces"'.
  w.writeFile('table', { name: 'Parts', rows: w.input.lines, columns: [{ field: 'part' }, { field: 'price' }] })
})
