/**
 * The made-up services that read pages (BLD-4), as strict as the real ones: what their documents forbid is refused with the status and the word of the
 * vendor, and what they leave out of an answer is left out here too. Read on 31 December 2026:
 * - Azure Document Intelligence 2024-11-30: https://learn.microsoft.com/rest/api/aiservices/document-models/analyze-document,
 *   https://learn.microsoft.com/azure/ai-services/document-intelligence/how-to-guides/resolve-errors
 * - Google Document AI v1: https://docs.cloud.google.com/document-ai/docs/reference/rest/v1/projects.locations.processors/process,
 *   https://docs.cloud.google.com/document-ai/docs/ocr-add-ons
 * - Amazon Textract: https://docs.aws.amazon.com/textract/latest/dg/API_AnalyzeDocument.html
 *
 * What stands on a page a test says (`says`), in one form for all three.
 */
import type { Fetch } from '../http/index.ts'
import type { MadeUpService } from './key-services.ts'
import { answered, type Faults, googleError, hostAsked, leadsTo, madeUpAws, madeUpAzure, madeUpGoogle, serve } from './made-up-cloud-sign-in.ts'
import { Refused, refuseUnless } from './made-up-sessions.ts'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A part of the page: left, top, width and height, each from 0 to 1. */
export type PartOfPage = readonly [left: number, top: number, width: number, height: number]
export interface MadeUpWord {
  text: string
  at: PartOfPage
  /** 0 to 1. */
  sure: number
  isHand?: boolean
}
export interface MadeUpPage {
  lines: MadeUpWord[][]
  /** `cells`: row by row. A word of a cell stands in `lines` too. `isOn`: there is a box to tick in the cell. */
  tables?: Array<{ at: PartOfPage; rows: Array<Array<{ text: string; isOn?: boolean }>> }>
  formulas?: Array<{ latex: string; at: PartOfPage; sure: number }>
  ticks?: Array<{ isOn: boolean; at: PartOfPage; sure: number }>
  signatures?: Array<{ at: PartOfPage; sure: number }>
}
export const EMPTY_PAGE: MadeUpPage = { lines: [] }

export interface PageFaults extends Faults {
  /** Azure works so many looks long. */
  looks: number
  /** Azure has taken the page, and could not read it. */
  fails: { code: string; inner?: string } | null
  /** It answers this in place of its own. */
  says: ((body: Json) => unknown) | null
}
export interface MadeUpPageService {
  service: MadeUpService
  does: PageFaults
  /** What stands on the picture that somebody sends. */
  says: (picture: Uint8Array) => MadeUpPage
  /** The pictures that came. */
  pictures: Uint8Array[]
  /** The setting with which an area uses it: with the key, and with the role of the machine. `isDirect`: with the address of this machine. */
  setting(options?: { isMachine?: boolean; isDirect?: boolean }): Json
  /** The key that belongs to `setting()`. */
  key: string
  fetch: Fetch
  env: Record<string, string>
  takeBack(): void
}
const noFaults = (): PageFaults => ({ next: [], looks: 1, fails: null, says: null })

/** The size that stands in the head of a JPEG. Null: it is none. */
function sizeOf(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const mark = bytes[at + 1]!
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { height: (bytes[at + 5]! << 8) | bytes[at + 6]!, width: (bytes[at + 7]! << 8) | bytes[at + 8]! }
    at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!)
  }
  return null
}
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

// -------------------------------------------------------------------------------------------------------------------------------- Microsoft

const AZURE_HOST = 'acme.cognitiveservices.azure.com'
const AZURE_KEY = 'made-up-document-key'

export function madeUpDocumentIntelligence(): MadeUpPageService {
  const does = noFaults()
  const cloud = madeUpAzure({ audience: 'https://cognitiveservices.azure.com' })
  const pictures: Uint8Array[] = []
  const results = new Map<string, { page: MadeUpPage; size: { width: number; height: number }; features: string[]; looks: number }>()
  let last = 0
  const made: MadeUpPageService = {
    does, pictures, says: () => EMPTY_PAGE, key: AZURE_KEY, takeBack: cloud.takeBack,
    setting: ({ isMachine = false, isDirect = false } = {}) => ({ address: isDirect ? service.url : `https://${AZURE_HOST}`, signIn: isMachine ? 'machine' : 'key', ...(!isMachine && { key: { named: 'page-key' } }), priceOf1000: '16.00', pagesLeaveTheNetwork: true }),
    get service() { return service },
    get fetch() { return leadsTo(service) },
    get env() { return cloud.env(service.url) },
  }
  const invalid = (is: boolean, code: string, message: string): void => refuseUnless(is, 400, code, message)
  const service = serve(does, (asked, url, body) => {
    const signedIn = cloud.signsIn(asked, url, body)
    if (signedIn !== undefined) return signedIn
    const { method, headers } = asked
    if (headers['ocp-apim-subscription-key'] === undefined) cloud.check(asked, url)
    else refuseUnless(headers['ocp-apim-subscription-key'] === AZURE_KEY, 401, '401', 'Access denied due to invalid subscription key or wrong API endpoint.')
    refuseUnless(url.searchParams.get('api-version') === '2024-11-30' || method === 'GET', 404, 'NotFound', 'Resource not found')
    const result = /^\/documentintelligence\/documentModels\/prebuilt-layout\/analyzeResults\/([0-9a-f-]+)$/.exec(url.pathname)
    if (method === 'GET' && result) {
      const one = results.get(result[1]!)
      refuseUnless(one !== undefined, 404, 'NotFound', 'The requested result was not found.')
      const times = { createdDateTime: '2026-12-31T08:00:00Z', lastUpdatedDateTime: '2026-12-31T08:00:01Z' }
      if (one!.looks-- > 0) return { status: one!.looks % 2 === 0 ? 'running' : 'notStarted', ...times }
      if (does.fails) return { status: 'failed', ...times, error: { code: does.fails.code, message: 'Made up', ...(does.fails.inner && { innererror: { code: does.fails.inner, message: 'Made up' } }) } }
      return { status: 'succeeded', ...times, analyzeResult: does.says?.(body) ?? analysisOf(one!.page, one!.size, one!.features) }
    }
    refuseUnless(url.pathname === '/documentintelligence/documentModels/prebuilt-layout:analyze' && method === 'POST', 404, 'NotFound', 'Resource not found')
    refuseUnless(headers['content-type'] === 'application/json', 415, 'UnsupportedMediaType', 'The content type is not supported.')
    const allowed = ['_overload', 'api-version', 'pages', 'locale', 'stringIndexType', 'features', 'queryFields', 'outputContentFormat', 'output']
    invalid([...url.searchParams.keys()].every((name) => allowed.includes(name)), 'InvalidArgument', 'Invalid argument.')
    invalid(['textElements', 'unicodeCodePoint', 'utf16CodeUnit'].includes(url.searchParams.get('stringIndexType') ?? 'textElements'), 'InvalidParameter', 'The parameter stringIndexType is invalid')
    const features = (url.searchParams.get('features') ?? '').split(',').filter((one) => one !== '')
    invalid(features.every((one) => ['ocrHighResolution', 'languages', 'barcodes', 'formulas', 'keyValuePairs', 'styleFont', 'queryFields'].includes(one)), 'InvalidParameter', 'The parameter features is invalid')
    invalid(Object.keys(body).length === 1 && (typeof body.base64Source === 'string') !== (typeof body.urlSource === 'string'), 'InvalidArgument', 'Exactly one of urlSource and base64Source')
    invalid(typeof body.base64Source === 'string' && BASE64.test(body.base64Source), 'InvalidContent', 'The file is corrupted or format is unsupported.')
    const picture = new Uint8Array(Buffer.from(body.base64Source as string, 'base64'))
    const size = sizeOf(picture)
    invalid(size !== null, 'UnsupportedContent', 'Content is not supported')
    invalid([size!.width, size!.height].every((side) => side >= 50 && side <= 10_000), 'InvalidContentDimensions', 'The input image dimensions are out of range.')
    pictures.push(picture)
    const id = crypto.randomUUID()
    results.set(id, { page: made.says(picture), size: size!, features, looks: does.looks })
    return answered(undefined, { status: 202, headers: { 'operation-location': `${hostAsked(asked) === AZURE_HOST ? `https://${AZURE_HOST}` : service.url}/documentintelligence/documentModels/prebuilt-layout/analyzeResults/${id}?api-version=2024-11-30`, 'apim-request-id': `${++last}`, 'retry-after': '1' } })
    // the outer code is a wide one, and the inner one says what it is
  }, ({ status, word, message }) => ({ body: { error: status === 400 ? { code: word === 'InvalidContent' || word.startsWith('InvalidContentD') || word === 'UnsupportedContent' ? 'InvalidRequest' : 'InvalidArgument', message: 'Invalid request.', innererror: { code: word, message } } : { code: word, message } } }))
  return made
}

function analysisOf({ lines, tables = [], formulas = [], ticks = [], signatures: _ }: MadeUpPage, { width, height }: { width: number; height: number }, features: string[]): Json {
  const polygonOf = ([left, top, wide, high]: PartOfPage): number[] => [left, top, left + wide, top, left + wide, top + high, left, top + high].map((part, i) => Math.round(part * (i % 2 === 0 ? width : height)))
  let content = ''
  const add = (text: string): { offset: number; length: number } => {
    const offset = content.length
    content += text
    return { offset, length: text.length }
  }
  const words: Json[] = []
  const byHand: Json[] = []
  const said = lines.map((line) => {
    const began = content.length
    line.forEach(({ text, at, sure, isHand }, i) => {
      if (i > 0) add(' ')
      const span = add(text)
      words.push({ content: text, polygon: polygonOf(at), confidence: sure, span })
      if (isHand) byHand.push(span)
    })
    const span = { offset: began, length: content.length - began }
    add('\n')
    return { content: content.slice(began, began + span.length), polygon: polygonOf(line[0]!.at), spans: [span] }
  })
  const marks = ticks.map(({ isOn, at, sure }) => ({ state: isOn ? 'selected' : 'unselected', polygon: polygonOf(at), confidence: sure, span: add(isOn ? ':selected:' : ':unselected:') }))
  const math = features.includes('formulas') ? formulas.map(({ latex, at, sure }) => ({ kind: 'display', value: latex, polygon: polygonOf(at), confidence: sure, span: add(':formula:') })) : undefined
  return {
    apiVersion: '2024-11-30', modelId: 'prebuilt-layout', stringIndexType: 'utf16CodeUnit', content, contentFormat: 'text',
    pages: [{ pageNumber: 1, angle: 0, width, height, unit: 'pixel', words, lines: said, ...(marks.length > 0 && { selectionMarks: marks }), ...(math && { formulas: math }), spans: [{ offset: 0, length: content.length }] }],
    tables: tables.map(({ at, rows }) => ({
      rowCount: rows.length, columnCount: Math.max(...rows.map((cells) => cells.length)), boundingRegions: [{ pageNumber: 1, polygon: polygonOf(at) }], spans: [],
      cells: rows.flatMap((cells, rowIndex) => cells.map(({ text, isOn }, columnIndex) => ({ ...(rowIndex === 0 && { kind: 'columnHeader' }), rowIndex, columnIndex, content: [isOn === undefined ? '' : isOn ? ':selected:' : ':unselected:', text].filter((one) => one !== '').join('\n'), boundingRegions: [], spans: [], elements: [] }))),
    })),
    paragraphs: [], sections: [], figures: [],
    styles: byHand.length > 0 ? [{ isHandwritten: true, confidence: 0.9, spans: byHand }] : [],
  }
}

// ----------------------------------------------------------------------------------------------------------------------------------- Google

const GOOGLE = { project: 'made-up-pages', region: 'eu', processor: '1a2b3c4d5e6f7a8b' }

/** `reads`: an OCR processor finds no tables, and a Form Parser does. */
export function madeUpDocumentAi({ reads = 'forms', privateKey }: { reads?: 'text' | 'forms'; privateKey?: string } = {}): MadeUpPageService {
  const does = noFaults()
  const cloud = madeUpGoogle({ project: GOOGLE.project, privateKey })
  const pictures: Uint8Array[] = []
  const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'INVALID_ARGUMENT', message)
  const known = (value: unknown, at: string, ...names: string[]): Json => {
    invalid(isObject(value), `Invalid value at '${at}'`)
    const other = Object.keys(value as Json).find((name) => !names.includes(name))
    invalid(other === undefined, `Invalid JSON payload received. Unknown name "${other}" at '${at}': Cannot find field.`)
    return value as Json
  }
  const made: MadeUpPageService = {
    does, pictures, says: () => EMPTY_PAGE, key: cloud.key, takeBack: cloud.takeBack,
    setting: ({ isMachine = false, isDirect = false } = {}) => ({ ...(isDirect && { address: service.url }), place: { ...GOOGLE }, signIn: isMachine ? 'machine' : 'key', ...(!isMachine && { key: { named: 'page-key' } }), priceOf1000: '30.00', pagesLeaveTheNetwork: true }),
    get service() { return service },
    get fetch() { return leadsTo(service) },
    get env() { return cloud.env(service.url) },
  }
  const service = serve(does, (asked, url, body) => {
    const signedIn = cloud.signsIn(asked, url, body)
    if (signedIn !== undefined) return signedIn
    cloud.check(asked, url)
    const [, project, region, processor, version] = /^\/v1\/projects\/([^/]+)\/locations\/([^/]+)\/processors\/([^/:]+)(?:\/processorVersions\/([^/:]+))?:process$/.exec(url.pathname) ?? []
    refuseUnless(processor !== undefined && asked.method === 'POST', 404, 'NOT_FOUND', 'Requested entity was not found.')
    refuseUnless(project === GOOGLE.project, 403, 'PERMISSION_DENIED', `Permission 'documentai.processors.processOnline' denied on resource`)
    // the name of the server holds the place too: https://docs.cloud.google.com/document-ai/docs/regions
    invalid(region === GOOGLE.region && [`${region}-documentai.googleapis.com`, new URL(service.url).host].includes(hostAsked(asked)), `Request had an invalid location: ${region}`)
    refuseUnless(processor === GOOGLE.processor && (version === undefined || version === 'pretrained-ocr-v2.1-2024-08-07'), 404, 'NOT_FOUND', 'Processor or its version not found')
    known(body, 'request', 'skipHumanReview', 'rawDocument', 'inlineDocument', 'gcsDocument', 'fieldMask', 'processOptions', 'labels', 'imagelessMode')
    const { mimeType, content } = known(body.rawDocument, 'raw_document', 'content', 'mimeType', 'displayName')
    const { ocrConfig = {} } = known(body.processOptions ?? {}, 'process_options', 'ocrConfig', 'layoutConfig', 'schemaOverride', 'individualPageSelector', 'fromStart', 'fromEnd')
    const { premiumFeatures = {} } = known(ocrConfig, 'process_options.ocr_config', 'hints', 'enableNativePdfParsing', 'enableImageQualityScores', 'advancedOcrOptions', 'enableSymbol', 'computeStyleInfo', 'disableCharacterBoxesDetection', 'premiumFeatures')
    const premium = known(premiumFeatures, 'process_options.ocr_config.premium_features', 'enableSelectionMarkDetection', 'computeStyleInfo', 'enableMathOcr')
    invalid(!(premium.enableMathOcr === true && premium.enableSelectionMarkDetection === true), 'Math OCR and selection mark detection cannot be enabled at the same time.')
    invalid(mimeType === 'image/jpeg' && typeof content === 'string' && BASE64.test(content), 'Unsupported input file format.')
    const picture = new Uint8Array(Buffer.from(content as string, 'base64'))
    const size = sizeOf(picture)
    invalid(size !== null, 'Unsupported input file format.')
    pictures.push(picture)
    return does.says?.(body) ?? { document: documentOf(made.says(picture), size!, { ...premium, tables: reads === 'forms' }), humanReviewStatus: { state: 'SKIPPED' } }
  }, googleError)
  return made
}

function documentOf({ lines, tables = [], formulas = [], ticks = [] }: MadeUpPage, { width, height }: { width: number; height: number }, wants: { computeStyleInfo?: unknown; enableMathOcr?: unknown; enableSelectionMarkDetection?: unknown; tables: boolean }): Json {
  let text = ''
  // it counts signs. What is 0 is left out, and a number of 64 bits is a text
  const add = (more: string): Json => {
    const from = [...text].length
    text += more
    return { textSegments: [{ ...(from > 0 && { startIndex: String(from) }), endIndex: String([...text].length) }] }
  }
  const polyOf = ([left, top, wide, high]: PartOfPage): Json => {
    const corners = [[left, top], [left + wide, top], [left + wide, top + high], [left, top + high]] as const
    return { vertices: corners.map(([x, y]) => ({ ...(x > 0 && { x: Math.round(x * width) }), ...(y > 0 && { y: Math.round(y * height) }) })), normalizedVertices: corners.map(([x, y]) => ({ ...(x > 0 && { x }), ...(y > 0 && { y }) })) }
  }
  const layoutOf = (textAnchor: Json, at: PartOfPage, sure: number): Json => ({ textAnchor, ...(sure > 0 && { confidence: sure }), boundingPoly: polyOf(at), orientation: 'PAGE_UP' })
  const tokens: Json[] = []
  const said = lines.map((line) => {
    const from = [...text].length
    line.forEach(({ text: word, at, sure, isHand }, i) => tokens.push({ layout: layoutOf(add(`${word}${i === line.length - 1 ? '\n' : ' '}`), at, sure), detectedBreak: { type: 'SPACE' }, ...(wants.computeStyleInfo === true && { styleInfo: { fontSize: 10, ...(isHand && { handwritten: true }) } }) }))
    return { layout: layoutOf({ textSegments: [{ ...(from > 0 && { startIndex: String(from) }), endIndex: String([...text].length) }] }, line[0]!.at, 0.9) }
  })
  const elements = [
    ...(wants.enableMathOcr === true ? formulas.map(({ latex, at, sure }) => ({ layout: layoutOf(add(`${latex}\n`), at, sure), type: 'math_formula' })) : []),
    ...(wants.enableSelectionMarkDetection === true ? ticks.map(({ isOn, at, sure }) => ({ layout: layoutOf(add(isOn ? '☑' : '☐'), at, sure), type: isOn ? 'filled_checkbox' : 'unfilled_checkbox' })) : []),
  ]
  const grid = wants.tables ? tables.map(({ at, rows }) => {
    const [left, top, wide, high] = at
    const rowOf = (cells: Array<{ text: string }>, y: number): Json => ({ cells: cells.map(({ text: cell }, x) => ({ layout: layoutOf(add(`${cell}\n`), [left + (x * wide) / cells.length, top + (y * high) / rows.length, wide / cells.length, high / rows.length], 0.95), rowSpan: 1, colSpan: 1 })) })
    return { layout: layoutOf({ textSegments: [] }, at, 0.95), headerRows: rows.slice(0, 1).map((cells) => rowOf(cells, 0)), bodyRows: rows.slice(1).map((cells, y) => rowOf(cells, y + 1)) }
  }) : []
  return {
    mimeType: 'image/jpeg', text,
    pages: [{ pageNumber: 1, dimension: { width, height, unit: 'pixels' }, layout: layoutOf({ textSegments: [{ endIndex: String([...text].length) }] }, [0, 0, 1, 1], 0.9), detectedLanguages: [{ languageCode: 'en', confidence: 0.9 }], lines: said, ...(tokens.length > 0 && { tokens }), ...(elements.length > 0 && { visualElements: elements }), ...(grid.length > 0 && { tables: grid }) }],
  }
}

// ----------------------------------------------------------------------------------------------------------------------------------- Amazon

const AWS_REGION = 'eu-central-1'

export function madeUpTextract(): MadeUpPageService {
  const does = noFaults()
  const cloud = madeUpAws({ service: 'textract', region: AWS_REGION })
  const pictures: Uint8Array[] = []
  const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'InvalidParameterException', message)
  const made: MadeUpPageService = {
    does, pictures, says: () => EMPTY_PAGE, key: cloud.key, takeBack: cloud.takeBack,
    setting: ({ isMachine = false, isDirect = false } = {}) => ({ ...(isDirect && { address: service.url }), place: { region: AWS_REGION }, signIn: isMachine ? 'machine' : 'key', ...(!isMachine && { key: { named: 'page-key' } }), priceOf1000: '68.50', pagesLeaveTheNetwork: true }),
    get service() { return service },
    get fetch() { return leadsTo(service) },
    get env() { return cloud.env(service.url) },
  }
  const service = serve(does, (asked, url, body) => {
    const signedIn = cloud.signsIn(asked, url, body)
    if (signedIn !== undefined) return signedIn
    try {
      cloud.check(asked, url)
    } catch (error) {
      // it answers 400 where other services of AWS answer 403: https://docs.aws.amazon.com/textract/latest/dg/CommonErrors.html
      throw error instanceof Refused ? new Refused(400, error.word, error.message) : error
    }
    refuseUnless(asked.method === 'POST' && url.pathname === '/' && asked.headers['content-type'] === 'application/x-amz-json-1.1', 400, 'UnknownOperationException', '')
    refuseUnless(asked.headers['x-amz-target'] === 'Textract.AnalyzeDocument', 400, 'UnknownOperationException', '')
    const other = Object.keys(body).find((name) => !['Document', 'FeatureTypes', 'HumanLoopConfig', 'QueriesConfig', 'AdaptersConfig'].includes(name))
    invalid(other === undefined, `Unexpected field: ${other}`)
    const { FeatureTypes: features, Document: document } = body
    invalid(Array.isArray(features) && features.length > 0 && features.every((one) => ['TABLES', 'FORMS', 'QUERIES', 'SIGNATURES', 'LAYOUT'].includes(String(one))), 'FeatureTypes')
    invalid(isObject(document) && Object.keys(document).length === 1 && typeof document.Bytes === 'string' && BASE64.test(document.Bytes), 'Document')
    const picture = new Uint8Array(Buffer.from((document as Json).Bytes as string, 'base64'))
    refuseUnless(picture.length <= 10 * 1024 * 1024, 400, 'DocumentTooLargeException', 'Document is too large')
    const size = sizeOf(picture)
    refuseUnless(size !== null, 400, 'UnsupportedDocumentException', 'Request has unsupported document format')
    refuseUnless(size!.width <= 10_000 && size!.height <= 10_000, 400, 'BadDocumentException', 'Textract could not read the document')
    pictures.push(picture)
    return does.says?.(body) ?? { AnalyzeDocumentModelVersion: '1.0', DocumentMetadata: { Pages: 1 }, Blocks: blocksOf(made.says(picture), features as string[]) }
  }, ({ word, message }) => ({ body: { __type: word === 'MadeUp' ? 'InternalServerError' : word, Message: message } }))
  return made
}

function blocksOf({ lines, tables = [], ticks = [], signatures = [] }: MadeUpPage, features: string[]): Json[] {
  const geometry = ([Left, Top, Width, Height]: PartOfPage): Json => ({ Geometry: { BoundingBox: { Left, Top, Width, Height }, Polygon: [{ X: Left, Y: Top }, { X: Left + Width, Y: Top }, { X: Left + Width, Y: Top + Height }, { X: Left, Y: Top + Height }] } })
  const blocks: Json[] = []
  const add = (block: Json): string => {
    const Id = crypto.randomUUID()
    blocks.push({ ...block, Id })
    return Id
  }
  const children = (...ids: string[]): Json => (ids.length > 0 ? { Relationships: [{ Type: 'CHILD', Ids: ids }] } : {})
  const known: Array<{ text: string; id: string }> = []
  const all = lines.map((line) => {
    const ids = line.map(({ text, at, sure, isHand }) => {
      const id = add({ BlockType: 'WORD', Text: text, TextType: isHand ? 'HANDWRITING' : 'PRINTED', Confidence: sure * 100, ...geometry(at) })
      known.push({ text, id })
      return id
    })
    return add({ BlockType: 'LINE', Text: line.map(({ text }) => text).join(' '), Confidence: 95, ...geometry(line[0]!.at), ...children(...ids) })
  })
  const mark = (isOn: boolean, at: PartOfPage, sure: number): string => add({ BlockType: 'SELECTION_ELEMENT', SelectionStatus: isOn ? 'SELECTED' : 'NOT_SELECTED', Confidence: sure * 100, ...geometry(at) })
  if (features.includes('TABLES')) for (const { at, rows } of tables) {
    const [left, top, wide, high] = at
    const cells = rows.flatMap((inRow, y) => inRow.map(({ text, isOn }, x) => {
      const place: PartOfPage = [left + (x * wide) / inRow.length, top + (y * high) / rows.length, wide / inRow.length, high / rows.length]
      const words = text === '' ? [] : text.split(' ').map((word) => known.find((one) => one.text === word)?.id ?? add({ BlockType: 'WORD', Text: word, TextType: 'PRINTED', Confidence: 97, ...geometry(place) }))
      return add({ BlockType: 'CELL', RowIndex: y + 1, ColumnIndex: x + 1, RowSpan: 1, ColumnSpan: 1, Confidence: 90, ...geometry(place), ...children(...(isOn === undefined ? [] : [mark(isOn, place, 0.95)]), ...words) })
    }))
    all.push(add({ BlockType: 'TABLE', Confidence: 96, EntityTypes: ['STRUCTURED_TABLE'], ...geometry(at), ...children(...cells) }))
  }
  if (features.includes('FORMS')) for (const { isOn, at, sure } of ticks) all.push(mark(isOn, at, sure))
  if (features.includes('SIGNATURES')) for (const { at, sure } of signatures) all.push(add({ BlockType: 'SIGNATURE', Confidence: sure * 100, ...geometry(at) }))
  return [{ BlockType: 'PAGE', Id: crypto.randomUUID(), ...geometry([0, 0, 1, 1]), ...children(...all) }, ...blocks]
}

export const MADE_UP_PAGE_SERVICES = { 'azure-document-intelligence': madeUpDocumentIntelligence, 'google-document-ai': madeUpDocumentAi, 'amazon-textract': madeUpTextract } as const
