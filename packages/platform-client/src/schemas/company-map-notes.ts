/**
 * What people wrote down before there was a map (CMP-6, #2438; docs/cloud/company-map-notes.md): each note on a database and each term of Specs becomes an entry of the company map, belongs
 * to one that is there, or is none, with the reason. A program reads them in the background. Nothing of them is changed or deleted, and a person decides wherever two of them say something else.
 *
 * Under /api/v1/orgs/:orgId/company-map, each for a person in front of the page:
 *
 * GET  /notes              companyMapNotes.list     what became of each one that the person may read, those that somebody has to decide about first
 * POST /notes/:noteId      companyMapNotes.decide   which of the two is right, or that both are, each where it stands. Needs `company_map.approve`
 * POST /notes/:noteId/ask  companyMapNotes.ask      whoever wrote it is asked about it. Needs `company_map.write` or `company_map.approve`
 * GET  /known-word         companyMapNotes.known    the entry that says already what a word means, while somebody writes a note or a term about it
 *
 * Who reads a note goes by its database and its table, who reads a term by its project. What belongs to an entry that the person may not see says so nowhere. While `cloud.company_map` is off
 * every route answers 403 `feature_disabled`, and every note and every term is what it was.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMPANY_MAP_STATES, CompanyMapKey } from './company-map.ts'
import { StudioPerson } from './studio-projects.ts'

export const COMPANY_NOTE_LIMITS = { page: 50, mostPage: 100, queryChars: 200, wordChars: 100, textChars: 2_000 } as const
const L = COMPANY_NOTE_LIMITS

/**
 * `differs`: an entry is about the same word and says something else, or nobody could compare the two; nobody has decided yet. `proposed`: its words are in an entry that nobody has approved yet.
 * `own`: somebody decided that both are right. `taken_over`: the entry counts, and whoever reads the note or the term gets its words. `none`: it is no entry. `unread`: no program has read it yet.
 */
export const COMPANY_NOTE_STATES = ['differs', 'proposed', 'own', 'taken_over', 'none', 'unread'] as const
export type CompanyNoteState = (typeof COMPANY_NOTE_STATES)[number]
/**
 * Why it is no entry. `nothing`: it says nothing yet. `about_table`: it describes a table, and says nothing that somebody has to keep to. `private`: not everybody may read its project.
 * `hidden`: its table may not be asked. `not_kept`: an agent proposed the note, and nobody has taken it over. `not_agreed`: the same of a term. `turned_down`: somebody took its entry out of the
 * map. `not_readable`: it has signs in it that no entry can have.
 */
export const COMPANY_NOTE_REASONS = ['nothing', 'about_table', 'private', 'hidden', 'not_kept', 'not_agreed', 'turned_down', 'not_readable'] as const
export type CompanyNoteReason = (typeof COMPANY_NOTE_REASONS)[number]

const Text = z.string().max(L.textChars)
/** The entry as the person sees it now. Its title and its text are those that count, also while a change waits beside them (`state` is the one of the change then). */
export const CompanyNoteEntry = z.strictObject({ ...CompanyMapKey.shape, title: z.string().max(400), /** What it says. Null: only its formula does. */ text: Text.nullable(), state: z.enum(COMPANY_MAP_STATES), counts: z.boolean() })
export type CompanyNoteEntry = z.infer<typeof CompanyNoteEntry>

export const CompanyNote = z.strictObject({
  /** For a decision. Null: no program has read it yet. */
  id: Id.nullable(),
  /** The note or the term itself. */
  of: Id,
  from: z.enum(['note', 'term']),
  about: z.union([z.strictObject({ word: z.string().max(200) }), z.strictObject({ table: z.string().max(700) })]),
  text: Text,
  /** The database of a note, the project of a term. Null: a term of the whole organisation. */
  place: z.strictObject({ id: Id, name: z.string().max(200), key: z.string().max(10).nullable() }).nullable(),
  writer: StudioPerson.nullable(),
  writtenAt: Timestamp,
  state: z.enum(COMPANY_NOTE_STATES),
  /** Beside `none`. Null there too: nothing of it is for this person. */
  why: z.enum(COMPANY_NOTE_REASONS).nullable(),
  entry: CompanyNoteEntry.nullable(),
  /** Of `differs`: its words that say something else ("12 months"), as they stand there. Null: it is not in a few words. */
  differsBy: z.string().max(200).nullable(),
  /** Of `differs`: false when neither a program nor a model could say whether the two are the same. */
  isCompared: z.boolean(),
  decided: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }).nullable(),
  asked: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }).nullable(),
  version: z.number().int().min(1).nullable(),
  may: z.strictObject({ decide: z.boolean(), ask: z.boolean() }),
})
export type CompanyNote = z.infer<typeof CompanyNote>

const Count = z.number().int().min(0)
export const CompanyNotes = z.strictObject({
  items: z.array(CompanyNote).max(L.mostPage),
  nextCursor: z.string().max(4_000).nullable(),
  /** Of all that the person may read and that fit the search, whatever `state` was asked for. */
  counts: z.strictObject(Object.fromEntries(COMPANY_NOTE_STATES.map((state) => [state, Count])) as Record<CompanyNoteState, typeof Count>),
})
export type CompanyNotes = z.infer<typeof CompanyNotes>

/**
 * `entry`: the entry is right, and the note or the term belongs to it from now on. `this`: the note or the term is right; its words become a draft of the entry, which somebody approves as every
 * other one. `both`: both are right, each where it stands.
 */
export const COMPANY_NOTE_CHOICES = ['entry', 'this', 'both'] as const
export type CompanyNoteChoice = (typeof COMPANY_NOTE_CHOICES)[number]
export const CompanyNoteDecide = z.strictObject({ right: z.enum(COMPANY_NOTE_CHOICES), /** The `version` that the person saw. */ expectedVersion: z.number().int().min(1).max(2_147_483_647) })
export type CompanyNoteDecide = z.infer<typeof CompanyNoteDecide>

const at = '/api/v1/orgs/:orgId/company-map' as const
const people = { auth: 'session', scope: 'org', params: z.strictObject({ orgId: Id }) } as const
const one = { auth: 'session', scope: 'org', params: z.strictObject({ orgId: Id, noteId: Id }) } as const
const KeyText = z.string().regex(/^[a-z]{1,20}\/[^\s/]{1,64}$/, { message: 'is no entry, such as "word/active-customer"' })

export const COMPANY_NOTE_ROUTES = {
  'companyMapNotes.list': defineRoute({
    ...people, id: 'companyMapNotes.list', method: 'GET', path: `${at}/notes`, response: CompanyNotes,
    query: z.strictObject({
      state: z.enum(COMPANY_NOTE_STATES).optional(), /** Only what belongs to this entry: `word/active-customer`. */ entry: KeyText.optional(), query: z.string().max(L.queryChars).optional(),
      cursor: z.string().max(4_000).optional(), limit: z.coerce.number().int().min(1).max(L.mostPage).default(L.page),
    }),
  }),
  /** 409 `conflict`: `version_conflict` when somebody decided or changed it since, `out` when its entry is not in the map any more. */
  'companyMapNotes.decide': defineRoute({ ...one, id: 'companyMapNotes.decide', method: 'POST', path: `${at}/notes/:noteId`, body: CompanyNoteDecide, response: z.strictObject({ note: CompanyNote }), idempotency: 'supported' }),
  /** 409 `conflict`: `asked` when somebody was asked within the last day, `gone` when whoever wrote it is not here any more. */
  'companyMapNotes.ask': defineRoute({ ...one, id: 'companyMapNotes.ask', method: 'POST', path: `${at}/notes/:noteId/ask`, body: z.strictObject({}), response: z.strictObject({ note: CompanyNote }), idempotency: 'supported' }),
  'companyMapNotes.known': defineRoute({
    ...people, id: 'companyMapNotes.known', method: 'GET', path: `${at}/known-word`, query: z.strictObject({ word: z.string().min(1).max(L.wordChars) }), response: z.strictObject({ entry: CompanyNoteEntry.nullable() }),
  }),
} as const
