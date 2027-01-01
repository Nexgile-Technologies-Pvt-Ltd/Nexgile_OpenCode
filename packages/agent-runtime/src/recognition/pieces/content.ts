/** What a thing on a page says, as a program sends it (BLD-4): `pieceContentSchema` takes all that a reader can have found, and `saidContentSchema` what a person says that stands there. */
import { dayIn } from '@nexgile/text-recognition/pieces/day'
import type { PieceContent } from '@nexgile/text-recognition/pieces/piece'
import { z } from 'zod'

const MOST = { text: 20_000, cell: 2_000, rows: 1_000, cells: 200 } as const

function schemaWith(text: z.ZodType<string>, cell: z.ZodType<string>): z.ZodType<PieceContent> {
  const cells = z.array(cell).max(MOST.cells)
  return z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('print'), text }),
    z.strictObject({ kind: z.literal('handwriting'), text, isCrossedOut: z.literal(true).optional() }),
    z.strictObject({ kind: z.literal('table'), rows: z.array(cells).max(MOST.rows) }),
    z.strictObject({ kind: z.literal('formula'), latex: text }),
    z.strictObject({
      kind: z.literal('chart'),
      chart: z.strictObject({
        form: z.enum(['bars', 'lines', 'pie', 'other']), title: cell, series: cells, scale: z.enum(['axis', 'percent', 'none']),
        rows: z.array(z.strictObject({ name: cell, values: z.array(z.number().nullable()).max(MOST.cells) })).max(MOST.rows),
      }),
    }),
    z.strictObject({ kind: z.literal('stamp'), text, day: z.string().nullable() }),
    z.strictObject({ kind: z.literal('signature'), isThere: z.boolean() }),
    z.strictObject({ kind: z.literal('picture'), text }),
    z.strictObject({ kind: z.literal('tick'), isOn: z.boolean(), text }),
  ]) as z.ZodType<PieceContent>
}

export const pieceContentSchema = schemaWith(z.string().max(100_000), z.string().max(100_000))

/** Two signs that nobody sees are letters in some writings. */
const SEEN = /^(?:[^\p{Cc}\p{Cf}\p{Cs}]|[\n\u200c\u200d])*$/u
const seen = (most: number, clean: (text: string) => string) => z.string().max(most).transform(clean).pipe(z.string().regex(SEEN, 'has signs in it that nobody can see'))
const lines = (text: string): string => text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[^\S\n]+/g, ' ').trim()).join('\n').trim()
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export const saidContentSchema = schemaWith(seen(MOST.text, lines), seen(MOST.cell, oneLine)).superRefine((content, ctx) => {
  const wrong = (path: Array<string | number>, message: string): void => void ctx.addIssue({ code: 'custom', path, message, input: undefined })
  if (content.kind === 'stamp' && content.day !== null && dayIn(content.day) !== content.day) wrong(['day'], 'is not a day such as 2027-12-31')
  if ((content.kind === 'print' || content.kind === 'handwriting') && content.text === '') wrong(['text'], 'is empty: say that nothing stands there')
  if (content.kind === 'formula' && content.latex === '') wrong(['latex'], 'is empty: say that nothing stands there')
  if (content.kind === 'chart') {
    const at = content.chart.rows.findIndex(({ values }) => values.length !== content.chart.series.length)
    if (at >= 0) wrong(['chart', 'rows', at, 'values'], 'has not as many values as the chart has colours')
  }
})
