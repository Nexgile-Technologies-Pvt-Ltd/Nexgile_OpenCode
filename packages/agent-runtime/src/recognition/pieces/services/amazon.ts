/**
 * Amazon Textract, AnalyzeDocument: words with their handwriting, tables, boxes to tick and signatures. It reads no formulas.
 * https://docs.aws.amazon.com/textract/latest/dg/API_AnalyzeDocument.html, https://docs.aws.amazon.com/textract/latest/dg/API_Block.html
 */
import { z } from 'zod'
import { notAsDescribed, type ServiceAnswer, wordIn } from '../../../agent-memory/service/http.ts'
import { ServiceProblem } from '../../../agent-memory/service/service.ts'
import type { AskPage, PageAsked } from './kinds.ts'
import { type Box, IN_CELL, rowsOf, type ServicePage, type ServiceWord } from './page.ts'
import { PageNotRead, problemOfPage } from './problems.ts'

const block = z.object({
  Id: z.string(),
  BlockType: z.string(),
  Text: z.string().optional(),
  TextType: z.string().optional(),
  Confidence: z.number().min(0).max(100).default(0),
  Geometry: z.object({ BoundingBox: z.object({ Left: z.number(), Top: z.number(), Width: z.number(), Height: z.number() }) }).optional(),
  Relationships: z.array(z.object({ Type: z.string(), Ids: z.array(z.string()) })).nullish(),
  RowIndex: z.int().min(1).optional(),
  ColumnIndex: z.int().min(1).optional(),
  SelectionStatus: z.string().optional(),
})
type Block = z.output<typeof block>
const answered = z.object({ Blocks: z.array(block).default([]) })

export async function readAtAmazon(ask: AskPage, { address, extras }: { address: string; extras: readonly string[] }, { jpeg, width, height }: PageAsked): Promise<ServicePage> {
  const answer = await ask({
    method: 'POST', url: `${address}/`, headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'Textract.AnalyzeDocument' },
    body: { Document: { Bytes: Buffer.from(jpeg).toString('base64') }, FeatureTypes: ['TABLES', 'SIGNATURES', ...(extras.includes('ticks') ? ['FORMS'] : [])] },
  }, (said) => BUSY.has(typeOf(said)))
  if (answer.status !== 200) throw problemIn(answer)
  const read = answered.safeParse(answer.json)
  if (!read.success) throw notAsDescribed('Its answer')
  return pageIn(read.data.Blocks, width, height)
}

const BUSY = new Set(['ProvisionedThroughputExceededException', 'ThrottlingException', 'LimitExceededException'])
const NO_KEY = new Set(['AccessDeniedException', 'UnrecognizedClientException', 'InvalidSignatureException', 'ExpiredTokenException', 'IncompleteSignatureException', 'MissingAuthenticationTokenException'])
/** `com.amazonaws.textract#BadDocumentException`, or without what stands before the last word. */
const typeOf = ({ json }: Pick<ServiceAnswer, 'json'>): string => wordIn(String(json?.__type ?? '').split('#').at(-1))
/** Nearly everything is a 400 there, and its type says what it is. */
function problemIn(answer: Parameters<typeof problemOfPage>[0]): Error {
  const type = typeOf(answer)
  if (type === 'DocumentTooLargeException') return new PageNotRead('too_much', `It cannot read this page (${type}).`)
  if (type === 'BadDocumentException' || type === 'UnsupportedDocumentException') return new PageNotRead('broken', `It cannot read this page (${type}).`)
  if (BUSY.has(type)) return new ServiceProblem('busy', `It asks for patience (${answer.status}, ${type}).`)
  if (NO_KEY.has(type)) return new ServiceProblem('key', `It does not take the key, or whoever has it may not read pages there (${answer.status}, ${type}).`)
  return problemOfPage(answer, type)
}

function pageIn(blocks: readonly Block[], width: number, height: number): ServicePage {
  const byId = new Map(blocks.map((one) => [one.Id, one]))
  const boxIn = ({ Geometry }: Block): Box | null => {
    if (!Geometry) return null
    const { Left, Top, Width, Height } = Geometry.BoundingBox
    return { left: Left * width, top: Top * height, right: (Left + Width) * width, bottom: (Top + Height) * height }
  }
  const childrenOf = ({ Relationships }: Block): Block[] => (Relationships ?? []).filter(({ Type }) => Type === 'CHILD').flatMap(({ Ids }) => Ids.flatMap((id) => byId.get(id) ?? []))
  const wordOf = (one: Block): ServiceWord[] => {
    const box = boxIn(one)
    return box === null || one.BlockType !== 'WORD' || !one.Text ? [] : [{ text: one.Text, box, certainty: one.Confidence, isHand: one.TextType === 'HANDWRITING' }]
  }
  const of = <T>(type: string, each: (one: Block, box: Box) => T): T[] => blocks.flatMap((one) => {
    const box = one.BlockType === type ? boxIn(one) : null
    return box === null ? [] : [each(one, box)]
  })
  return {
    lines: blocks.filter(({ BlockType }) => BlockType === 'LINE').map((line) => childrenOf(line).flatMap(wordOf)),
    tables: of('TABLE', (table, box) => {
      const cells = childrenOf(table).filter(({ BlockType }) => BlockType === 'CELL')
      const inside = cells.map((cell) => ({ row: (cell.RowIndex ?? 1) - 1, column: (cell.ColumnIndex ?? 1) - 1, parts: childrenOf(cell) }))
      return {
        rows: rowsOf(inside.map(({ row, column, parts }) => ({ row, column, text: parts.map((part) => (part.BlockType === 'SELECTION_ELEMENT' ? (part.SelectionStatus === 'SELECTED' ? IN_CELL.on : IN_CELL.off) : part.Text ?? '')).join(' ') }))),
        box, certainty: Math.min(table.Confidence, ...inside.flatMap(({ parts }) => parts.map(({ Confidence }) => Confidence))),
      }
    }),
    formulas: [],
    ticks: of('SELECTION_ELEMENT', ({ SelectionStatus, Confidence }, box) => ({ isOn: SelectionStatus === 'SELECTED', box, certainty: Confidence })),
    signatures: of('SIGNATURE', ({ Confidence }, box) => ({ box, certainty: Confidence })),
  }
}
