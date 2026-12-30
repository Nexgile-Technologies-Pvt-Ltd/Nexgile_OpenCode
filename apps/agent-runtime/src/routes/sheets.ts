/**
 * What an agent has put beside a conversation (TLK-1): charts, tables, documents, pages. docs/agents/sheets.md is the page.
 *
 * The person of the conversation reads it and changes it by hand. Whoever may read what others say to agents ("conversations.textsFor") reads it too, with a line in the
 * record of the area for each look, and changes nothing. For everybody else there is no such address.
 */
import type { WholeSheetView } from '@nexgile/agent-runtime/conversations'
import { PAGE_POLICY, SHEET_FILES } from '@nexgile/agent-runtime/sheets'
import { getFile, getQuestionFile } from '@nexgile/agent-runtime/store'
import { SheetViewSchema } from '@nexgile/agent-spec/sheet-schemas'
import { SHEET_LIMITS } from '@nexgile/agent-spec/sheets'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { fileLost, pictureOfPage } from '../inbox/file-pages.ts'
import { type Found, savedAs } from '../inbox/given-file.ts'
import { assertMayRead, ConversationPath, FEATURE, noSuchConversation, OWN, PEOPLE, refusedNow, SheetAt } from './conversations.ts'
import { personOf } from './people.ts'
import { SheetInTalk, SheetWithVersions } from './sheet-views.ts'
import { idempotencyKey } from './starts.ts'

const Count = z.coerce.number().int().min(1).max(1_000)
const SheetPath = ConversationPath.extend({ /** Its number in the conversation. */ sheet: Count })
const VersionPath = SheetPath.extend({ version: Count })
type Context = Pick<RouteContext<{ conversation: string }>, 'runtime' | 'area' | 'caller' | 'params'>

const EXAMPLE_VERSION = {
  version: 2, title: 'Turnover by month', kind: 'chart', by: 'agent', basedOn: 1, at: '2027-01-04T08:02:10.000Z', turn: 2, size: 1_204, columns: [{ title: 'Month' }, { title: 'Lamps', unit: 'EUR' }], lines: 2, form: 'columns',
} as const
const EXAMPLE_CONTENT = {
  kind: 'chart', chart: { form: 'columns' },
  data: {
    columns: [{ title: 'Month', kind: 'month' }, { title: 'Lamps', kind: 'number', unit: 'EUR', how: 'sum' }], rows: [['2026-11', '42100'], ['2026-12', '48300.50']],
    sources: [{ title: 'List the turnover', place: 'Ledgerly', at: '2027-01-04T08:02:04.000Z', receipt: '0198b3c2-8c01-7d10-b6a3-0a4d9e1c7f55', number: null }],
  },
} as const

/** The two ways to the same sheets. `own`: those of the caller. Else those of somebody else, for whoever may read what is said here. */
const WAYS = [
  { isOwn: true, ids: 'conversations.', path: '/api/v1/areas/:area/conversations/:conversation/sheets', who: OWN, of: 'the conversation of the caller', more: '' },
  {
    isOwn: false, ids: 'conversations.read_', path: '/api/v1/areas/:area/all-conversations/:conversation/sheets', who: PEOPLE, of: 'the conversation of somebody else',
    more: ' By the same rules as their messages ("conversations.textsFor"): each look stands in the record of the area, and what the area hides stays hidden.',
  },
] as const

async function sheetOf({ runtime, area, caller, params }: Context, isOwn: boolean, sheet: number, version?: number): Promise<WholeSheetView> {
  const { conversations } = runtime
  if (!isOwn) assertMayRead(runtime, area, caller)
  const found = isOwn ? await conversations.sheet(area, personOf(caller).id, params.conversation, sheet, version) : await conversations.sheetFor(area, personOf(caller), params.conversation, sheet, version)
  if (found) return found
  const isThere = isOwn ? (await conversations.get(area, personOf(caller).id, params.conversation)) !== null : (await conversations.all(area, { id: params.conversation })).length > 0
  throw isThere ? noSuchSheet() : noSuchConversation(caller, area)
}
const noSuchSheet = (): HttpError => new HttpError('not_found', 'This does not stand beside the conversation, or not any more.', { reason: 'no_such_sheet' })
const unreadable = (): HttpError => new HttpError('not_found', 'Nobody can read this any more: its key is deleted, or its bytes are lost.', { reason: 'sheet_lost' })

export const sheetRoutes = WAYS.flatMap(({ isOwn, ids, path, who, of, more }) => [
  route({
    id: `${ids}sheets`,
    method: 'GET',
    path,
    who,
    ...FEATURE,
    summary: `What stands beside ${of}: the newest version of each chart, table, document or page that the agent has made, in the order in which they came, without what stands in it.${more}`,
    params: ConversationPath,
    answer: z.object({ sheets: z.array(SheetInTalk) }),
    example: { answer: { sheets: [{ ...EXAMPLE_VERSION, sheet: 1, versions: 2 }] } },
    async handle({ runtime, area, caller, params }) {
      if (!isOwn) assertMayRead(runtime, area, caller)
      const sheets = isOwn ? await runtime.conversations.sheetsOf(area, personOf(caller).id, params.conversation) : await runtime.conversations.sheetsFor(area, personOf(caller), params.conversation)
      if (!sheets) throw noSuchConversation(caller, area)
      return { sheets }
    },
  }),
  route({
    id: `${ids}sheet`,
    method: 'GET',
    path: `${path}/:sheet`,
    who,
    ...FEATURE,
    summary: `One of them with all that stands in it, in its newest version or in the one that is asked for, and the list of its versions, from ${of}.${more}`,
    params: SheetPath,
    query: z.object({ /** Without it, the newest one. */ version: Count.optional() }),
    answer: SheetWithVersions,
    example: { answer: { ...EXAMPLE_VERSION, sheet: 1, content: EXAMPLE_CONTENT, versions: [{ ...EXAMPLE_VERSION, version: 1, basedOn: null, turn: 1 }, EXAMPLE_VERSION] } },
    handle: async (context) => sheetOf(context, isOwn, context.params.sheet, context.query.version),
  }),
  route({
    id: `${ids}sheet_shown`,
    method: 'GET',
    path: `${path}/:sheet/versions/:version/shown`,
    who,
    ...FEATURE,
    summary: `A page or a picture as a browser shows it, from ${of}. A page is closed: it has no program, no origin of its own and no network, and nothing can be sent from it. Only a frame gets it so; whoever opens the address by itself saves a file.${more}`,
    params: VersionPath,
    query: z.object({ /** Of a picture: its longer side has at most so many dots. */ side: z.coerce.number().int().min(100).max(3000).default(1600) }),
    answer: { own: 'The page as `text/html` with a policy that closes it, or the picture as `image/webp`' },
    errors: ['conflict', 'unavailable'],
    async handle(context) {
      const { runtime, request, area, params, query } = context
      const { content, title } = await sheetOf(context, isOwn, params.sheet, params.version)
      if (!content) throw unreadable()
      if (content.kind === 'page') {
        // in a window of its own, the words of a model would stand under the address of the Console
        const isFrame = ['iframe', 'empty', null].includes(request.headers.get('sec-fetch-dest'))
        return new Response(content.html, { headers: { ...(isFrame ? {} : savedAs(`${title ?? 'page'}.html`)), 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_POLICY, 'cross-origin-resource-policy': 'same-origin' } })
      }
      if (content.kind !== 'picture') throw new HttpError('not_found', 'Only a page and a picture have an address of their own.', { reason: 'no_such_sheet' })
      const { file } = content
      const found = await runtime.store.inArea(area, async (tx): Promise<Found | null> => {
        const row = await getFile(tx, file)
        const answer = row ? null : await getQuestionFile(tx, file)
        return row ? { kind: 'start', file: row } : answer && { kind: 'answer', file: answer }
      }, 'conversations.picture')
      if (!found) throw fileLost()
      return pictureOfPage(runtime, area, found, 1, query.side, request.signal)
    },
  }),
  route({
    id: `${ids}sheet_file`,
    method: 'GET',
    path: `${path}/:sheet/versions/:version/file`,
    who,
    ...FEATURE,
    summary: `A document as Word or PDF, or the numbers of a table or a chart as Excel, from ${of}. A page saves the other forms by itself.${more}`,
    params: VersionPath,
    query: z.object({
      as: z.enum(SHEET_FILES),
      language: z.enum(['en', 'de']).default('en'),
      /** Of a table: only the lines that the person sees, in their order. The filter and the order as JSON, in the form of "sheet.view" of a message. */
      view: z.string().max(20_000).optional(),
    }),
    answer: { own: 'The file' },
    errors: ['conflict', 'unavailable'],
    async handle(context) {
      const { runtime, request, area, params, query } = context
      const { content, title } = await sheetOf(context, isOwn, params.sheet, params.version)
      if (!content) throw unreadable()
      const file = await runtime.files.sheetFile(area, { content, name: title ?? 'Sheet', language: query.language, ...(query.view !== undefined && { view: viewAsked(query.view) }) }, query.as, request.signal)
      if (file.ok) return new Response(file.bytes as Uint8Array<ArrayBuffer>, { headers: { ...savedAs(file.name), 'content-type': file.type } })
      throw file.why === 'other_kind' ? new HttpError('bad_request', file.message, { reason: 'other_kind' }) : new HttpError('conflict', file.message, { reason: file.why })
    },
  }),
  ...(isOwn ? [changeRoute(path)] : []),
])

function changeRoute(path: string) {
  return route({
    id: 'conversations.change_sheet',
    method: 'POST',
    path: `${path}/:sheet/versions`,
    who: OWN,
    ...FEATURE,
    summary: 'The person changes a sheet by hand, which makes its next version. The one before stays, and the agent hears of the change with the next message. "from": the version that was changed. "newest": the newest one that the person has seen: when another one has come in between, nothing is written, and the answer is 409 with "sheet_changed". Without a change, the version "from" becomes the newest one again.',
    params: SheetPath,
    body: z.strictObject({
      from: z.int().min(1).max(1_000),
      newest: z.int().min(1).max(1_000),
      /** An empty one takes the title away. */
      title: z.string().max(SHEET_LIMITS.title * 2).optional(),
      /** Of a page, a document, a diagram or code: the whole text. */
      text: z.string().max(SHEET_LIMITS.bytes).optional(),
      /** Of a table or a chart: the cells, by their places in the table as it is kept. `is`: as a person writes it in English or German, and empty for no value. */
      cells: z.array(z.strictObject({ line: z.int().min(0).max(SHEET_LIMITS.rows), column: z.int().min(0).max(SHEET_LIMITS.columns), is: z.string().max(SHEET_LIMITS.cell * 2) })).max(SHEET_LIMITS.byHand).optional(),
    }).refine(({ text, cells }) => text === undefined || cells === undefined, { error: 'Take "text" or "cells", and not both', path: ['cells'] }),
    errors: ['conflict'],
    answer: { own: '201: the next version is there. 200: nothing was changed, or the same request came before.', json: { 200: SheetAt, 201: SheetAt } },
    example: { body: { from: 2, newest: 2, cells: [{ line: 1, column: 1, is: '48,900' }] }, answer: { sheet: 1, version: 3 } },
    async handle({ runtime, request, area, caller, params, body }) {
      const key = idempotencyKey(request)
      const { title, text, cells, ...rest } = body
      const change = { ...rest, ...(title !== undefined && { title }), ...(text !== undefined && { text }), ...(cells !== undefined && { cells }), ...(key !== undefined && { key }) }
      const done = await runtime.conversations.changeSheet(area, personOf(caller).id, params.conversation, params.sheet, change)
      if ('kind' in done) throw refusedNow(done, caller, area)
      return Response.json(SheetAt.parse({ sheet: done.sheet, version: done.version }), { status: done.isNew ? 201 : 200 })
    },
  })
}

function viewAsked(text: string): z.output<typeof SheetViewSchema> {
  let asked: unknown
  try {
    asked = JSON.parse(text)
  } catch {
    asked = null
  }
  const read = SheetViewSchema.safeParse(asked)
  if (!read.success) throw new HttpError('bad_request', 'The "view" is no filter and no order of a table.', { fields: [{ field: 'view', message: 'is no filter and no order of a table' }] })
  return read.data
}
