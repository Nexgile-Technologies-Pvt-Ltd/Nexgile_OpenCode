/**
 * Azure Document Intelligence, the model prebuilt-layout: words with their handwriting, tables, boxes to tick and formulas.
 * https://learn.microsoft.com/rest/api/aiservices/document-models/analyze-document, https://learn.microsoft.com/azure/ai-services/document-intelligence/concept/add-on-capabilities
 */
import { z } from 'zod'
import { type ServiceRequest, notAsDescribed, wordIn } from '../../../agent-memory/service/http.ts'
import { ServiceProblem } from '../../../agent-memory/service/service.ts'
import type { AskPage, PageAsked } from './kinds.ts'
import { type Box, boxOf, IN_CELL, isIn, leastOf, rowsOf, type ServicePage } from './page.ts'
import { PageNotRead, problemOfPage } from './problems.ts'

const VERSION = '2024-11-30'
/** It takes a second or two for a page. Its header Retry-After says when to look, and this holds without one. */
const LOOK_AFTER_MS = 1_000

const span = z.object({ offset: z.int().min(0), length: z.int().min(0) })
type Span = z.output<typeof span>
const polygon = z.array(z.number()).min(6).max(400)
const sure = z.number().min(0).max(1)
const analysis = z.object({
  content: z.string().default(''),
  pages: z.array(z.object({
    width: z.number().positive(),
    height: z.number().positive(),
    words: z.array(z.object({ content: z.string(), polygon: polygon.optional(), span, confidence: sure })).default([]),
    lines: z.array(z.object({ spans: z.array(span) })).default([]),
    selectionMarks: z.array(z.object({ state: z.string(), polygon: polygon.optional(), confidence: sure })).default([]),
    formulas: z.array(z.object({ value: z.string(), polygon: polygon.optional(), confidence: sure })).default([]),
  })).max(1),
  tables: z.array(z.object({
    cells: z.array(z.object({ rowIndex: z.int().min(0), columnIndex: z.int().min(0), content: z.string() })),
    boundingRegions: z.array(z.object({ polygon })).default([]),
  })).default([]),
  styles: z.array(z.object({ isHandwritten: z.boolean().optional(), spans: z.array(span) })).default([]),
})

export async function readAtAzure(ask: AskPage, { address, extras }: { address: string; extras: readonly string[] }, { jpeg, width, height }: PageAsked, wait: (ms: number) => Promise<void>): Promise<ServicePage> {
  const features = extras.includes('formulas') ? '&features=formulas' : ''
  const began = await ask({ method: 'POST', url: `${address}/documentintelligence/documentModels/prebuilt-layout:analyze?_overload=analyzeDocument&api-version=${VERSION}&stringIndexType=utf16CodeUnit${features}`, body: { base64Source: Buffer.from(jpeg).toString('base64') } })
  if (began.status !== 202) throw problemIn(began)
  const where = resultAt(began.headers.get('operation-location'), address)
  for (;;) {
    await wait(waitOf(began.headers))
    const answer = await ask({ method: 'GET', url: where } satisfies ServiceRequest)
    if (answer.status !== 200) throw problemIn(answer)
    const { status, error, analyzeResult } = answer.json ?? {}
    if (status === 'notStarted' || status === 'running') continue
    if (status === 'failed' || status === 'canceled' || status === 'skipped') throw codeOf(error) === 'InternalServerError' ? new ServiceProblem('away', 'It answers that something is wrong there.') : new PageNotRead('broken', `It cannot read this page (${codeOf(error)}).`)
    if (status !== 'succeeded') throw notAsDescribed('Its answer')
    const read = analysis.safeParse(analyzeResult)
    if (!read.success) throw notAsDescribed('Its answer')
    return pageIn(read.data, width, height)
  }
}

/** The result stands at the same server. An answer that names another one gets no key. */
function resultAt(said: string | null, address: string): string {
  const url = said === null ? null : URL.parse(said)
  if (url === null || url.origin !== new URL(address).origin) throw notAsDescribed('The place of its result')
  return url.href
}
const waitOf = (headers: Headers): number => {
  const seconds = Number(headers.get('retry-after') ?? '')
  return seconds > 0 && seconds <= 10 ? seconds * 1000 : LOOK_AFTER_MS
}

function codeOf(error: unknown): string {
  let at = error
  let code = ''
  // the inner one says more: InvalidRequest, and inside it InvalidContentDimensions
  for (let deep = 0; deep < 5 && typeof at === 'object' && at !== null; deep++) {
    code = wordIn((at as { code?: unknown }).code) || code
    at = (at as { innererror?: unknown }).innererror
  }
  return code
}
/** https://learn.microsoft.com/azure/ai-services/document-intelligence/how-to-guides/resolve-errors */
const TOO_MUCH = new Set(['InvalidContentLength', 'InvalidContentDimensions'])
const BROKEN = new Set(['InvalidContent', 'UnsupportedContent', 'UnsupportedMediaType'])
const problemIn = (answer: Parameters<typeof problemOfPage>[0]): Error => {
  const code = codeOf(answer.json?.error)
  if (answer.status === 400 && (TOO_MUCH.has(code) || BROKEN.has(code))) return new PageNotRead(TOO_MUCH.has(code) ? 'too_much' : 'broken', `It cannot read this page (${code}).`)
  return problemOfPage(answer, code)
}

function pageIn({ pages, tables, styles }: z.output<typeof analysis>, width: number, height: number): ServicePage {
  const [page] = pages
  if (!page) return { lines: [], tables: [], formulas: [], ticks: [], signatures: [] }
  // a picture has its places in dots, and a service that has made it smaller has dots of its own
  const [wide, high] = [width / page.width, height / page.height]
  const placeOf = (points: readonly number[]): Box => boxOf(Array.from({ length: Math.floor(points.length / 2) }, (_, i) => [points[2 * i]! * wide, points[2 * i + 1]! * high] as const))
  const byHand = styles.filter(({ isHandwritten }) => isHandwritten === true).flatMap(({ spans }) => spans)
  const holds = (outer: readonly Span[], { offset, length }: Span): boolean => outer.some((one) => one.offset <= offset && offset + length <= one.offset + one.length)
  const words = page.words.flatMap(({ content, polygon: points, span: at, confidence }) => (points === undefined || content === ':formula:' ? [] : [{ text: content, box: placeOf(points), certainty: confidence * 100, isHand: holds(byHand, at), at }]))
  const known = new Set<unknown>()
  const lines = page.lines.map(({ spans }) => words.filter((word) => !known.has(word) && holds(spans, word.at) && known.add(word)))
  return {
    lines: [...lines, ...words.filter((word) => !known.has(word)).map((word) => [word])].map((line) => line.map(({ at: _, ...word }) => word)),
    tables: tables.flatMap(({ cells, boundingRegions: [region] }) => {
      if (!region) return []
      const box = placeOf(region.polygon)
      const rows = rowsOf(cells.map(({ rowIndex, columnIndex, content }) => ({ row: rowIndex, column: columnIndex, text: content.replaceAll(':unselected:', IN_CELL.off).replaceAll(':selected:', IN_CELL.on).replaceAll(':formula:', '') })))
      return [{ rows, box, certainty: leastOf(words.filter((word) => isIn(word.box, box)).map(({ certainty }) => certainty)) }]
    }),
    formulas: page.formulas.flatMap(({ value, polygon: points, confidence }) => (points === undefined ? [] : [{ latex: value, box: placeOf(points), certainty: confidence * 100 }])),
    ticks: page.selectionMarks.flatMap(({ state, polygon: points, confidence }) => (points === undefined ? [] : [{ isOn: state === 'selected', box: placeOf(points), certainty: confidence * 100 }])),
    signatures: [],
  }
}
