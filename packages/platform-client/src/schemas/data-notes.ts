/**
 * What people know about a database that a chat can ask (WIS-5; docs/cloud/data-questions.md): one note about a table ("never use orders_old") or about a word
 * that they use ("active customer"). An agent gets the notes that fit a question. It can propose one, which counts only after a person took it over.
 *
 * GET    /api/v1/orgs/:orgId/data-connections/:connectionId/notes            data.notes        data.ask
 * POST   /api/v1/orgs/:orgId/data-connections/:connectionId/notes            data.addNote      data.ask
 * PATCH  /api/v1/orgs/:orgId/data-connections/:connectionId/notes/:noteId    data.updateNote   data.ask, and their own note or data.manage; a proposed one may be taken over by everybody who may ask
 * DELETE /api/v1/orgs/:orgId/data-connections/:connectionId/notes/:noteId    data.deleteNote   the same
 *
 * As the connection itself (data-connections.ts): one that is not open for somebody answers 404. A note on a table that may not be seen is there only for who
 * looks after the connection. While `cloud.data_agent` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, isOneLine, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { OnCompanyMap } from './on-company-map.ts'

export const DATA_NOTE_LIMITS = { termChars: 80, noteChars: 600, notes: 2_000, /** Of one connection that nobody has taken over yet. */ proposed: 200 } as const
export const DATA_NOTE_STATES = ['kept', 'proposed'] as const
export type DataNoteState = (typeof DATA_NOTE_STATES)[number]

const Name = z.string().min(1).max(300)
const Person = z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() })
const Version = z.number().int().min(1).max(2_147_483_647)

/** Of which table, or of which word. */
export const DataNoteAbout = z.union([z.strictObject({ schema: Name, table: Name }), z.strictObject({ term: z.string().min(1).max(DATA_NOTE_LIMITS.termChars) })])
export type DataNoteAbout = z.infer<typeof DataNoteAbout>

export const DataNote = z.strictObject({
  id: Id,
  about: DataNoteAbout,
  note: z.string().max(DATA_NOTE_LIMITS.noteChars),
  state: z.enum(DATA_NOTE_STATES),
  /** Who wrote it, or for whom the agent worked that proposed it. */
  person: Person,
  isFromAgent: z.boolean(),
  /** Who took over what an agent had proposed. */
  keptBy: Person.nullable(),
  /** The table is not there any more, or may not be seen: no agent gets the note. */
  isAway: z.boolean(),
  /** So many other kept notes are about the same. When they do not agree, an agent asks which one counts. */
  others: z.number().int().min(0),
  version: Version,
  createdAt: Timestamp,
  updatedAt: Timestamp,
  may: z.strictObject({ change: z.boolean(), keep: z.boolean() }),
  /** CMP-6: what became of it in the company map. Of one that is `taken_over`, `note` has the words of the entry. */
  map: OnCompanyMap.optional(),
})
export type DataNote = z.infer<typeof DataNote>

/** Two spaces in a word are a slip of the finger, and no other word. */
const Words = z.string().trim().overwrite((text) => text.replace(/[ \t\u00a0]+/g, ' ')).refine(isOneLine, { message: 'must be one line' }).refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
export const DataNoteText = Words.pipe(z.string().min(1).max(DATA_NOTE_LIMITS.noteChars))
export const DataNoteTerm = Words.pipe(z.string().min(1).max(DATA_NOTE_LIMITS.termChars))
const Chosen = Name.refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
const AboutBody = z.union([z.strictObject({ schema: Chosen, table: Chosen }), z.strictObject({ term: DataNoteTerm })])
export const DataNoteBody = z.strictObject({ about: AboutBody, note: DataNoteText })
export type DataNoteBody = z.input<typeof DataNoteBody>
/** `keep`: takes over what an agent has proposed, as it is or with other words. */
export const DataNotePatch = z.strictObject({ expectedVersion: Version, about: AboutBody.optional(), note: DataNoteText.optional(), keep: z.literal(true).optional() })
export type DataNotePatch = z.input<typeof DataNotePatch>

const OfConnection = z.strictObject({ orgId: Id, connectionId: Id })
const OfNote = OfConnection.extend({ noteId: Id })
const Answer = z.strictObject({ note: DataNote })
const at = '/api/v1/orgs/:orgId/data-connections/:connectionId/notes' as const
const people = { auth: 'session', scope: 'org' } as const

export const DATA_NOTE_ROUTES = {
  'data.notes': defineRoute({
    id: 'data.notes', method: 'GET', path: at, params: OfConnection,
    query: PageQuery.extend({ query: z.string().trim().min(1).max(200).optional(), state: z.enum(DATA_NOTE_STATES).optional(), schema: Name.optional(), table: Name.optional() }),
    response: Page(DataNote).extend({ kept: z.number().int().min(0), proposed: z.number().int().min(0) }), auth: 'session_or_token', scopes: ['data:read'], scope: 'org',
  }),
  'data.addNote': defineRoute({ id: 'data.addNote', method: 'POST', path: at, params: OfConnection, body: DataNoteBody, response: Answer, status: 201, idempotency: 'supported', ...people }),
  'data.updateNote': defineRoute({ id: 'data.updateNote', method: 'PATCH', path: `${at}/:noteId`, params: OfNote, body: DataNotePatch, response: Answer, ...people, idempotency: 'supported' }),
  'data.deleteNote': defineRoute({ id: 'data.deleteNote', method: 'DELETE', path: `${at}/:noteId`, params: OfNote, response: z.strictObject({ ok: z.literal(true) }), ...people, idempotency: 'supported' }),
} as const
