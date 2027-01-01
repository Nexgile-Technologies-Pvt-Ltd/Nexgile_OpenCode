/**
 * The company map in Specs (USE-5, docs/specs/terms.md#words-of-the-company-map): the words, things and numbers that count, for the documents of a project, and a term beside the map.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/map-words             specs.mapWords.list      specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/map-targets           specs.mapWords.targets   specs.document.read
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/terms/:termId/map     specs.terms.onMap        specs.document.edit, and for `propose` company_map.write
 * POST /api/v1/orgs/:orgId/spec-terms/:termId/map                         specs.orgTerms.onMap     org.update, and for `propose` company_map.write
 *
 * Each person gets what they may see of the map. No value of a number is in any of them: `companyMapNumbers.value` asks for one, with the rights of whoever presses. To a guest of the project goes the
 * meaning alone, when the project says so (`ProjectSettings.companyMap`), and only of words that stand in its documents.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { SpecTerm } from './specs-terms.ts'
import { SpecDocumentKindSchema } from './specs.ts'

export const SPEC_MAP_WORD_LIMITS = {
  /** Words, things and numbers in one answer, by their name. The rest is counted. */
  words: 2_000,
  /** Other words of each. */
  also: 20,
  meaningChars: 1_000,
  sources: 20,
  /** Requirements with a number as their target, in one answer. */
  targets: 200,
} as const
const L = SPEC_MAP_WORD_LIMITS

/** `word/active-customer` */
const EntryName = z.string().max(90).regex(/^(?:word|thing|number)\/[a-z0-9][a-z0-9_-]*$/, { message: 'is no word, thing or number of the company map, such as word/active-customer' })

export const SpecMapWord = z.strictObject({
  entry: EntryName,
  title: z.string().max(400),
  also: z.array(z.string().max(200)).max(L.also),
  /** Words that the map says not to use for it. */
  avoid: z.array(z.string().max(200)).max(L.also),
  /** What it means, in the words of the entry. Of a number without a sentence: how it is worked out. */
  meaning: z.string().max(L.meaningChars),
  /** What the sources are called from which it comes: `ERP`, `Support`. None for a guest, and for a word of the whole company. */
  sources: z.array(z.string().max(200)).max(L.sources),
  /** Who is responsible for it, by their name. Null for a guest. */
  responsible: z.string().max(200).nullable(),
  /** A number whose value this person can ask for. */
  asks: z.boolean(),
})
export type SpecMapWord = z.infer<typeof SpecMapWord>

export const SpecMapWords = z.strictObject({
  items: z.array(SpecMapWord).max(L.words),
  /** Past the limit. */
  omitted: z.number().int().min(0),
  /** The language in which the documents of the project are written: the endings of the words go by it too. */
  language: z.enum(['en', 'de', 'fr']),
  /** They may look at the entry on the page of the map. */
  opens: z.boolean(),
})
export type SpecMapWords = z.infer<typeof SpecMapWords>

/** The words that stand in one document which was given to a guest: `GuestDocumentDetail.mapWords`. */
export const SpecMapWordsOfDocument = SpecMapWords.pick({ items: true, language: true })
export type SpecMapWordsOfDocument = z.infer<typeof SpecMapWordsOfDocument>

/** What a requirement wants of a number of the map: `above 95 %`. */
export const SpecMapTarget = z.strictObject({
  /** The id of the number, as `companyMapNumbers.value` takes it. */
  number: z.string().max(80),
  title: z.string().max(400),
  is: z.enum(['above', 'at_least', 'below', 'at_most']),
  value: z.number(),
  unit: z.string().max(40).nullable(),
  /** The words of the requirement. */
  text: z.string().max(200),
  /** `SHOP-112`, `1.2`. Null: it stands in no requirement with a number of its own. */
  requirement: z.string().max(80).nullable(),
  document: z.strictObject({
    id: Id, kind: SpecDocumentKindSchema, title: z.string().max(500), specSlug: z.string().max(200).nullable(), name: z.string().max(200).nullable(),
  }),
})
export type SpecMapTarget = z.infer<typeof SpecMapTarget>
export const SpecMapTargets = z.strictObject({ items: z.array(SpecMapTarget).max(L.targets), omitted: z.number().int().min(0) })
export type SpecMapTargets = z.infer<typeof SpecMapTargets>

const revision = z.number().int().min(1).max(2_147_483_647)
/**
 * `take`: the term belongs to this entry of the map from now on, and shows its words. Its own stay in the row, as they were. `propose`: its words become a draft of the map, which somebody else
 * approves. `revision`: the one of the term that the person saw; 409 `stale_revision` when it is another one now.
 */
export const SpecTermOnMapBody = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('take'), entry: EntryName, revision }),
  z.strictObject({ do: z.literal('propose'), revision }),
])
export type SpecTermOnMapBody = z.infer<typeof SpecTermOnMapBody>

const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const people = { auth: 'session', scope: 'org' } as const
export const SPECS_MAP_WORD_ROUTES = {
  'specs.mapWords.list': defineRoute({ ...people, id: 'specs.mapWords.list', method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/map-words', params: ofProject, response: SpecMapWords }),
  'specs.mapWords.targets': defineRoute({ ...people, id: 'specs.mapWords.targets', method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/map-targets', params: ofProject, response: SpecMapTargets }),
  'specs.terms.onMap': defineRoute({ ...people, id: 'specs.terms.onMap', method: 'POST', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/terms/:termId/map', params: ofProject.extend({ termId: Id }), body: SpecTermOnMapBody, response: SpecTerm }),
  'specs.orgTerms.onMap': defineRoute({ ...people, id: 'specs.orgTerms.onMap', method: 'POST', path: '/api/v1/orgs/:orgId/spec-terms/:termId/map', params: z.strictObject({ orgId: Id, termId: Id }), body: SpecTermOnMapBody, response: SpecTerm }),
} as const
