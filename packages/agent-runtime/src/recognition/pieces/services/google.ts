/**
 * Google Document AI: a processor of the customer (Enterprise Document OCR or Form Parser) with the add-ons for handwriting, and for formulas or for boxes
 * to tick, of which it takes one at a time. https://docs.cloud.google.com/document-ai/docs/ocr-add-ons, https://docs.cloud.google.com/document-ai/docs/reference/rest/v1/Document
 */
import { z } from 'zod'
import { notAsDescribed, wordIn } from '../../../agent-memory/service/http.ts'
import type { AskPage, PageAsked } from './kinds.ts'
import { type Box, boxOf, IN_CELL, isIn, leastOf, rowsOf, type ServicePage } from './page.ts'
import { PageNotRead, problemOfPage } from './problems.ts'

// what is 0, false or empty is left out of its answers, and a number of 64 bits is a text
const index = z.union([z.int(), z.string().regex(/^\d{1,15}$/).transform(Number)]).default(0)
const layout = z.object({
  textAnchor: z.object({ textSegments: z.array(z.object({ startIndex: index, endIndex: index })).default([]) }).default({ textSegments: [] }),
  confidence: z.number().min(0).max(1).default(0),
  boundingPoly: z.object({ normalizedVertices: z.array(z.object({ x: z.number().default(0), y: z.number().default(0) })).default([]) }).default({ normalizedVertices: [] }),
})
type Layout = z.output<typeof layout>
const row = z.object({ cells: z.array(z.object({ layout, rowSpan: z.int().min(1).max(500).default(1), colSpan: z.int().min(1).max(500).default(1) })).default([]) })
const answered = z.object({
  document: z.object({
    text: z.string().default(''),
    pages: z.array(z.object({
      lines: z.array(z.object({ layout })).default([]),
      tokens: z.array(z.object({ layout, styleInfo: z.object({ handwritten: z.boolean().default(false) }).optional() })).default([]),
      visualElements: z.array(z.object({ layout, type: z.string().default('') })).default([]),
      tables: z.array(z.object({ layout, headerRows: z.array(row).default([]), bodyRows: z.array(row).default([]) })).default([]),
    })).max(1).default([]),
  }),
})

export async function readAtGoogle(ask: AskPage, { address, place, extras }: { address: string; place: Readonly<Record<string, string | undefined>>; extras: readonly string[] }, { jpeg, width, height }: PageAsked): Promise<ServicePage> {
  const processor = `projects/${place.project}/locations/${place.region}/processors/${place.processor}${place.version === undefined ? '' : `/processorVersions/${place.version}`}`
  const answer = await ask({
    method: 'POST', url: `${address}/v1/${processor}:process`,
    body: {
      skipHumanReview: true, rawDocument: { mimeType: 'image/jpeg', content: Buffer.from(jpeg).toString('base64') },
      processOptions: { ocrConfig: { premiumFeatures: { computeStyleInfo: true, ...(extras.includes('formulas') && { enableMathOcr: true }), ...(extras.includes('ticks') && { enableSelectionMarkDetection: true }) } } },
    },
  })
  if (answer.status !== 200) throw problemIn(answer)
  const read = answered.safeParse(answer.json)
  if (!read.success) throw notAsDescribed('Its answer')
  return pageIn(read.data.document, width, height)
}

/** https://cloud.google.com/apis/design/errors */
function problemIn(answer: Parameters<typeof problemOfPage>[0]): Error {
  const error = answer.json?.error as { status?: unknown; details?: unknown } | undefined
  const reasons = Array.isArray(error?.details) ? error.details.map((one: { reason?: unknown } | null) => wordIn(one?.reason)) : []
  const code = wordIn(error?.status)
  if (reasons.some((reason) => reason === 'PAGE_LIMIT_EXCEEDED' || reason === 'DOCUMENT_SIZE_LIMIT_EXCEEDED')) return new PageNotRead('too_much', `It cannot read this page (${code}).`)
  if (reasons.some((reason) => reason === 'INVALID_IMAGE' || reason === 'UNSUPPORTED_DOCUMENT')) return new PageNotRead('broken', `It cannot read this page (${code}).`)
  return problemOfPage(answer, code)
}

const ELEMENTS: Readonly<Record<string, boolean>> = { filled_checkbox: true, unfilled_checkbox: false }

function pageIn({ text, pages: [page] }: z.output<typeof answered>['document'], width: number, height: number): ServicePage {
  if (!page) return { lines: [], tables: [], formulas: [], ticks: [], signatures: [] }
  // it counts signs, and JavaScript counts halves of some of them
  const signs = /[\u{10000}-\u{10ffff}]/u.test(text) ? [...text] : null
  const textOf = ({ textAnchor }: Layout): string => textAnchor.textSegments.map(({ startIndex, endIndex }) => (signs ? signs.slice(startIndex, endIndex).join('') : text.slice(startIndex, endIndex))).join('')
  const boxIn = ({ boundingPoly: { normalizedVertices } }: Layout): Box | null => (normalizedVertices.length < 3 ? null : boxOf(normalizedVertices.map(({ x, y }) => [x * width, y * height] as const)))
  const from = ({ textAnchor: { textSegments: [first] } }: Layout): number => first?.startIndex ?? -1
  const elements = page.visualElements.flatMap(({ layout: at, type }) => {
    const box = boxIn(at)
    return box ? [{ type, box, certainty: at.confidence * 100, text: textOf(at), from: from(at), to: at.textAnchor.textSegments.at(-1)?.endIndex ?? -1 }] : []
  })
  const formulas = elements.filter(({ type }) => type === 'math_formula')
  const words = page.tokens.flatMap(({ layout: at, styleInfo }) => {
    const [box, start] = [boxIn(at), from(at)]
    // the letters of a formula stand in the text too, as LaTeX
    if (box === null || start < 0 || formulas.some((one) => start >= one.from && start < one.to)) return []
    return [{ text: textOf(at).trim(), box, certainty: at.confidence * 100, isHand: styleInfo?.handwritten === true, at: start }]
  })
  const known = new Set<unknown>()
  const lines = page.lines.map(({ layout: { textAnchor } }) => words.filter((word) => !known.has(word) && textAnchor.textSegments.some(({ startIndex, endIndex }) => word.at >= startIndex && word.at < endIndex) && known.add(word)))
  const ticks = elements.filter(({ type }) => Object.hasOwn(ELEMENTS, type)).map(({ type, box, certainty }) => ({ isOn: ELEMENTS[type]!, box, certainty }))
  return {
    lines: [...lines, ...words.filter((word) => !known.has(word)).map((word) => [word])].map((line) => line.map(({ at: _, ...word }) => word)),
    tables: page.tables.flatMap(({ layout: at, headerRows, bodyRows }) => {
      const box = boxIn(at)
      if (box === null) return []
      const taken = new Set<string>()
      const cells = [...headerRows, ...bodyRows].flatMap(({ cells: inRow }, line) => {
        let column = 0
        return inRow.map(({ layout: cell, rowSpan, colSpan }) => {
          // a cell of a row above can reach down to this one
          while (taken.has(`${line} ${column}`)) column++
          for (let down = 0; down < rowSpan; down++) for (let on = 0; on < colSpan; on++) taken.add(`${line + down} ${column + on}`)
          const inside = boxIn(cell)
          const marks = inside === null ? [] : ticks.filter((tick) => isIn(tick.box, inside)).map(({ isOn }) => (isOn ? IN_CELL.on : IN_CELL.off))
          return { row: line, column, text: [...marks, textOf(cell)].join(' ') }
        })
      })
      return [{ rows: rowsOf(cells), box, certainty: leastOf([at.confidence * 100, ...words.filter((word) => isIn(word.box, box)).map(({ certainty }) => certainty)]) }]
    }),
    formulas: formulas.map(({ text: latex, box, certainty }) => ({ latex: latex.trim().replace(/^\$+|\$+$/g, '').trim(), box, certainty })),
    ticks, signatures: [],
  }
}
