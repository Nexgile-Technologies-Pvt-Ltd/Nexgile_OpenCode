/**
 * Excel in the made-up Microsoft 365 (BAS-3, #1982; ACT-1, #2135): the workbook of a file in OneDrive or SharePoint, over Microsoft Graph.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/excel (sessions, tables, ranges)
 * - https://learn.microsoft.com/en-us/graph/workbook-error-codes and https://learn.microsoft.com/en-us/graph/workbook-error-handling
 * - https://learn.microsoft.com/en-us/graph/workbook-best-practice and https://learn.microsoft.com/en-us/graph/throttling-limits#excel-service-limits
 * - https://learn.microsoft.com/en-us/javascript/api/excel/excel.range (what a value that begins with "=" becomes)
 *
 * The file that is read and written is a real `.xlsx`: what an app changes here, a program that opens the downloaded file sees. The calls are in
 * `workbook-sheets.ts` and `workbook-tables.ts`; here are the sessions and what a test can order.
 */
import { randomUUID } from 'node:crypto'
import { BadCommand, onlyFields, partsOf, textIn, type Answer, type Refusal } from '../core.ts'
import type { FilesArea, Item } from './files.ts'
import { DOCS, type Area, type GraphBase, type GraphCall } from './graph.ts'
import { excel, kitOf, wrong, type Do } from './workbook-kit.ts'
import { calculate, type Language } from './workbook-math.ts'
import { madeUp, TAKES } from './workbook-made.ts'
import { sheetsOf } from './workbook-sheets.ts'
import { tablesOf } from './workbook-tables.ts'
import { readWorkbook, writeWorkbook, type Workbook } from './xlsx.ts'

/** `first`: the file as it was when the session began, for a session that is lost with its changes. */
interface Session { id: string; item: Item; person: string; persist: boolean; book: Workbook | null; used: number; first: Uint8Array; last: Uint8Array }

const LARGEST = 5 * 1024 * 1024
/** Minutes without a call after which a session ends: with and without `persistChanges`. */
const ENDS = { kept: 5, lost: 7 }
const RIGHT = ['Files.ReadWrite', 'Files.ReadWrite.All', 'Sites.ReadWrite.All']
/** A workbook opens from both: https://learn.microsoft.com/en-us/graph/api/resources/excel ("only Office Open XML file format") */
const OPENS = /\.(xlsx|xlsm)$/i

export function createWorkbook(base: GraphBase, files: FilesArea): Area {
  const { around } = base
  const sessions = new Map<string, Session>()
  let timeouts = { left: 0, done: false }
  /** After so many calls every session is gone; `keep`: what it had changed is in the file all the same. */
  let ending: { after: number; keep: boolean } | null = null
  let language: Language = 'en'
  /** Days since 30 December 1899, as Excel counts them. */
  const today = () => (around.now().getTime() - Date.UTC(1899, 11, 30)) / 86_400_000
  const kit = kitOf(base, () => language, today)

  const bookOf = (item: Item): Workbook => {
    const book = item.bytes && OPENS.test(item.name) ? readWorkbook(item.bytes) : null
    if (!book) throw excel(400, 'badRequest', 'unsupportedWorkbook', 'The workbook contains unsupported features or is not a workbook of Excel (.xlsx).')
    if (book.sheets.some(sheet => [...sheet.cells.values()].some(cell => cell.formula !== null && cell.value === null))) calculate(book, today)
    return book
  }
  function sessionOf(c: GraphCall, item: Item): Session | null {
    const id = c.call.headers['workbook-session-id']
    if (id === undefined) return null
    if (ending && ending.after-- <= 0) {
      for (const one of sessions.values()) if (!ending.keep && one.persist && one.item.bytes === one.last) files.write(one.item, one.first, { person: c.person })
      sessions.clear()
      ending = null
    }
    const found = sessions.get(id)
    const ended = found && around.now().getTime() - found.used > (found.persist ? ENDS.kept : ENDS.lost) * 60_000
    // "If the session id has expired, a 404 HTTP error code is returned on the session"
    if (!found || ended || found.item !== item || found.person !== c.person!.key) {
      if (ended) sessions.delete(id)
      throw excel(404, 'notFound', 'invalidSessionReCreatable', 'The session specified in the request does not exist or is invalid due to a transient error.')
    }
    found.used = around.now().getTime()
    return found
  }
  const TABLES = tablesOf(kit)
  const WORK: Record<string, Do> = { ...sheetsOf(kit), ...Object.fromEntries(['/tables', '/worksheets/{sheet}/tables'].flatMap(place => Object.entries(TABLES).map(([on, work]) => [on.replace(' ', ` ${place}`), work]))) }

  function run(c: GraphCall): Answer {
    // `rows/$/itemAt(index=5)` is `rows/5`
    const rest = `/${c.at.rest!}`.replace(/\/(?:\$\/)?itemAt\(index=(\d+)\)$/i, '/$1')
    const method = c.call.method
    if (c.call.body.byteLength > LARGEST) throw excel(413, 'payloadTooLarge', 'payloadTooLargeUncategorized', 'The request size exceeds the maximum limit.')
    const item = files.item(c, method === 'GET' ? 'read' : 'write')
    if (rest === '/createSession' && method === 'POST') {
      if (c.body.persistChanges !== undefined && typeof c.body.persistChanges !== 'boolean') throw wrong('persistChanges is true or false.')
      const persist = c.body.persistChanges !== false
      const book = bookOf(item)
      if (persist && item.locked) throw conflict()
      const session: Session = { id: `cluster=XX1&session=${randomUUID()}`, item, person: c.person!.key, persist, book: persist ? null : book, used: around.now().getTime(), first: item.bytes!, last: item.bytes! }
      sessions.set(session.id, session)
      return { status: 201, body: { '@odata.context': `${base.address('/$metadata')}#microsoft.graph.workbookSessionInfo`, id: session.id, persistChanges: persist } }
    }
    const session = sessionOf(c, item)
    if (/^\/(closeSession|refreshSession)$/i.test(rest) && method === 'POST') {
      if (!session) throw excel(400, 'badRequest', 'invalidArgument', 'The header workbook-session-id names the session.')
      if (/close/i.test(rest)) sessions.delete(session.id)
      return { status: 204 }
    }
    let other = false
    for (const [on, work] of Object.entries(WORK)) {
      const [verb, pattern] = [on.slice(0, on.indexOf(' ')), on.slice(on.indexOf(' ') + 1)]
      const at = partsOf(rest, pattern, true)
      if (!at) continue
      if (verb !== method) {
        other = true
        continue
      }
      if (method !== 'GET' && item.locked && session?.persist !== false) throw conflict()
      const late = timeouts.left > 0
      if (late) timeouts.left--
      const timeout = () => excel(504, 'gatewayTimeout', 'gatewayTimeoutUncategorized', "The server, while acting as a proxy, didn't receive a timely response from the upstream server in order to complete the request.")
      if (late && !timeouts.done) throw timeout()
      const book = session?.book ?? bookOf(item)
      const answer = work(book, at, c)
      if (method !== 'GET' && !/^\/functions\//.test(rest)) {
        calculate(book, today)
        if (!session?.book) files.write(item, writeWorkbook(book), { person: c.person })
        if (session) session.last = item.bytes!
      }
      if (late) throw timeout()
      return answer
    }
    throw other ? excel(405, 'methodNotAllowed', 'methodNotAllowed', "The HTTP method in the request isn't allowed on the resource.") : excel(501, 'notImplemented', 'notImplementedUncategorized', `The made-up Excel does not play ${rest.slice(0, 80)}.`)
  }
  const conflict = () => excel(409, 'conflict', 'accessConflict', 'The request conflicts with other clients accessing the workbook.')

  return {
    speaks: 'files',
    // "1500 requests per 10 seconds" for one app in one company
    limit: () => around.limits.take('excel/app', 1500, 150),
    routes: ['GET', 'POST', 'PATCH', 'DELETE'].flatMap(method => files.itemRoutes({ on: `${method} /workbook/{+rest}`, person: RIGHT, app: null, run })),
    commands: {
      workbook: {
        takes: TAKES,
        run(input) {
          onlyFields(input, 'in', 'path', 'tables', 'sheets', 'names', 'comments', 'by')
          const path = textIn(input, 'path')
          if (!/\.(xlsx|xlsm|xltx)$/i.test(path)) throw new BadCommand('path ends in .xlsx, .xlsm or .xltx')
          const book = madeUp(input, () => around.now().toISOString().slice(0, 22))
          calculate(book, today)
          return files.put({ in: input.in, path, by: input.by }, writeWorkbook(book))
        },
      },
      excel: {
        takes: '`{ timeouts: 1, done?: true }` the next calls get 504, before the work or (done) after it. Microsoft says to repeat them: with `done` a row is there twice then. `{ end_sessions: 3, keep?: false }` after three more calls every session is gone, and without `keep` what it had changed too. `{ language: "de" }` what is typed is read and shown as in a German Excel',
        run(input) {
          onlyFields(input, 'timeouts', 'done', 'end_sessions', 'keep', 'language')
          for (const name of ['timeouts', 'end_sessions']) if (input[name] !== undefined && (!Number.isInteger(input[name]) || Number(input[name]) < 0)) throw new BadCommand(`${name} is a number`)
          if (input.language !== undefined && input.language !== 'en' && input.language !== 'de') throw new BadCommand('language is "en" or "de"')
          if (input.timeouts !== undefined) timeouts = { left: Number(input.timeouts), done: input.done === true }
          if (input.end_sessions !== undefined) ending = { after: Number(input.end_sessions), keep: input.keep !== false }
          if (input.language !== undefined) language = input.language
          return { ...timeouts, ending, language }
        },
      },
    },
    state: () => ({ excel_sessions: [...sessions.values()].map(s => ({ file: s.item.name, person: s.person, persist: s.persist })) }),
    reset() {
      sessions.clear()
      timeouts = { left: 0, done: false }
      ending = null
      language = 'en'
    },
  }
}

export const WORKBOOK_FOLLOWS: readonly string[] = [`${DOCS}/api/resources/excel`, `${DOCS}/workbook-error-codes`, `${DOCS}/workbook-error-handling`, `${DOCS}/workbook-best-practice`]
export const WORKBOOK_REFUSALS: readonly Refusal[] = [
  { what: 'Excel with a token of the app in its own name, or without `Files.ReadWrite`, for reading too', answer: '403', document: `${DOCS}/api/table-list-rows` },
  { what: 'A row with too few or too many values, or a place that is not an address', answer: '400 badRequest, invalidArgument', document: `${DOCS}/workbook-error-handling` },
  { what: 'A sheet, table, column or row that is not there', answer: '404 notFound, itemNotFound', document: `${DOCS}/workbook-error-handling` },
  { what: 'A session that ended: 5 minutes without a call, 7 when it keeps nothing', answer: '404 notFound, invalidSessionReCreatable', document: `${DOCS}/api/resources/excel` },
  { what: 'A change while another person has locked the workbook', answer: '409 conflict, accessConflict', document: `${DOCS}/workbook-error-handling` },
  { what: 'A file that is no workbook', answer: '400 badRequest, unsupportedWorkbook', document: `${DOCS}/workbook-error-handling` },
  { what: 'A change in a protected sheet, unless its options allow it, and ending a protection with a password', answer: '403 forbidden, accessDenied', document: `${DOCS}/api/worksheetprotection-protect` },
  { what: 'Cells that would push others off the sheet, or that take only a part of a table or of a merged area along', answer: '400 nonBlankCellOffSheet, 409 insertDeleteConflict', document: `${DOCS}/workbook-error-handling` },
  { what: 'A formula that is none, a format that is none, a text of more than 32,767 signs, sorting over merged cells', answer: '400 badRequest, invalidArgument', document: `${DOCS}/workbook-error-handling` },
  { what: 'A session that is lost in the middle (command `excel`), also with what it had changed', answer: '404 notFound, invalidSessionReCreatable', document: `${DOCS}/workbook-error-handling` },
  { what: 'The last sheet that can be seen is deleted or hidden', answer: '400 badRequest, unsupportedOperation', document: `${DOCS}/api/worksheet-delete` },
  { what: 'A call that takes too long (command `excel`)', answer: '504 gatewayTimeout: "The appropriate response to this error is to repeat the request"', document: `${DOCS}/api/table-post-rows` },
  { what: 'A call of more than 5 MB, a sheet, a table or a chart with a name that is there, rows into a table that has another one below', answer: '413 payloadTooLarge, 409 itemAlreadyExists, 409 insertDeleteConflict', document: `${DOCS}/workbook-error-handling` },
  { what: 'More than 1,500 calls of Excel in 10 seconds', answer: '429 TooManyRequests with retry-after', document: `${DOCS}/throttling-limits#excel-service-limits` },
]
