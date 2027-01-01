/** WIS-5 (#2367): the routes of the notes on a database (schemas: `@nexgile/platform-client` schemas/data-notes.ts). Whoever may ask a connection reads its notes, writes some and takes over what an agent has proposed. */
import type { OrgTx } from '@nexgile/db'
import { DATA_NOTE_LIMITS, type DataNote, type DataNoteAbout, type ROUTES } from '@nexgile/platform-client'
import type { AuditAction } from '../audit/catalogue.ts'
import type { AuditEventInput } from '../audit/sink.ts'
import { AuthzRefusal } from '../authz/authorize.ts'
import { notesOnMap, textNow, textToKeep } from '../company-map/notes/shown.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import * as notes from './notes.ts'
import { isAskedState } from './seen.ts'
import * as store from './store.ts'
import type { Viewer } from './views.ts'

type Routes = typeof ROUTES
export type NoteRouteId = 'data.notes' | 'data.addNote' | 'data.updateNote' | 'data.deleteNote'

/** What handlers.ts has for all routes of the databases. */
export interface NoteKit {
  now(): Date
  mapIsOn(orgId: string): boolean
  viewer(ctx: RequestContext): Viewer
  person(ctx: RequestContext): string
  inOrg<T>(ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T>
  connectionOf(ctx: RequestContext, tx: OrgTx, id: string): Promise<store.ConnectionRow>
  noted<A extends AuditAction>(ctx: RequestContext, tx: OrgTx, action: A, id: string, details: AuditEventInput<A>['details']): Promise<void>
  decodeCursor(cursor: string | undefined, isRight: (first: string, second: string) => boolean): [string, string] | undefined
  encodeCursor(parts: readonly string[]): string
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export const kindOf = (about: DataNoteAbout) => ('term' in about ? ('term' as const) : ('table' as const))
const isSameAbout = (one: DataNoteAbout, other: DataNoteAbout) => ('term' in one ? 'term' in other && one.term === other.term : !('term' in other) && one.schema === other.schema && one.table === other.table)

export const noteView = (row: notes.NoteRow, { userId, manages, isPerson }: Viewer): DataNote => ({
  id: row.id, about: notes.aboutOf(row), note: textNow(row.note, row.map, DATA_NOTE_LIMITS.noteChars), state: row.state, person: row.person.id === null ? { id: null, name: null } : row.person, isFromAgent: row.isFromAgent, keptBy: row.keptBy, isAway: row.isAway, others: row.others,
  version: row.version, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), may: { change: isPerson && (manages || row.person.id === userId), keep: isPerson && row.state === 'proposed' }, ...(row.map && { map: row.map }),
})

/** A note is about a table that its writer can see. The other ones have no word here. */
export async function checkAbout(tx: OrgTx, connectionId: string, about: DataNoteAbout, manages: boolean): Promise<boolean> {
  if ('term' in about) return true
  const table = await store.tableByName(tx, connectionId, { schema: about.schema, name: about.table })
  return table !== null && (manages || isAskedState(table.state))
}

/** One more note that counts, by somebody who may ask the connection: on its page, and below an answer in a chat program (USE-4). */
export async function keepNote(tx: OrgTx, connection: Pick<store.ConnectionRow, 'id'>, { about, note, person, at }: { about: DataNoteAbout; note: string; person: { userId: string; manages: boolean }; at: Date }): Promise<string> {
  await store.lockConnection(tx, connection.id)
  if (!(await checkAbout(tx, connection.id, about, person.manages))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.about.table', message: 'is no table that you can ask' }] })
  if ((await notes.countNotes(tx, connection.id, true)).kept >= DATA_NOTE_LIMITS.notes) throw new ApiError('limit_reached', `A database can have at most ${DATA_NOTE_LIMITS.notes} notes. Delete one that nobody needs.`, { details: { limit: 'data_notes', max: DATA_NOTE_LIMITS.notes } })
  const id = Bun.randomUUIDv7()
  await notes.insertNote(tx, { id, connectionId: connection.id, about, note, state: 'kept', personId: person.userId, at })
  return id
}

export function noteHandlers({ now, mapIsOn, viewer, person, inOrg, connectionOf, noted, decodeCursor, encodeCursor }: NoteKit): { [Id in NoteRouteId]: HandlerDef<Routes[Id]> } {
  const authz = { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  const change = { authz, rateLimit: { key: 'user', limit: 60, windowSeconds: 60 }, audit: { none: 'the handler writes the audit row in the transaction of the change' } } as const
  /** CMP-6: one whose text stands in the company map shows that text. */
  const withMap = async <R extends notes.NoteRow>(ctx: RequestContext, tx: OrgTx, connectionId: string, rows: R[]): Promise<R[]> => {
    const map = await notesOnMap(tx, { isOn: rows.length > 0 && mapIsOn(tx.orgId), userId: viewer(ctx).userId, standing: ctx.org?.standing, now: now() }, connectionId)
    return rows.map((row) => ({ ...row, map: map.get(row.id) }))
  }
  const noteOf = async (ctx: RequestContext, tx: OrgTx, connectionId: string, id: string, o?: { lock: boolean }): Promise<notes.NoteRow> => {
    const row = await notes.noteById(tx, connectionId, id, o)
    if (!row || (row.isAway && !viewer(ctx).manages)) throw new ApiError('not_found')
    return (await withMap(ctx, tx, connectionId, [row]))[0]!
  }
  const answer = async (ctx: RequestContext, tx: OrgTx, connectionId: string, id: string) => ({ note: noteView(await noteOf(ctx, tx, connectionId, id), viewer(ctx)) })
  const isAboutSomething = async (ctx: RequestContext, tx: OrgTx, connectionId: string, about: DataNoteAbout): Promise<void> => {
    if (!(await checkAbout(tx, connectionId, about, viewer(ctx).manages))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.about.table', message: 'is no table that you can ask' }] })
  }

  return {
    'data.notes': {
      authz, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'notes', async (tx) => {
        const who = viewer(ctx)
        const { id } = await connectionOf(ctx, tx, params.connectionId)
        const after = decodeCursor(query.cursor, (_, last) => UUID.test(last))
        const found = await notes.pageOfNotes(tx, id, {
          seesAll: who.manages, limit: query.limit + 1, ...(query.query ? { query: query.query } : {}), ...(query.state ? { state: query.state } : {}), ...(query.schema ? { schema: query.schema } : {}), ...(query.table ? { table: query.table } : {}),
          ...(after ? { after: { subject: after[0], id: after[1] } } : {}),
        })
        const rows = await withMap(ctx, tx, id, found.slice(0, query.limit))
        const last = rows.at(-1)
        return { items: rows.map((row) => noteView(row, who)), nextCursor: found.length > query.limit && last ? encodeCursor([last.subject, last.id]) : null, ...(await notes.countNotes(tx, id, who.manages)) }
      }),
    },
    'data.addNote': {
      ...change,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'note_add', async (tx) => {
        const connection = await connectionOf(ctx, tx, params.connectionId)
        const id = await keepNote(tx, connection, { about: body.about, note: body.note, person: { ...viewer(ctx), userId: person(ctx) }, at: now() })
        await noted(ctx, tx, 'data.note_added', connection.id, { connection: connection.name, note: id, about: kindOf(body.about), from_agent: false })
        return answer(ctx, tx, connection.id, id)
      }),
    },
    'data.updateNote': {
      ...change,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'note_update', async (tx) => {
        const who = viewer(ctx)
        const connection = await connectionOf(ctx, tx, params.connectionId)
        const row = await noteOf(ctx, tx, connection.id, params.noteId, { lock: true })
        const view = noteView(row, who)
        const isKept = body.keep === true && row.state === 'proposed'
        // whoever takes a proposed one over may put it into other words
        if (!view.may.change && !(view.may.keep && isKept)) throw new AuthzRefusal('data.manage', 'role', 'forbidden')
        if (row.version !== body.expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: row.version } })
        const about = body.about ?? view.about
        const fields = [...(isSameAbout(about, view.about) ? [] : ['about' as const]), ...((body.note ?? view.note) === view.note ? [] : ['note' as const]), ...(isKept ? ['kept' as const] : [])]
        if (fields.length === 0) return { note: view }
        const note = textToKeep(row.note, row.map, body.note ?? view.note, DATA_NOTE_LIMITS.noteChars)
        if (fields.includes('about')) await isAboutSomething(ctx, tx, connection.id, about)
        await notes.updateNote(tx, row.id, { about, note, state: isKept ? 'kept' : row.state, keptBy: isKept ? person(ctx) : (row.keptBy?.id ?? null), at: now() })
        await noted(ctx, tx, 'data.note_changed', connection.id, { connection: connection.name, note: row.id, fields })
        return answer(ctx, tx, connection.id, row.id)
      }),
    },
    'data.deleteNote': {
      ...change,
      handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'note_delete', async (tx) => {
        const connection = await connectionOf(ctx, tx, params.connectionId)
        const row = await noteOf(ctx, tx, connection.id, params.noteId, { lock: true })
        // what an agent proposed can be said no to by everybody who could take it over
        const { may } = noteView(row, viewer(ctx))
        if (!may.change && !may.keep) throw new AuthzRefusal('data.manage', 'role', 'forbidden')
        await notes.deleteNote(tx, row.id)
        await noted(ctx, tx, 'data.note_deleted', connection.id, { connection: connection.name, note: row.id, about: kindOf(notes.aboutOf(row)), was: row.state })
        return { ok: true as const }
      }),
    },
  }
}
