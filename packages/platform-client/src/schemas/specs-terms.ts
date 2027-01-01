/**
 * The terms of a spec project and of its organisation (DSI-4, docs/specs/terms.md): one word for one thing. The
 * organisation's list is the base of every project's; a project adds terms and may define one of the organisation's
 * its own way (the same word in the same language).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/terms            specs.terms.list       specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/terms            specs.terms.create     specs.document.edit (201)
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/terms/:termId    specs.terms.update     specs.document.edit
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/terms/:termId    specs.terms.delete     specs.document.edit (204)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/term-meanings    specs.terms.meanings   specs.document.read
 * GET    /api/v1/orgs/:orgId/spec-terms                                specs.orgTerms.list    org.read
 * POST   /api/v1/orgs/:orgId/spec-terms                                specs.orgTerms.create  org.update (201)
 * PUT    /api/v1/orgs/:orgId/spec-terms/:termId                        specs.orgTerms.update  org.update
 * DELETE /api/v1/orgs/:orgId/spec-terms/:termId                        specs.orgTerms.delete  org.update (204)
 *
 * A save names the `revision` it was made from: 409 `stale_revision` when somebody changed the term meanwhile. A word
 * the list already has in that language is 409 `name_taken` with the row's id; past 500 terms a list answers 422
 * `limit_reached` (`terms_per_project`, `terms_per_org`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { OnCompanyMap } from './on-company-map.ts'
import { SpecDocumentKindSchema } from './specs.ts'

/** The languages a term's endings are known in (`TERM_LANGUAGES` of `@nexgile/spec-model/terms`; a test keeps them equal). */
export const SPEC_TERM_LANGUAGES = ['en', 'de', 'fr'] as const
export type SpecTermLanguage = (typeof SPEC_TERM_LANGUAGES)[number]

/** `proposed`: nobody decided yet, and nothing uses it. `agreed`: the checks, the agent's prompts and the export do. */
export const SPEC_TERM_STATES = ['proposed', 'agreed'] as const
export type SpecTermState = (typeof SPEC_TERM_STATES)[number]

/** The limits of a term (`TERM_LIMITS` of `@nexgile/spec-model/terms`; a test keeps them equal), and of its meanings. */
export const SPEC_TERM_LIMITS = {
  /** Characters of the term, and of each word of its lists. */
  wordChars: 100,
  /** Words of each of its lists. */
  words: 20,
  meaningChars: 1_000,
  codeNameChars: 200,
  /** Terms of one project, and of one organisation. */
  perList: 500,
  /** Words the meanings route lists, meanings of each, and documents of each meaning. */
  meaningWords: 300,
  meaningsPerWord: 20,
  documentsPerMeaning: 10,
  /** Documents with a Terminology section the meanings route reads, the last changed first. */
  meaningDocuments: 300,
} as const

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(NO_CONTROLS, { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
    // a letter or a digit: a mark alone can never be found in a text
    .refine((value) => /[\p{L}\p{N}]/u.test(value), { message: 'must hold a letter or a digit' })

const TermWord = oneLine(SPEC_TERM_LIMITS.wordChars)
const TermWords = z.array(TermWord).max(SPEC_TERM_LIMITS.words)
const TermMeaning = z
  .string()
  .trim()
  .max(SPEC_TERM_LIMITS.meaningChars)
  .regex(/^(?:[^\p{Cc}]|[\n\t\r])*$/u, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

/** What a person writes of a term. */
const TermFields = {
  term: TermWord,
  meaning: TermMeaning,
  /** Other words that are fine for it. */
  allowed: TermWords,
  /** Words not to use for it: the checks mark each with a hint. */
  avoid: TermWords,
  /** Phrases that hold a word of `avoid` and are right as they are ("HTTP client"). */
  exceptions: TermWords,
  /** What the code calls it. */
  codeName: oneLine(SPEC_TERM_LIMITS.codeNameChars).nullable(),
  language: z.enum(SPEC_TERM_LANGUAGES),
  state: z.enum(SPEC_TERM_STATES),
  /** Whom to ask about it: a member of the organisation. */
  ownerUserId: Id.nullable(),
}

export const CreateSpecTermBody = z.strictObject({
  ...TermFields,
  meaning: TermMeaning.default(''),
  allowed: TermWords.default([]),
  avoid: TermWords.default([]),
  exceptions: TermWords.default([]),
  codeName: TermFields.codeName.default(null),
  /** Absent: the language of `meaning`, else the one the project's documents are written in (LNG-3; English for the organisation). */
  language: TermFields.language.optional(),
  state: TermFields.state.default('agreed'),
  ownerUserId: TermFields.ownerUserId.default(null),
})

/** The whole term as the person saves it, and the revision they changed. */
export const UpdateSpecTermBody = z.strictObject({ ...TermFields, revision: z.number().int().min(1).max(2_147_483_647) })

export const SpecTerm = z.strictObject({
  id: Id,
  /** Whose list it is in. */
  scope: z.enum(['project', 'organisation']),
  term: z.string().max(SPEC_TERM_LIMITS.wordChars),
  meaning: z.string().max(SPEC_TERM_LIMITS.meaningChars),
  allowed: z.array(z.string().max(SPEC_TERM_LIMITS.wordChars)).max(SPEC_TERM_LIMITS.words),
  avoid: z.array(z.string().max(SPEC_TERM_LIMITS.wordChars)).max(SPEC_TERM_LIMITS.words),
  exceptions: z.array(z.string().max(SPEC_TERM_LIMITS.wordChars)).max(SPEC_TERM_LIMITS.words),
  codeName: z.string().max(SPEC_TERM_LIMITS.codeNameChars).nullable(),
  language: z.enum(SPEC_TERM_LANGUAGES),
  state: z.enum(SPEC_TERM_STATES),
  /** Who wrote it first. */
  source: z.enum(['person', 'agent']),
  ownerUserId: Id.nullable(),
  ownerName: z.string().max(200).nullable(),
  revision: z.number().int().min(1),
  updatedBy: Id.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** CMP-6: what became of it in the company map. Of one that is `taken_over`, `meaning` has the words of the entry. */
  map: OnCompanyMap.optional(),
})

/** A project's own terms and the organisation's, or the organisation's alone: each list by its words. */
export const SpecTermList = z.strictObject({
  /** False while the switch `specs.terms` is off: nothing uses the terms, and none can be changed. */
  enabled: z.boolean(),
  items: z.array(SpecTerm).max(2 * SPEC_TERM_LIMITS.perList),
  /** USE-5: the company map has words for whoever asks (`specs.mapWords.list`). Left out where it has none: it is off, or the project does not show it to its guests. */
  mapWords: z.literal(true).optional(),
})

/** One meaning of a word, and the documents whose Terminology section says it. */
export const SpecTermMeaning = z.strictObject({
  meaning: z.string().max(4_000),
  documents: z
    .array(
      z.strictObject({
        documentId: Id,
        kind: SpecDocumentKindSchema,
        title: z.string().max(500),
        specId: Id.nullable(),
        specTitle: z.string().max(500).nullable(),
        /** For the document's address: its spec's slug, or a project document's name. */
        specSlug: z.string().max(200).nullable(),
        name: z.string().max(200).nullable(),
        /** The 1-based line of the document's Markdown. */
        line: z.number().int().min(1),
      }),
    )
    .max(SPEC_TERM_LIMITS.documentsPerMeaning),
  /** Documents past those listed. */
  moreDocuments: z.number().int().min(0),
})

/** A word the project's documents define, with every meaning they give it. */
export const SpecTermWord = z.strictObject({
  word: z.string().max(SPEC_TERM_LIMITS.wordChars),
  /** The term of the list with this word, or null when the list has none. */
  termId: Id.nullable(),
  /** More than one meaning, the list's included: somebody has to decide. */
  differs: z.boolean(),
  meanings: z.array(SpecTermMeaning).max(SPEC_TERM_LIMITS.meaningsPerWord),
})

export const SpecTermMeanings = z.strictObject({
  /** The words to decide first, then the rest, each in alphabetical order. */
  items: z.array(SpecTermWord).max(SPEC_TERM_LIMITS.meaningWords),
  /** Words left out past {@link SPEC_TERM_LIMITS}.meaningWords. */
  omitted: z.number().int().min(0),
  /** Documents with a Terminology section that were read, and whether there are more. */
  documents: z.number().int().min(0),
  moreDocuments: z.boolean(),
})

export type SpecTerm = z.infer<typeof SpecTerm>
export type SpecTermList = z.infer<typeof SpecTermList>
export type SpecTermMeaning = z.infer<typeof SpecTermMeaning>
export type SpecTermWord = z.infer<typeof SpecTermWord>
export type SpecTermMeanings = z.infer<typeof SpecTermMeanings>
export type CreateSpecTermBody = z.infer<typeof CreateSpecTermBody>
export type UpdateSpecTermBody = z.infer<typeof UpdateSpecTermBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ProjectTermParams = z.strictObject({ orgId: Id, projectId: Id, termId: Id })
const OrgParams = z.strictObject({ orgId: Id })
const OrgTermParams = z.strictObject({ orgId: Id, termId: Id })

/** Room for the longest term in JSON, every character escaped. */
const TERM_BODY_BYTES = 64 * 1024

export const SPECS_TERM_ROUTES = {
  'specs.terms.list': defineRoute({
    id: 'specs.terms.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/terms',
    params: ProjectParams,
    response: SpecTermList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.terms.create': defineRoute({
    id: 'specs.terms.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/terms',
    params: ProjectParams,
    body: CreateSpecTermBody,
    response: SpecTerm,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes: TERM_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.terms.update': defineRoute({
    id: 'specs.terms.update',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/terms/:termId',
    params: ProjectTermParams,
    body: UpdateSpecTermBody,
    response: SpecTerm,
    maxBodyBytes: TERM_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.terms.delete': defineRoute({
    id: 'specs.terms.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/terms/:termId',
    params: ProjectTermParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.terms.meanings': defineRoute({
    id: 'specs.terms.meanings',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/term-meanings',
    params: ProjectParams,
    response: SpecTermMeanings,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTerms.list': defineRoute({
    id: 'specs.orgTerms.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-terms',
    params: OrgParams,
    response: SpecTermList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTerms.create': defineRoute({
    id: 'specs.orgTerms.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-terms',
    params: OrgParams,
    body: CreateSpecTermBody,
    response: SpecTerm,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes: TERM_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTerms.update': defineRoute({
    id: 'specs.orgTerms.update',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-terms/:termId',
    params: OrgTermParams,
    body: UpdateSpecTermBody,
    response: SpecTerm,
    maxBodyBytes: TERM_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.orgTerms.delete': defineRoute({
    id: 'specs.orgTerms.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-terms/:termId',
    params: OrgTermParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
